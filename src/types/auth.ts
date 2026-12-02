export interface User {
  id: string;
  email: string;
  nom: string;
  prenom: string;
  role: 'super_admin' | 'admin' | 'gestionnaire' | 'boulanger' | 'livreur' | 'vendeuse';
  organizationId?: string; // Identifiant du client SaaS (défaut: 'chez-mina')
  permissions?: string[]; // Liste des IDs de modules accessibles
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface AuthState {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
}

export type UserRole = 'super_admin' | 'admin' | 'gestionnaire' | 'boulanger' | 'livreur' | 'vendeuse';