import type {
  ArticleSuperette,
  CategorieSuperette,
  NormalizedBarcodeProduct
} from '../types/superette';
import { useSuperetteStore } from '../store/superetteStore';
import { estEnModeSecours } from '../firebase/config';

const LOCAL_CACHE_KEY = 'chezmina_barcode_lookup_cache_v1';
const CACHE_MAX_ENTRIES = 300;
const OFF_API_BASE = 'https://world.openfoodfacts.org/api/v3/product';

export type BarcodeLookupResult =
  | {
      status: 'found';
      codeBarres: string;
      product: NormalizedBarcodeProduct;
      offline: boolean;
    }
  | {
      status: 'not_found';
      codeBarres: string;
      offline: boolean;
      warning?: string;
    }
  | {
      status: 'error';
      codeBarres: string;
      offline: boolean;
      message: string;
    };

export interface BarcodeValidationResult {
  valid: boolean;
  normalized: string;
  format: 'EAN-13' | 'EAN-8' | 'UPC-A' | 'UPC-E' | 'CODE-128' | 'INVALID';
  reason?: string;
}

/**
 * Calcule la validité de la clé de contrôle GS1 (EAN-13, EAN-8, UPC-A).
 * Opère exclusivement sur des chaînes pour préserver les zéros initiaux.
 */
export function isValidGS1Checksum(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  const len = digits.length;
  if (len !== 8 && len !== 12 && len !== 13) return false;

  const checkDigit = Number(digits[len - 1]);
  let sum = 0;

  for (let i = 0; i < len - 1; i++) {
    const num = Number(digits[i]);
    // Pour EAN-13 : positions impaires (index pairs) * 1, paires * 3
    // Pour EAN-8 et UPC-A : index pairs * 3, impairs * 1
    const weight = len === 13 ? (i % 2 === 0 ? 1 : 3) : (i % 2 === 0 ? 3 : 1);
    sum += num * weight;
  }

  const expected = (10 - (sum % 10)) % 10;
  return checkDigit === expected;
}

/**
 * Normalise et valide un code-barres sans jamais perdre les zéros initiaux.
 */
export function validateBarcode(raw: string): BarcodeValidationResult {
  const normalized = raw.trim();
  if (!normalized) {
    return { valid: false, normalized: '', format: 'INVALID', reason: 'Code-barres vide.' };
  }

  if (/^\d{13}$/.test(normalized)) {
    return isValidGS1Checksum(normalized)
      ? { valid: true, normalized, format: 'EAN-13' }
      : { valid: false, normalized, format: 'INVALID', reason: 'Clé de contrôle EAN-13 invalide.' };
  }

  if (/^\d{8}$/.test(normalized)) {
    // Peut être EAN-8 ou UPC-E (8 chiffres)
    return isValidGS1Checksum(normalized)
      ? { valid: true, normalized, format: 'EAN-8' }
      : { valid: true, normalized, format: 'UPC-E' };
  }

  if (/^\d{12}$/.test(normalized)) {
    return isValidGS1Checksum(normalized)
      ? { valid: true, normalized, format: 'UPC-A' }
      : { valid: false, normalized, format: 'INVALID', reason: 'Clé de contrôle UPC-A invalide.' };
  }

  if (/^\d{6,7}$/.test(normalized)) {
    return { valid: true, normalized, format: 'UPC-E' };
  }

  // Code 128 (ASCII imprimable sans espaces de contrôle, 4 à 48 caractères)
  if (/^[\x21-\x7E]{4,48}$/.test(normalized)) {
    return { valid: true, normalized, format: 'CODE-128' };
  }

  return {
    valid: false,
    normalized,
    format: 'INVALID',
    reason: 'Format de code-barres non reconnu (attendu : EAN-13, EAN-8, UPC ou Code 128).'
  };
}

interface CachedEntry {
  product: NormalizedBarcodeProduct;
  savedAt: number;
}

function readLocalCache(): Record<string, CachedEntry> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalCache(cache: Record<string, CachedEntry>): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const entries = Object.entries(cache);
    if (entries.length > CACHE_MAX_ENTRIES) {
      entries.sort((a, b) => b[1].savedAt - a[1].savedAt);
      const trimmed = Object.fromEntries(entries.slice(0, CACHE_MAX_ENTRIES));
      window.localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(trimmed));
    } else {
      window.localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(cache));
    }
  } catch {
    // Quota localStorage plein — ne pas bloquer l'application
  }
}

export function saveProductToBarcodeCache(product: NormalizedBarcodeProduct): void {
  const key = product.codeBarres.trim();
  if (!key) return;
  const cache = readLocalCache();
  cache[key] = {
    product: { ...product, codeBarres: key },
    savedAt: Date.now()
  };
  writeLocalCache(cache);
}

export function getProductFromBarcodeCache(codeBarres: string): NormalizedBarcodeProduct | null {
  const key = codeBarres.trim();
  if (!key) return null;
  const cache = readLocalCache();
  const entry = cache[key];
  return entry?.product ?? null;
}

export function clearBarcodeCache(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(LOCAL_CACHE_KEY);
  } catch {
    // noop
  }
}

/**
 * Associe les tags/catégories Open Food Facts à une CategorieSuperette ChezMina.
 */
export function mapExternalCategoryToSuperette(rawCategories?: string | string[]): CategorieSuperette {
  const text = Array.isArray(rawCategories)
    ? rawCategories.join(' ').toLowerCase()
    : (rawCategories || '').toLowerCase();

  if (!text) return 'Autre';

  if (
    /(\bpain\b|bread|baguette|viennoiserie|croissant|brioche|boulangerie|pain de mie|bakery)/.test(text)
  ) {
    return 'Pain & Viennoiserie';
  }
  if (
    /(boisson|beverage|drink|water|\beau\b|soda|\bjus\b|juice|\bcola\b|\bthé\b|\btea\b|café|coffee|sirop|nectar|bière|beer)/.test(text)
  ) {
    return 'Boissons';
  }
  if (
    /(\blait\b|laitier|dairy|yaourt|yogurt|fromage|cheese|beurre|butter|crème|cream)/.test(text)
  ) {
    return 'Laitier';
  }
  if (
    /(bonbon|chocolat|chocolate|biscuit|cookie|confiserie|candy|snack|gâteau|sweet|sucrerie|gaufrette)/.test(text)
  ) {
    return 'Confiserie';
  }
  if (
    /(hygiène|hygiene|savon|soap|shamp|dentifrice|lessive|nettoyant|papier|mouchoir|cosmétique|déodorant)/.test(text)
  ) {
    return 'Hygiène';
  }
  if (
    /(épicerie|grocery|\briz\b|\brice\b|pâte|pasta|huile|\boil\b|sucre|sugar|farine|flour|conserve|sauce|céréale|cereal|condiment|\bsel\b|épice|tomate)/.test(text)
  ) {
    return 'Épicerie';
  }
  return 'Autre';
}

/**
 * Suggère une unité de vente ChezMina selon le conditionnement.
 */
export function inferUniteFromConditionnement(conditionnement?: string, categorie?: CategorieSuperette): string {
  const txt = (conditionnement || '').toLowerCase();
  if (/\b(pack|carton)\b/.test(txt)) return 'carton';
  if (/\b(bouteille|btl|l|ml|cl)\b/.test(txt) && categorie === 'Boissons') return 'bouteille';
  if (/\b(sachet)\b/.test(txt)) return 'sachet';
  if (/\b(canette)\b/.test(txt)) return 'canette';
  if (/\b(bo[îi]te|pot)\b/.test(txt)) return 'boîte';
  if (/\b(paquet)\b/.test(txt)) return 'paquet';
  if (categorie === 'Boissons') return 'bouteille';
  return 'pièce';
}

export function articleToNormalizedProduct(
  article: ArticleSuperette,
  source: 'firebase' | 'local_cache'
): NormalizedBarcodeProduct {
  return {
    codeBarres: article.codeBarres || '',
    nom: article.nom,
    marque: article.marque,
    categorie: article.categorie,
    conditionnement: article.conditionnement,
    uniteSuggeree: article.unite,
    source,
    articleExistant: article
  };
}

/**
 * Parse et valide strictement la réponse JSON de l'API Open Food Facts v3.
 * Ne considère jamais une réponse HTTP 200 comme valide sans vérifier `status` et la présence du nom produit.
 */
export function parseOpenFoodFactsResponse(
  codeBarres: string,
  payload: unknown
): NormalizedBarcodeProduct | null {
  if (!payload || typeof payload !== 'object') return null;
  const data = payload as Record<string, unknown>;

  // Open Food Facts v3 renvoie status: 'success' | 'success_with_warnings' | 'failure'
  // (et certaines versions renvoient 1). On rejette explicitement failure / 0 / absent.
  const status = data.status;
  const isSuccessStatus =
    status === 'success' ||
    status === 'success_with_warnings' ||
    status === 1;

  if (!isSuccessStatus) return null;

  const product = data.product;
  if (!product || typeof product !== 'object') return null;
  const p = product as Record<string, unknown>;

  const rawName =
    (typeof p.product_name_fr === 'string' && p.product_name_fr.trim()) ||
    (typeof p.product_name === 'string' && p.product_name.trim()) ||
    (typeof p.generic_name_fr === 'string' && p.generic_name_fr.trim()) ||
    (typeof p.generic_name === 'string' && p.generic_name.trim()) ||
    '';

  if (!rawName) return null;

  const rawBrands = typeof p.brands === 'string' ? p.brands.split(',')[0]?.trim() : undefined;
  const rawQuantity = typeof p.quantity === 'string' && p.quantity.trim() ? p.quantity.trim() : undefined;
  const rawCategories =
    Array.isArray(p.categories_tags)
      ? (p.categories_tags as string[])
      : typeof p.categories === 'string'
        ? p.categories
        : undefined;
  const categorie = mapExternalCategoryToSuperette(rawCategories);
  const uniteSuggeree = inferUniteFromConditionnement(rawQuantity, categorie);
  const imageUrl =
    (typeof p.image_front_small_url === 'string' && p.image_front_small_url) ||
    (typeof p.image_url === 'string' && p.image_url) ||
    undefined;

  return {
    codeBarres: codeBarres.trim(),
    nom: rawName,
    marque: rawBrands || undefined,
    categorie,
    conditionnement: rawQuantity,
    uniteSuggeree,
    imageUrl,
    source: 'open_food_facts'
  };
}

export interface BarcodeLookupDeps {
  isOnline?: () => boolean;
  searchFirebase?: (codeBarres: string) => Promise<ArticleSuperette | null>;
  searchLocalStore?: (codeBarres: string) => ArticleSuperette | undefined;
  getCachedProduct?: (codeBarres: string) => NormalizedBarcodeProduct | null;
  saveCachedProduct?: (product: NormalizedBarcodeProduct) => void;
  fetchFn?: typeof fetch;
}

const defaultIsOnline = (): boolean => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  return !estEnModeSecours();
};

/**
 * Recherche un produit par code-barres selon l'ordre imposé :
 * 1. Catalogue Firebase existant (`superette_articles`)
 * 2. Cache local (store Zustand persisté + cache dédié localStorage)
 * 3. API externe Open Food Facts v3 (si en ligne)
 * 4. Retourne `not_found` pour ouvrir le formulaire de création manuelle
 */
export async function lookupProductByBarcode(
  rawBarcode: string,
  deps: BarcodeLookupDeps = {}
): Promise<BarcodeLookupResult> {
  const codeBarres = rawBarcode.trim();
  if (!codeBarres) {
    return {
      status: 'error',
      codeBarres: '',
      offline: false,
      message: 'Code-barres vide ou invalide.'
    };
  }

  const isOnline = (deps.isOnline ?? defaultIsOnline)();
  const searchFirebase =
    deps.searchFirebase ??
    ((code: string) => useSuperetteStore.getState().rechercherParCodeBarresFirestore(code));
  const searchLocalStore =
    deps.searchLocalStore ??
    ((code: string) => useSuperetteStore.getState().trouverParCodeBarres(code));
  const getCached = deps.getCachedProduct ?? getProductFromBarcodeCache;
  const saveCached = deps.saveCachedProduct ?? saveProductToBarcodeCache;
  const fetchFn = deps.fetchFn ?? (typeof fetch !== 'undefined' ? fetch : undefined);

  // 1a. Catalogue déjà chargé en mémoire (0 lecture Firestore pour les articles connus !)
  const localStoreArticle = searchLocalStore(codeBarres);
  if (localStoreArticle) {
    const normalized = articleToNormalizedProduct(localStoreArticle, isOnline ? 'firebase' : 'local_cache');
    saveCached(normalized);
    return { status: 'found', codeBarres, product: normalized, offline: !isOnline };
  }

  // 1b. Catalogue Firebase distant (uniquement si absent du cache mémoire, 1 lecture max)
  if (isOnline) {
    try {
      const firebaseArticle = await searchFirebase(codeBarres);
      if (firebaseArticle) {
        const normalized = articleToNormalizedProduct(firebaseArticle, 'firebase');
        saveCached(normalized);
        return { status: 'found', codeBarres, product: normalized, offline: false };
      }
    } catch (err) {
      console.warn('Échec recherche Firebase code-barres, bascule sur cache local:', err);
    }
  }

  // 2. Cache localStorage dédié (articles précédemment scannés / Open Food Facts)
  const cached = getCached(codeBarres);
  if (cached) {
    return {
      status: 'found',
      codeBarres,
      product: { ...cached, source: 'local_cache' },
      offline: !isOnline
    };
  }

  // Hors ligne et absent du cache local : ne pas tenter l'appel externe
  if (!isOnline) {
    return {
      status: 'not_found',
      codeBarres,
      offline: true,
      warning: 'Mode hors connexion : produit absent du cache local. Vous pouvez le saisir manuellement.'
    };
  }

  // 3. Recherche externe Open Food Facts v3 (sans jamais enregistrer automatiquement dans Firebase)
  if (!fetchFn) {
    return { status: 'not_found', codeBarres, offline: false };
  }

  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 7000) : undefined;

    const url = `${OFF_API_BASE}/${encodeURIComponent(codeBarres)}.json`;
    const response = await fetchFn(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller?.signal
    });

    if (timeoutId) clearTimeout(timeoutId);

    if (!response.ok) {
      // 404 est normal sur Open Food Facts pour un produit inconnu
      return { status: 'not_found', codeBarres, offline: false };
    }

    let json: unknown;
    try {
      json = await response.json();
    } catch {
      return {
        status: 'not_found',
        codeBarres,
        offline: false,
        warning: 'Réponse externe illisible. Saisissez le produit manuellement.'
      };
    }

    const parsed = parseOpenFoodFactsResponse(codeBarres, json);
    if (!parsed) {
      return { status: 'not_found', codeBarres, offline: false };
    }

    // Mettre en cache local pour réutilisation ultérieure (pas d'écriture Firestore auto)
    saveCached(parsed);
    return { status: 'found', codeBarres, product: parsed, offline: false };
  } catch (err) {
    console.warn('Erreur réseau Open Food Facts:', err);
    return {
      status: 'not_found',
      codeBarres,
      offline: false,
      warning: 'Base Open Food Facts momentanément indisponible. Vous pouvez créer le produit manuellement.'
    };
  }
}
