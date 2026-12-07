export type CategorieDepense =
    | 'Carburant Véhicule'
    | 'Carburant Moto'
    | 'Électricité'
    | 'Eau'
    | 'Glace'
    | 'Œufs'
    | 'Loyer'
    | 'Salaires'
    | 'Entretien'
    | 'Intrants'
    | 'Marketing'
    | 'Transport'
    | 'Divers';

export type ActiviteDepense = 'boulangerie' | 'superette' | 'commun';

export type MoyenPaiementDepense = 'Especes' | 'Wave' | 'OM' | 'Mobile Money' | 'Virement' | 'Cheque';

export interface Depense {
    id: string;
    date: Date;
    montant: number; // En FCFA
    categorie: CategorieDepense;
    activite?: ActiviteDepense; // Défaut: 'boulangerie' si non renseigné
    description: string;
    intrant?: string; // Nom de l'intrant spécifique (ex: Farine, Levure, Huile, etc.)
    fournisseur?: string; // Nom du fournisseur ou station service
    moyenPaiement?: MoyenPaiementDepense;
    userId: string; // Autheur de la saisie
    dateDebutUsage?: Date; // Pour les dépenses sur une période (ex: Loyer, Carburant)
    dateFinUsage?: Date;   // Pour les dépenses sur une période
    createdAt: Date;
    updatedAt: Date;
}

// Pour les statistiques
export interface SyntheseDepenses {
    periode: string; // "Janvier 2024"
    total: number;
    parCategorie: Record<CategorieDepense, number>;
}
