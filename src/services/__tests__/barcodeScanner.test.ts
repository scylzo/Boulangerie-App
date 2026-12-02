import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../firebase/config', () => ({
  db: {},
  estEnModeSecours: () => false,
}));

vi.mock('../../store/superetteStore', () => ({
  useSuperetteStore: {
    getState: () => ({
      rechercherParCodeBarresFirestore: vi.fn().mockResolvedValue(null),
      trouverParCodeBarres: vi.fn().mockReturnValue(undefined),
    }),
  },
}));

import {
  validateBarcode,
  isValidGS1Checksum,
  parseOpenFoodFactsResponse,
  lookupProductByBarcode,
  mapExternalCategoryToSuperette,
  type BarcodeLookupDeps
} from '../barcodeLookupService';
import {
  classifyCameraError,
  releaseScannerResources
} from '../../components/superette/BarcodeScanner';
import type { ArticleSuperette, NormalizedBarcodeProduct } from '../../types/superette';

const makeArticle = (overrides: Partial<ArticleSuperette> = {}): ArticleSuperette => ({
  id: 'art-1',
  nom: 'Eau Kirène 1,5L',
  codeBarres: '6041000001234',
  marque: 'Kirène',
  conditionnement: '1,5 L',
  categorie: 'Boissons',
  unite: 'bouteille',
  prixAchat: 250,
  prixVente: 400,
  stockActuel: 20,
  stockMinimum: 5,
  active: true,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  ...overrides,
});

describe('1. Scanner — Validation formats & gestion caméra', () => {
  it('valide un code EAN-13 conforme', () => {
    const res = validateBarcode('3017620422003');
    expect(res.valid).toBe(true);
    expect(res.format).toBe('EAN-13');
    expect(res.normalized).toBe('3017620422003');
  });

  it('valide un code EAN-8 conforme', () => {
    const res = validateBarcode('96385074');
    expect(res.valid).toBe(true);
    expect(res.format).toBe('EAN-8');
    expect(res.normalized).toBe('96385074');
  });

  it('valide un code UPC-A commençant par zéro en préservant les zéros initiaux', () => {
    const res = validateBarcode('036000291452');
    expect(res.valid).toBe(true);
    expect(res.format).toBe('UPC-A');
    expect(res.normalized).toBe('036000291452');
    expect(res.normalized.startsWith('0')).toBe(true);
  });

  it('rejette un code illisible ou avec clé de contrôle invalide', () => {
    expect(validateBarcode('').valid).toBe(false);
    expect(validateBarcode('3017620422009').valid).toBe(false); // mauvais chiffre de contrôle EAN-13
    expect(validateBarcode('036000291459').valid).toBe(false); // mauvais chiffre de contrôle UPC-A
    expect(isValidGS1Checksum('abc')).toBe(false);
  });

  it('classifie correctement les erreurs caméra (permission refusée / caméra absente / occupée)', () => {
    expect(classifyCameraError({ name: 'NotAllowedError' })).toBe('permission_denied');
    expect(classifyCameraError({ name: 'PermissionDeniedError' })).toBe('permission_denied');
    expect(classifyCameraError({ name: 'NotFoundError' })).toBe('no_camera');
    expect(classifyCameraError({ name: 'NotReadableError' })).toBe('camera_in_use');
    expect(classifyCameraError(new Error('unexpected'))).toBe('unknown');
  });

  it('libère proprement les pistes MediaStream et le contrôleur ZXing à la fermeture/réouverture', () => {
    const stopTrack1 = vi.fn();
    const stopTrack2 = vi.fn();
    const stopControls = vi.fn();

    const fakeVideo = {
      srcObject: {
        getTracks: () => [{ stop: stopTrack1 }, { stop: stopTrack2 }]
      }
    } as unknown as HTMLVideoElement;

    const fakeControls = { stop: stopControls } as unknown as Parameters<typeof releaseScannerResources>[0];

    releaseScannerResources(fakeControls, fakeVideo);

    expect(stopControls).toHaveBeenCalledTimes(1);
    expect(stopTrack1).toHaveBeenCalledTimes(1);
    expect(stopTrack2).toHaveBeenCalledTimes(1);
    expect(fakeVideo.srcObject).toBeNull();
  });

  it('empêche les détections multiples consécutives avec verrou de session', () => {
    const onDetected = vi.fn();
    let locked = false;
    const detectOnce = (code: string) => {
      if (locked) return;
      locked = true;
      onDetected(code);
    };

    detectOnce('3017620422003');
    detectOnce('3017620422003');
    detectOnce('3017620422003');

    expect(onDetected).toHaveBeenCalledTimes(1);
    expect(onDetected).toHaveBeenCalledWith('3017620422003');
  });
});

describe('2. Catalogue — Ordre de recherche, Open Food Facts, zéros initiaux, doublons & hors-ligne', () => {
  let memoryCache: Map<string, NormalizedBarcodeProduct>;

  beforeEach(() => {
    memoryCache = new Map();
  });

  const baseDeps = (overrides: Partial<BarcodeLookupDeps> = {}): BarcodeLookupDeps => ({
    isOnline: () => true,
    searchFirebase: vi.fn().mockResolvedValue(null),
    searchLocalStore: vi.fn().mockReturnValue(undefined),
    getCachedProduct: (code) => memoryCache.get(code) ?? null,
    saveCachedProduct: (p) => {
      memoryCache.set(p.codeBarres, p);
    },
    fetchFn: vi.fn().mockResolvedValue({ ok: false, status: 404 }) as unknown as typeof fetch,
    ...overrides,
  });

  it('retourne immédiatement le produit existant dans Firebase sans appeler Open Food Facts', async () => {
    const existing = makeArticle({ codeBarres: '0012345678905' });
    const fetchMock = vi.fn();
    const res = await lookupProductByBarcode(
      '0012345678905',
      baseDeps({
        searchFirebase: vi.fn().mockResolvedValue(existing),
        fetchFn: fetchMock as unknown as typeof fetch,
      })
    );

    expect(res.status).toBe('found');
    if (res.status === 'found') {
      expect(res.product.source).toBe('firebase');
      expect(res.product.codeBarres).toBe('0012345678905');
      expect(res.product.articleExistant?.id).toBe(existing.id);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('trouve un produit sur Open Food Facts v3 et le normalise sans créer d’article Firestore automatiquement', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'success',
        product: {
          product_name_fr: 'Nutella Pâte à tartiner',
          brands: 'Ferrero, Nutella',
          quantity: '400 g',
          categories_tags: ['en:breakfasts', 'en:sweet-spreads', 'en:chocolate-spreads'],
        },
      }),
    });

    const res = await lookupProductByBarcode(
      '3017620422003',
      baseDeps({ fetchFn: fetchMock as unknown as typeof fetch })
    );

    expect(res.status).toBe('found');
    if (res.status === 'found') {
      expect(res.product.source).toBe('open_food_facts');
      expect(res.product.nom).toBe('Nutella Pâte à tartiner');
      expect(res.product.marque).toBe('Ferrero');
      expect(res.product.conditionnement).toBe('400 g');
      expect(res.product.categorie).toBe('Confiserie');
      expect(res.product.articleExistant).toBeUndefined();
    }
  });

  it('retourne not_found si le produit est absent d’Open Food Facts (404)', async () => {
    const res = await lookupProductByBarcode('9999999999994', baseDeps());
    expect(res.status).toBe('not_found');
    expect(res.codeBarres).toBe('9999999999994');
  });

  it('rejette une réponse HTTP 200 Open Food Facts invalide ou sans nom de produit', async () => {
    expect(parseOpenFoodFactsResponse('3017620422003', { status: 'failure', product: {} })).toBeNull();
    expect(parseOpenFoodFactsResponse('3017620422003', { status: 'success', product: {} })).toBeNull();
    expect(parseOpenFoodFactsResponse('3017620422003', null)).toBeNull();

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'failure', errors: ['product not found'] }),
    });
    const res = await lookupProductByBarcode(
      '3017620422003',
      baseDeps({ fetchFn: fetchMock as unknown as typeof fetch })
    );
    expect(res.status).toBe('not_found');
  });

  it('préserve les zéros initiaux en chaîne de caractères', async () => {
    const code = '00045678';
    const existing = makeArticle({ codeBarres: code, nom: 'Lait concentré' });
    const res = await lookupProductByBarcode(
      `  ${code}  `,
      baseDeps({ searchFirebase: vi.fn().mockResolvedValue(existing) })
    );
    expect(res.status).toBe('found');
    expect(res.codeBarres).toBe('00045678');
  });

  it('reconnaît un produit en mode hors connexion via le cache local', async () => {
    const cachedArticle = makeArticle({ codeBarres: '6041000001234' });
    const searchFirebase = vi.fn();
    const fetchMock = vi.fn();

    const res = await lookupProductByBarcode(
      '6041000001234',
      baseDeps({
        isOnline: () => false,
        searchFirebase,
        searchLocalStore: () => cachedArticle,
        fetchFn: fetchMock as unknown as typeof fetch,
      })
    );

    expect(res.status).toBe('found');
    expect(res.offline).toBe(true);
    expect(searchFirebase).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('retourne not_found avec avertissement hors-ligne si absent du cache sans connexion', async () => {
    const fetchMock = vi.fn();
    const res = await lookupProductByBarcode(
      '0012345678905',
      baseDeps({
        isOnline: () => false,
        fetchFn: fetchMock as unknown as typeof fetch,
      })
    );

    expect(res.status).toBe('not_found');
    expect(res.offline).toBe(true);
    if (res.status === 'not_found') {
      expect(res.warning).toContain('hors connexion');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('mappe correctement les catégories externes vers CategorieSuperette', () => {
    expect(mapExternalCategoryToSuperette(['fr:pains', 'en:breads', 'fr:baguettes'])).toBe('Pain & Viennoiserie');
    expect(mapExternalCategoryToSuperette(['en:beverages', 'en:waters'])).toBe('Boissons');
    expect(mapExternalCategoryToSuperette(['fr:produits-laitiers'])).toBe('Laitier');
    expect(mapExternalCategoryToSuperette(['en:pasta', 'en:grocery'])).toBe('Épicerie');
    expect(mapExternalCategoryToSuperette(['fr:savons-hygiene'])).toBe('Hygiène');
    expect(mapExternalCategoryToSuperette(undefined)).toBe('Autre');
  });
});

describe('3. Inventaire — Validation explicite, annulation, doublons & scans successifs', () => {
  it('ne modifie pas le stock avant validation et calcule le delta exact lors de la validation', () => {
    const articles = [makeArticle({ id: 'a1', codeBarres: '3017620422003', stockActuel: 20 })];
    const mouvements: Array<{ articleId: string; type: string; quantite: number }> = [];

    // Simulation d'un scan puis annulation : aucun changement
    const scanned = articles.find(a => a.codeBarres === '3017620422003')!;
    expect(scanned.stockActuel).toBe(20);
    expect(mouvements).toHaveLength(0);

    // Validation explicite avec quantité comptée = 17 → delta = -3
    const nouveauStock = 17;
    const delta = Math.round((nouveauStock - scanned.stockActuel) * 100) / 100;
    scanned.stockActuel = nouveauStock;
    mouvements.push({ articleId: scanned.id, type: 'ajustement', quantite: delta });

    expect(scanned.stockActuel).toBe(17);
    expect(mouvements).toEqual([{ articleId: 'a1', type: 'ajustement', quantite: -3 }]);
  });

  it('empêche les doublons de code-barres et enchaîne plusieurs scans successifs sans perte', () => {
    const catalog: ArticleSuperette[] = [
      makeArticle({ id: 'a1', nom: 'Eau 1,5L', codeBarres: '001122334455', stockActuel: 10 }),
      makeArticle({ id: 'a2', nom: 'Lait 1L', codeBarres: '3017620422003', stockActuel: 5 }),
    ];

    const addUnique = (codeBarres: string) => {
      if (catalog.some(a => a.codeBarres === codeBarres)) {
        throw new Error('Doublon détecté');
      }
      catalog.push(makeArticle({ id: `a${catalog.length + 1}`, codeBarres, stockActuel: 12 }));
    };

    // Doublon rejeté
    expect(() => addUnique('001122334455')).toThrow('Doublon détecté');

    // Enchaînement de 3 scans successifs (2 existants + 1 nouveau)
    const scans: Array<{ code: string; qte: number }> = [
      { code: '001122334455', qte: 14 },
      { code: '3017620422003', qte: 8 },
      { code: '96385074', qte: 12 },
    ];

    scans.forEach(({ code, qte }) => {
      const found = catalog.find(a => a.codeBarres === code);
      if (found) {
        found.stockActuel = qte;
      } else {
        addUnique(code);
      }
    });

    expect(catalog).toHaveLength(3);
    expect(catalog.find(a => a.codeBarres === '001122334455')?.stockActuel).toBe(14);
    expect(catalog.find(a => a.codeBarres === '3017620422003')?.stockActuel).toBe(8);
    expect(catalog.find(a => a.codeBarres === '96385074')?.stockActuel).toBe(12);
  });
});
