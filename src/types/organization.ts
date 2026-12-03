export type OrganizationPlan = 'boulangerie' | 'superette' | 'complet';

export type OrganizationStatus = 'actif' | 'essai' | 'suspendu';

export interface OrganizationModules {
  boulangerie: boolean;
  superette: boolean;
  caisse: boolean;
  depenses: boolean;
  comptabilite: boolean;
}

export interface Organization {
  id: string;
  nom: string;
  slug: string;
  logoUrl?: string;
  telephone?: string;
  adresse?: string;
  emailContact?: string;
  statut: OrganizationStatus;
  plan: OrganizationPlan;
  modules: OrganizationModules;
  dateFinEssai?: Date | null;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

export const DEFAULT_ORGANIZATION_ID = 'chez-mina';

export const PLAN_DEFAULT_MODULES: Record<OrganizationPlan, OrganizationModules> = {
  boulangerie: {
    boulangerie: true,
    superette: false,
    caisse: true,
    depenses: true,
    comptabilite: true,
  },
  superette: {
    boulangerie: false,
    superette: true,
    caisse: true,
    depenses: true,
    comptabilite: true,
  },
  complet: {
    boulangerie: true,
    superette: true,
    caisse: true,
    depenses: true,
    comptabilite: true,
  },
};

export const DEFAULT_ORGANIZATION: Organization = {
  id: DEFAULT_ORGANIZATION_ID,
  nom: 'Chez Mina',
  slug: 'chez-mina',
  statut: 'actif',
  plan: 'complet',
  modules: { ...PLAN_DEFAULT_MODULES.complet },
  createdAt: new Date(),
  updatedAt: new Date(),
};

/**
 * IDs de modules Sidebar appartenant exclusivement à la Boulangerie.
 */
export const BOULANGERIE_ONLY_MODULE_IDS = new Set([
  'production',
  'boulanger',
  'rotation',
  'facturation',
  'livraison',
  'retours',
  'boutique',
  'stocks',
  'suivi_saveur',
  'rapport',
  'fiche_produit',
  'admin_produits',
  'admin_clients',
  'admin_livreurs',
]);

/**
 * Vérifie si un module de navigation (APP_MODULES) doit être visible pour cette organisation.
 * Un module désactivé est complètement invisible côté client.
 */
export function isNavModuleEnabledForOrg(moduleId: string, modules: OrganizationModules): boolean {
  if (moduleId === 'superette') return modules.superette;
  if (moduleId === 'pos' || moduleId === 'pos_historique') return modules.caisse;
  if (moduleId === 'depenses') return modules.depenses;
  if (moduleId === 'comptabilite') return modules.comptabilite;
  if (moduleId === 'admin_users') return true;
  if (moduleId === 'dashboard') return modules.boulangerie;
  if (BOULANGERIE_ONLY_MODULE_IDS.has(moduleId)) return modules.boulangerie;
  return true;
}

/**
 * Page d'accueil par défaut selon les modules actifs de l'organisation.
 */
export function getDefaultHomeRoute(modules: OrganizationModules): string {
  if (modules.boulangerie) return '/dashboard';
  if (modules.superette) return '/superette';
  if (modules.caisse) return '/caisse';
  if (modules.comptabilite) return '/comptabilite';
  if (modules.depenses) return '/depenses';
  return '/admin/users';
}
