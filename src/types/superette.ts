export type CategorieSuperette =
  | 'Pain & Viennoiserie'
  | 'Boissons'
  | 'Épicerie'
  | 'Laitier'
  | 'Confiserie'
  | 'Hygiène'
  | 'Autre';

export const CATEGORIES_SUPERETTE: CategorieSuperette[] = [
  'Pain & Viennoiserie',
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
  codeBarres?: string; // Toujours en chaîne pour préserver les zéros initiaux
  marque?: string;
  conditionnement?: string; // ex: '1,5 L', '500 g', 'Pack x6'
  imageUrl?: string; // Photo produit (URL ou image compressée légère)
  categorie: CategorieSuperette;
  unite: string; // ex: 'pièce', 'bouteille', 'paquet', 'boîte'
  unitesParCarton?: number; // ex: 6, 12, 24 unités dans un pack/carton (achat en gros & inventaire)
  prixAchat: number; // Prix d'achat moyen unitaire (FCFA)
  prixVente: number; // Prix de vente public (FCFA)
  stockActuel: number;
  stockMinimum: number;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type BarcodeProductSource = 'firebase' | 'local_cache' | 'open_food_facts';

export interface NormalizedBarcodeProduct {
  codeBarres: string;
  nom: string;
  marque?: string;
  categorie?: CategorieSuperette;
  conditionnement?: string;
  uniteSuggeree?: string;
  imageUrl?: string;
  source: BarcodeProductSource;
  articleExistant?: ArticleSuperette;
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
