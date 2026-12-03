import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { doc, getDoc, onSnapshot, type Unsubscribe } from 'firebase/firestore';
import { db } from '../firebase/config';
import {
  DEFAULT_ORGANIZATION,
  DEFAULT_ORGANIZATION_ID,
  PLAN_DEFAULT_MODULES,
  type Organization,
  type OrganizationModules,
  type OrganizationPlan,
  type OrganizationStatus,
} from '../types/organization';

interface OrganizationStore {
  organization: Organization;
  isLoading: boolean;
  isLoaded: boolean;
  loadOrganization: (orgId?: string) => Promise<void>;
  subscribeOrganization: (orgId?: string) => Unsubscribe;
  resetOrganization: () => void;
}

const toDate = (v: any): Date => {
  if (!v) return new Date();
  if (v instanceof Date) return v;
  if (typeof v.toDate === 'function') return v.toDate();
  if (typeof v.seconds === 'number') return new Date(v.seconds * 1000);
  return new Date(v);
};

function parseOrganizationDoc(id: string, data: Record<string, any>): Organization {
  const plan: OrganizationPlan =
    data.plan === 'boulangerie' || data.plan === 'superette' || data.plan === 'complet'
      ? data.plan
      : 'complet';

  const fallbackModules = PLAN_DEFAULT_MODULES[plan];
  const rawModules = (data.modules && typeof data.modules === 'object' ? data.modules : {}) as Partial<OrganizationModules>;

  const modules: OrganizationModules = {
    boulangerie: rawModules.boulangerie ?? fallbackModules.boulangerie,
    superette: rawModules.superette ?? fallbackModules.superette,
    caisse: rawModules.caisse ?? fallbackModules.caisse,
    depenses: rawModules.depenses ?? fallbackModules.depenses,
    comptabilite: rawModules.comptabilite ?? fallbackModules.comptabilite,
  };

  const statut: OrganizationStatus =
    data.statut === 'actif' || data.statut === 'essai' || data.statut === 'suspendu'
      ? data.statut
      : 'actif';

  return {
    id,
    nom: data.nom || DEFAULT_ORGANIZATION.nom,
    slug: data.slug || id,
    logoUrl: typeof data.logoUrl === 'string' && data.logoUrl.trim() ? data.logoUrl.trim() : undefined,
    telephone: data.telephone || undefined,
    adresse: data.adresse || undefined,
    emailContact: data.emailContact || undefined,
    statut,
    plan,
    modules,
    dateFinEssai: data.dateFinEssai ? toDate(data.dateFinEssai) : null,
    notes: data.notes || undefined,
    createdAt: toDate(data.createdAt),
    updatedAt: toDate(data.updatedAt),
  };
}

export const useOrganizationStore = create<OrganizationStore>()(
  persist(
    (set) => ({
      organization: DEFAULT_ORGANIZATION,
      isLoading: false,
      isLoaded: false,

      loadOrganization: async (orgId?: string) => {
        const targetId = orgId?.trim() || DEFAULT_ORGANIZATION_ID;
        set({ isLoading: true });
        try {
          const snap = await getDoc(doc(db, 'organizations', targetId));
          if (snap.exists()) {
            set({
              organization: parseOrganizationDoc(snap.id, snap.data()),
              isLoading: false,
              isLoaded: true,
            });
          } else {
            // Rétrocompatibilité totale : si le doc organizations/chez-mina n'est pas encore créé,
            // on conserve la config par défaut complète sans jamais bloquer l'app.
            set({
              organization: { ...DEFAULT_ORGANIZATION, id: targetId },
              isLoading: false,
              isLoaded: true,
            });
          }
        } catch (err) {
          console.warn('Chargement organisation impossible, conservation du cache local:', err);
          set({ isLoading: false, isLoaded: true });
        }
      },

      subscribeOrganization: (orgId?: string) => {
        const targetId = orgId?.trim() || DEFAULT_ORGANIZATION_ID;
        return onSnapshot(
          doc(db, 'organizations', targetId),
          (snap) => {
            if (snap.exists()) {
              set({
                organization: parseOrganizationDoc(snap.id, snap.data()),
                isLoaded: true,
              });
            }
          },
          (err) => {
            console.warn('Écoute temps réel organisation indisponible:', err);
          }
        );
      },

      resetOrganization: () => {
        set({ organization: DEFAULT_ORGANIZATION, isLoading: false, isLoaded: false });
      },
    }),
    {
      name: 'chezmina-organization-storage',
      partialize: (state) => ({ organization: state.organization }),
    }
  )
);
