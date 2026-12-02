export type CategorieSuperette =
  | 'Boissons'
  | 'Épicerie'
  | 'Laitier'
  | 'Confiserie'
  | 'Hygiène'
  | 'Autre';

export const CATEGORIES_SUPERETTE: CategorieSuperette[] = [
  'Boissons',
  'Épicerie',
  'Laitier',
  'Confiserie',
  'Hygiène',
  'Autre',
];

export interface ArticleSuperette {
  id: string;
  nom: string;
  categorie: CategorieSuperette;
  unite: string; // ex: 'pièce', 'bouteille', 'paquet', 'boîte'
  prixAchat: number; // Prix d'achat moyen (FCFA)
  prixVente: number; // Prix de vente public (FCFA)
  stockActuel: number;
  stockMinimum: number;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type TypeMouvementSuperette = 'achat' | 'vente' | 'perte' | 'ajustement';

export interface MouvementSuperette {
  id: string;
  articleId: string;
  articleNom: string;
  type: TypeMouvementSuperette;
  quantite: number; // Positif (pour ajustement peut être négatif ou positif)
  prixAchatUnitaire: number;
  prixVenteUnitaire?: number;
  montantTotal: number; // achat = qte * prixAchat, vente = qte * prixVente
  coutAchatTotal?: number; // vente = qte * prixAchatUnitaire
  motif?: string;
  reference?: string;
  date: Date;
  createdAt: Date;
}
