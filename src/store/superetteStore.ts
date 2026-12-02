import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  collection,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  getDocs,
  query,
  orderBy,
  limit,
  Timestamp
} from 'firebase/firestore';
import { db } from '../firebase/config';
import type { ArticleSuperette, MouvementSuperette } from '../types/superette';

interface SuperetteStore {
  articles: ArticleSuperette[];
  mouvements: MouvementSuperette[];
  isLoading: boolean;
  error: string | null;

  chargerDonnees: () => Promise<void>;
  ajouterArticle: (article: Omit<ArticleSuperette, 'id' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  modifierArticle: (id: string, updates: Partial<ArticleSuperette>) => Promise<void>;
  supprimerArticle: (id: string) => Promise<void>;
  receptionnerStock: (params: {
    articleId: string;
    quantite: number;
    prixAchat: number;
    date: Date;
    motif?: string;
    reference?: string;
  }) => Promise<void>;
  ajusterStock: (params: {
    articleId: string;
    nouveauStock: number;
    motif?: string;
  }) => Promise<void>;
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

export const useSuperetteStore = create<SuperetteStore>()(
  persist(
    (set, get) => ({
      articles: [],
      mouvements: [],
      isLoading: false,
      error: null,

      chargerDonnees: async () => {
        set({ isLoading: true, error: null });
        try {
          const [artSnap, mvtSnap] = await Promise.all([
            getDocs(collection(db, 'superette_articles')),
            getDocs(query(collection(db, 'superette_mouvements'), orderBy('date', 'desc'), limit(250)))
          ]);

          const articles: ArticleSuperette[] = artSnap.docs.map(d => {
            const data = d.data();
            return {
              id: d.id,
              nom: data.nom || '',
              categorie: data.categorie || 'Autre',
              unite: data.unite || 'pièce',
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

          set({ articles, mouvements, isLoading: false });
        } catch (err) {
          console.error('Erreur chargement supérette:', err);
          set({ error: 'Impossible de charger les données de la supérette', isLoading: false });
        }
      },

      ajouterArticle: async (article) => {
        const now = new Date();
        const payload = {
          ...article,
          createdAt: Timestamp.fromDate(now),
          updatedAt: Timestamp.fromDate(now),
        };
        const docRef = await addDoc(collection(db, 'superette_articles'), payload);
        const nouveau: ArticleSuperette = {
          ...article,
          id: docRef.id,
          createdAt: now,
          updatedAt: now,
        };
        set(state => ({
          articles: [...state.articles, nouveau].sort((a, b) => a.nom.localeCompare(b.nom, 'fr', { sensitivity: 'base' }))
        }));
      },

      modifierArticle: async (id, updates) => {
        const now = new Date();
        const clean: Record<string, any> = { updatedAt: Timestamp.fromDate(now) };
        Object.entries(updates).forEach(([k, v]) => {
          if (v !== undefined && k !== 'id' && k !== 'createdAt') clean[k] = v;
        });
        await updateDoc(doc(db, 'superette_articles', id), clean);
        set(state => ({
          articles: state.articles.map(a => (a.id === id ? { ...a, ...updates, updatedAt: now } : a))
        }));
      },

      supprimerArticle: async (id) => {
        await deleteDoc(doc(db, 'superette_articles', id));
        set(state => ({
          articles: state.articles.filter(a => a.id !== id)
        }));
      },

      receptionnerStock: async ({ articleId, quantite, prixAchat, date, motif, reference }) => {
        const article = get().articles.find(a => a.id === articleId);
        if (!article || quantite <= 0) return;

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
          addDoc(collection(db, 'superette_mouvements'), mvtPayload),
          updateDoc(doc(db, 'superette_articles', articleId), {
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
      },

      ajusterStock: async ({ articleId, nouveauStock, motif }) => {
        const article = get().articles.find(a => a.id === articleId);
        if (!article) return;

        const delta = Math.round((nouveauStock - article.stockActuel) * 100) / 100;
        if (delta === 0) return;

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
          addDoc(collection(db, 'superette_mouvements'), mvtPayload),
          updateDoc(doc(db, 'superette_articles', articleId), {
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

          const mvtRef = await addDoc(collection(db, 'superette_mouvements'), mvtPayload);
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
            await updateDoc(doc(db, 'superette_articles', art.id), {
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
