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

export interface PlatformUser {
  id: string;
  email: string;
  nom: string;
  prenom: string;
  role: string;
  organizationId: string;
  active: boolean;
}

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

export const MODULE_LABELS: { key: keyof OrganizationModules; label: string }[] = [
  { key: 'boulangerie', label: 'Boulangerie' },
  { key: 'superette', label: 'Supérette' },
  { key: 'caisse', label: 'Caisse' },
  { key: 'depenses', label: 'Dépenses' },
  { key: 'comptabilite', label: 'Comptabilité' },
];
