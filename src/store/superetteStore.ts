import { orgCollection, orgDoc, getCurrentOrgId } from '../firebase/orgCollection';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  addDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  Timestamp
} from 'firebase/firestore';
import { estEnModeSecours } from '../firebase/config';
import type { ArticleSuperette, MouvementSuperette } from '../types/superette';

export interface SuperetteWriteResult {
  synced: boolean;
}

export interface SuperetteCreateResult extends SuperetteWriteResult {
  article: ArticleSuperette;
}

const isOnlineForFirebase = (): boolean => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  return !estEnModeSecours();
};

const normalizeBarcodeString = (raw?: string): string | undefined => {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.trim();
  return cleaned.length > 0 ? cleaned : undefined;
};

interface SuperetteStore {
  articles: ArticleSuperette[];
  mouvements: MouvementSuperette[];
  isLoading: boolean;
  error: string | null;
  lastLoadedAt: number | null;
  loadedOrgId: string | null;

  chargerDonnees: (force?: boolean) => Promise<void>;
  trouverParCodeBarres: (codeBarres: string) => ArticleSuperette | undefined;
  rechercherParCodeBarresFirestore: (codeBarres: string) => Promise<ArticleSuperette | null>;
  ajouterArticle: (article: Omit<ArticleSuperette, 'id' | 'createdAt' | 'updatedAt'>) => Promise<SuperetteCreateResult>;
  modifierArticle: (id: string, updates: Partial<ArticleSuperette>) => Promise<SuperetteWriteResult>;
  supprimerArticle: (id: string) => Promise<void>;
  receptionnerStock: (params: {
    articleId: string;
    quantite: number;
    prixAchat: number;
    date: Date;
    motif?: string;
    reference?: string;
  }) => Promise<SuperetteWriteResult>;
  ajusterStock: (params: {
    articleId: string;
    nouveauStock: number;
    motif?: string;
  }) => Promise<SuperetteWriteResult>;
  enregistrerVentePOS: (
    lignes: Array<{ articleId: string; nom: string; quantite: number; prixVente: number; prixAchat?: number }>,
    date: Date,
    ticketNumero: number
  ) => Promise<void>;
}

const toDate = (v: any): Date => {
  if (!v) return new Date();
  if (v instanceof Date) return v;
  if (typeof v.toDate === 'function') return v.toDate();
  if (typeof v.seconds === 'number') return new Date(v.seconds * 1000);
  return new Date(v);
};

const SUPERETTE_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes (évite les relectures Firestore inutiles)

export const useSuperetteStore = create<SuperetteStore>()(
  persist(
    (set, get) => ({
      articles: [],
      mouvements: [],
      isLoading: false,
      error: null,
      lastLoadedAt: null,
      loadedOrgId: null,

      chargerDonnees: async (force = false) => {
        const currentOrgId = getCurrentOrgId();
        const { lastLoadedAt, loadedOrgId, articles: existingArticles } = get();
        const cacheValide =
          !force &&
          loadedOrgId === currentOrgId &&
          lastLoadedAt !== null &&
          Date.now() - lastLoadedAt < SUPERETTE_CACHE_TTL_MS &&
          existingArticles.length > 0;

        if (cacheValide) return;

        set({ isLoading: true, error: null });
        try {
          const [artSnap, mvtSnap] = await Promise.all([
            getDocs(orgCollection('superette_articles')),
            getDocs(query(orgCollection('superette_mouvements'), orderBy('date', 'desc'), limit(120)))
          ]);

          const articles: ArticleSuperette[] = artSnap.docs.map(d => {
            const data = d.data();
            return {
              id: d.id,
              nom: data.nom || '',
              codeBarres: typeof data.codeBarres === 'string' && data.codeBarres.trim() ? data.codeBarres.trim() : undefined,
              marque: typeof data.marque === 'string' && data.marque.trim() ? data.marque.trim() : undefined,
              conditionnement: typeof data.conditionnement === 'string' && data.conditionnement.trim() ? data.conditionnement.trim() : undefined,
              imageUrl: typeof data.imageUrl === 'string' && data.imageUrl.trim() ? data.imageUrl.trim() : undefined,
              categorie: data.categorie || 'Autre',
              unite: data.unite || 'pièce',
              unitesParCarton: Number(data.unitesParCarton) > 1 ? Math.round(Number(data.unitesParCarton)) : undefined,
              prixAchat: Number(data.prixAchat) || 0,
              prixVente: Number(data.prixVente) || 0,
              stockActuel: Number(data.stockActuel) || 0,
              stockMinimum: Number(data.stockMinimum) || 0,
              active: data.active !== false,
              createdAt: toDate(data.createdAt),
              updatedAt: toDate(data.updatedAt),
            };
          }).sort((a, b) => a.nom.localeCompare(b.nom, 'fr', { sensitivity: 'base' }));

          const mouvements: MouvementSuperette[] = mvtSnap.docs.map(d => {
            const data = d.data();
            return {
              id: d.id,
              articleId: data.articleId || '',
              articleNom: data.articleNom || '',
              type: data.type || 'achat',
              quantite: Number(data.quantite) || 0,
              prixAchatUnitaire: Number(data.prixAchatUnitaire) || 0,
              prixVenteUnitaire: data.prixVenteUnitaire !== undefined ? Number(data.prixVenteUnitaire) : undefined,
              montantTotal: Number(data.montantTotal) || 0,
              coutAchatTotal: data.coutAchatTotal !== undefined ? Number(data.coutAchatTotal) : undefined,
              motif: data.motif,
              reference: data.reference,
              date: toDate(data.date),
              createdAt: toDate(data.createdAt),
            };
          });

          set({
            articles,
            mouvements,
            isLoading: false,
            lastLoadedAt: Date.now(),
            loadedOrgId: currentOrgId,
          });
        } catch (err) {
          console.error('Erreur chargement supérette:', err);
          set({ error: 'Impossible de charger les données de la supérette', isLoading: false });
        }
      },

      trouverParCodeBarres: (codeBarres: string) => {
        const normalized = normalizeBarcodeString(codeBarres);
        if (!normalized) return undefined;
        return get().articles.find(a => a.codeBarres === normalized);
      },

      rechercherParCodeBarresFirestore: async (codeBarres: string) => {
        const normalized = normalizeBarcodeString(codeBarres);
        if (!normalized) return null;

        try {
          const snap = await getDocs(
            query(
              orgCollection('superette_articles'),
              where('codeBarres', '==', normalized),
              limit(1)
            )
          );
          if (snap.empty) return null;
          const d = snap.docs[0];
          const data = d.data();
          const found: ArticleSuperette = {
            id: d.id,
            nom: data.nom || '',
            codeBarres: typeof data.codeBarres === 'string' && data.codeBarres.trim() ? data.codeBarres.trim() : undefined,
            marque: typeof data.marque === 'string' && data.marque.trim() ? data.marque.trim() : undefined,
            conditionnement: typeof data.conditionnement === 'string' && data.conditionnement.trim() ? data.conditionnement.trim() : undefined,
            imageUrl: typeof data.imageUrl === 'string' && data.imageUrl.trim() ? data.imageUrl.trim() : undefined,
            categorie: data.categorie || 'Autre',
            unite: data.unite || 'pièce',
            unitesParCarton: Number(data.unitesParCarton) > 1 ? Math.round(Number(data.unitesParCarton)) : undefined,
            prixAchat: Number(data.prixAchat) || 0,
            prixVente: Number(data.prixVente) || 0,
            stockActuel: Number(data.stockActuel) || 0,
            stockMinimum: Number(data.stockMinimum) || 0,
            active: data.active !== false,
            createdAt: toDate(data.createdAt),
            updatedAt: toDate(data.updatedAt),
          };

          // Synchroniser avec le cache Zustand s'il n'y était pas encore
          set(state => {
            const exists = state.articles.some(a => a.id === found.id);
            const updated = exists
              ? state.articles.map(a => (a.id === found.id ? found : a))
              : [...state.articles, found].sort((a, b) => a.nom.localeCompare(b.nom, 'fr', { sensitivity: 'base' }));
            return { articles: updated };
          });

          return found;
        } catch (err) {
          console.warn('Recherche Firestore par code-barres indisponible:', err);
          return null;
        }
      },

      ajouterArticle: async (article) => {
        const normalizedBarcode = normalizeBarcodeString(article.codeBarres);
        if (normalizedBarcode) {
          const localDup = get().trouverParCodeBarres(normalizedBarcode);
          if (localDup) {
            throw new Error(`Un article avec le code-barres ${normalizedBarcode} existe déjà (${localDup.nom}).`);
          }
          if (isOnlineForFirebase()) {
            const remoteDup = await get().rechercherParCodeBarresFirestore(normalizedBarcode);
            if (remoteDup) {
              throw new Error(`Un article avec le code-barres ${normalizedBarcode} existe déjà (${remoteDup.nom}).`);
            }
          }
        }

        const now = new Date();
        const synced = isOnlineForFirebase();
        const cleanArticle: Omit<ArticleSuperette, 'id' | 'createdAt' | 'updatedAt'> = {
          ...article,
          codeBarres: normalizedBarcode,
          marque: article.marque?.trim() || undefined,
          conditionnement: article.conditionnement?.trim() || undefined,
        };

        const payload: Record<string, any> = {
          nom: cleanArticle.nom,
          categorie: cleanArticle.categorie,
          unite: cleanArticle.unite,
          prixAchat: cleanArticle.prixAchat,
          prixVente: cleanArticle.prixVente,
          stockActuel: cleanArticle.stockActuel,
          stockMinimum: cleanArticle.stockMinimum,
          active: cleanArticle.active,
          createdAt: Timestamp.fromDate(now),
          updatedAt: Timestamp.fromDate(now),
        };
        if (cleanArticle.codeBarres) payload.codeBarres = cleanArticle.codeBarres;
        if (cleanArticle.marque) payload.marque = cleanArticle.marque;
        if (cleanArticle.conditionnement) payload.conditionnement = cleanArticle.conditionnement;
        if (cleanArticle.imageUrl?.trim()) payload.imageUrl = cleanArticle.imageUrl.trim();
        if (cleanArticle.unitesParCarton && cleanArticle.unitesParCarton > 1) {
          payload.unitesParCarton = Math.round(cleanArticle.unitesParCarton);
        }

        const docRef = await addDoc(orgCollection('superette_articles'), payload);
        const nouveau: ArticleSuperette = {
          ...cleanArticle,
          id: docRef.id,
          createdAt: now,
          updatedAt: now,
        };
        set(state => ({
          articles: [...state.articles, nouveau].sort((a, b) => a.nom.localeCompare(b.nom, 'fr', { sensitivity: 'base' }))
        }));
        return { article: nouveau, synced };
      },

      modifierArticle: async (id, updates) => {
        const normalizedBarcode = updates.codeBarres !== undefined
          ? normalizeBarcodeString(updates.codeBarres)
          : undefined;

        if (normalizedBarcode) {
          const dup = get().articles.find(a => a.codeBarres === normalizedBarcode && a.id !== id);
          if (dup) {
            throw new Error(`Le code-barres ${normalizedBarcode} est déjà utilisé par ${dup.nom}.`);
          }
        }

        const now = new Date();
        const synced = isOnlineForFirebase();
        const clean: Record<string, any> = { updatedAt: Timestamp.fromDate(now) };
        Object.entries(updates).forEach(([k, v]) => {
          if (k === 'id' || k === 'createdAt') return;
          if (k === 'codeBarres') {
            clean.codeBarres = normalizedBarcode ?? '';
          } else if (k === 'marque' || k === 'conditionnement' || k === 'imageUrl') {
            clean[k] = typeof v === 'string' ? v.trim() : '';
          } else if (k === 'unitesParCarton') {
            clean.unitesParCarton = Number(v) > 1 ? Math.round(Number(v)) : 0;
          } else if (v !== undefined) {
            clean[k] = v;
          }
        });
        await updateDoc(orgDoc('superette_articles', id), clean);
        set(state => ({
          articles: state.articles.map(a =>
            a.id === id
              ? {
                  ...a,
                  ...updates,
                  codeBarres: updates.codeBarres !== undefined ? normalizedBarcode : a.codeBarres,
                  marque: updates.marque !== undefined ? (updates.marque?.trim() || undefined) : a.marque,
                  conditionnement: updates.conditionnement !== undefined ? (updates.conditionnement?.trim() || undefined) : a.conditionnement,
                  updatedAt: now
                }
              : a
          )
        }));
        return { synced };
      },

      supprimerArticle: async (id) => {
        await deleteDoc(orgDoc('superette_articles', id));
        set(state => ({
          articles: state.articles.filter(a => a.id !== id)
        }));
      },

      receptionnerStock: async ({ articleId, quantite, prixAchat, date, motif, reference }) => {
        const article = get().articles.find(a => a.id === articleId);
        const synced = isOnlineForFirebase();
        if (!article || quantite <= 0) return { synced };

        const now = new Date();
        const ancienStock = Math.max(0, article.stockActuel);
        const nouveauStock = Math.round((article.stockActuel + quantite) * 100) / 100;

        // Recalcul PMP pondéré
        const nouveauPmp =
          prixAchat > 0
            ? Math.round(((ancienStock * article.prixAchat) + (quantite * prixAchat)) / Math.max(1, ancienStock + quantite))
            : article.prixAchat;

        const montantTotal = Math.round(quantite * (prixAchat || article.prixAchat));

        const mvtPayload: Record<string, any> = {
          articleId,
          articleNom: article.nom,
          type: 'achat',
          quantite,
          prixAchatUnitaire: prixAchat || article.prixAchat,
          montantTotal,
          motif: motif || `Réception : +${quantite} ${article.unite} de ${article.nom}`,
          date: Timestamp.fromDate(date),
          createdAt: Timestamp.fromDate(now),
        };
        if (reference?.trim()) mvtPayload.reference = reference.trim();

        const [mvtRef] = await Promise.all([
          addDoc(orgCollection('superette_mouvements'), mvtPayload),
          updateDoc(orgDoc('superette_articles', articleId), {
            stockActuel: nouveauStock,
            prixAchat: nouveauPmp,
            updatedAt: Timestamp.fromDate(now),
          })
        ]);

        const nouveauMvt: MouvementSuperette = {
          id: mvtRef.id,
          articleId,
          articleNom: article.nom,
          type: 'achat',
          quantite,
          prixAchatUnitaire: prixAchat || article.prixAchat,
          montantTotal,
          motif: mvtPayload.motif,
          reference: mvtPayload.reference,
          date,
          createdAt: now,
        };

        set(state => ({
          articles: state.articles.map(a =>
            a.id === articleId ? { ...a, stockActuel: nouveauStock, prixAchat: nouveauPmp, updatedAt: now } : a
          ),
          mouvements: [nouveauMvt, ...state.mouvements]
        }));
        return { synced };
      },

      ajusterStock: async ({ articleId, nouveauStock, motif }) => {
        const article = get().articles.find(a => a.id === articleId);
        const synced = isOnlineForFirebase();
        if (!article) return { synced };

        const delta = Math.round((nouveauStock - article.stockActuel) * 100) / 100;
        if (delta === 0) return { synced };

        const now = new Date();
        const mvtPayload = {
          articleId,
          articleNom: article.nom,
          type: 'ajustement' as const,
          quantite: delta,
          prixAchatUnitaire: article.prixAchat,
          montantTotal: Math.round(Math.abs(delta) * article.prixAchat),
          motif: motif || `Inventaire : ${article.stockActuel} → ${nouveauStock} ${article.unite}`,
          date: Timestamp.fromDate(now),
          createdAt: Timestamp.fromDate(now),
        };

        const [mvtRef] = await Promise.all([
          addDoc(orgCollection('superette_mouvements'), mvtPayload),
          updateDoc(orgDoc('superette_articles', articleId), {
            stockActuel: nouveauStock,
            updatedAt: Timestamp.fromDate(now),
          })
        ]);

        const nouveauMvt: MouvementSuperette = {
          id: mvtRef.id,
          ...mvtPayload,
          date: now,
          createdAt: now,
        };

        set(state => ({
          articles: state.articles.map(a =>
            a.id === articleId ? { ...a, stockActuel: nouveauStock, updatedAt: now } : a
          ),
          mouvements: [nouveauMvt, ...state.mouvements]
        }));
        return { synced };
      },

      enregistrerVentePOS: async (lignes, date, ticketNumero) => {
        if (!lignes || lignes.length === 0) return;
        const now = new Date();
        const articlesMap = new Map(get().articles.map(a => [a.id, a]));
        const nouveauxMvts: MouvementSuperette[] = [];
        const updatedStocks = new Map<string, number>();

        for (const l of lignes) {
          const art = articlesMap.get(l.articleId);
          const prixAchat = l.prixAchat ?? art?.prixAchat ?? 0;
          const montantTotal = Math.round(l.quantite * l.prixVente);
          const coutAchatTotal = Math.round(l.quantite * prixAchat);

          const mvtPayload = {
            articleId: l.articleId,
            articleNom: l.nom,
            type: 'vente' as const,
            quantite: l.quantite,
            prixAchatUnitaire: prixAchat,
            prixVenteUnitaire: l.prixVente,
            montantTotal,
            coutAchatTotal,
            motif: `Vente caisse Ticket n°${ticketNumero}`,
            reference: `POS-${ticketNumero}`,
            date: Timestamp.fromDate(date),
            createdAt: Timestamp.fromDate(now),
          };

          const mvtRef = await addDoc(orgCollection('superette_mouvements'), mvtPayload);
          nouveauxMvts.push({
            id: mvtRef.id,
            ...mvtPayload,
            date,
            createdAt: now,
          });

          if (art) {
            const current = updatedStocks.has(art.id) ? updatedStocks.get(art.id)! : art.stockActuel;
            const nextStock = Math.max(0, Math.round((current - l.quantite) * 100) / 100);
            updatedStocks.set(art.id, nextStock);
            await updateDoc(orgDoc('superette_articles', art.id), {
              stockActuel: nextStock,
              updatedAt: Timestamp.fromDate(now),
            });
          }
        }

        set(state => ({
          articles: state.articles.map(a =>
            updatedStocks.has(a.id) ? { ...a, stockActuel: updatedStocks.get(a.id)!, updatedAt: now } : a
          ),
          mouvements: [...nouveauxMvts, ...state.mouvements]
        }));
      },
    }),
    {
      name: 'superette-storage',
      partialize: state => ({ articles: state.articles }),
    }
  )
);
