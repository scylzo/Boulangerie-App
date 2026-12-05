import React, { useEffect, useMemo, useState } from 'react';
import { Icon } from '@iconify/react';
import toast from 'react-hot-toast';
import { useSuperetteStore } from '../../store/superetteStore';
import { Modal } from '../../components/ui/Modal';
import { ConfirmModal } from '../../components/ui/ConfirmModal';
import { BarcodeScanner } from '../../components/superette/BarcodeScanner';
import { ScanWorkflowModal, type ScanWorkflowMode } from '../../components/superette/ScanWorkflowModal';
import { lookupProductByBarcode } from '../../services/barcodeLookupService';
import { formatCurrency } from '../../utils/currency';
import {
  CATEGORIES_SUPERETTE,
  type ArticleSuperette,
  type CategorieSuperette
} from '../../types/superette';

const UNITES = ['pièce', 'bouteille', 'canette', 'paquet', 'boîte', 'sachet', 'carton', 'kg', 'litre'];

/**
 * Redimensionne et compresse une photo produit (max 280x280) en Data URL légère
 * pour l'enregistrer directement sur l'article (0 coût Firebase Storage).
 */
const compressProductImage = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Impossible de lire le fichier image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format d’image non supporté.'));
      img.onload = () => {
        const maxDim = 280;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas indisponible.'));
          return;
        }
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        let dataUrl = canvas.toDataURL('image/webp', 0.82);
        if (!dataUrl.startsWith('data:image/webp')) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.8);
        }
        if (dataUrl.length > 140000) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });

export const GestionSuperette: React.FC = () => {
  const {
    articles,
    mouvements,
    isLoading,
    chargerDonnees,
    ajouterArticle,
    modifierArticle,
    supprimerArticle,
    receptionnerStock,
    ajusterStock
  } = useSuperetteStore();

  const [activeTab, setActiveTab] = useState<'articles' | 'mouvements'>('articles');
  const [search, setSearch] = useState('');
  const [catFiltre, setCatFiltre] = useState<CategorieSuperette | 'Toutes'>('Toutes');

  // Modale Article (Création / Édition)
  const [showArticleModal, setShowArticleModal] = useState(false);
  const [editingArticle, setEditingArticle] = useState<ArticleSuperette | null>(null);
  const [showArticleScanner, setShowArticleScanner] = useState(false);
  const [lookingUpArticleBarcode, setLookingUpArticleBarcode] = useState(false);
  const [formArticle, setFormArticle] = useState({
    nom: '',
    codeBarres: '',
    marque: '',
    conditionnement: '',
    imageUrl: '',
    categorie: 'Boissons' as CategorieSuperette,
    unite: 'pièce',
    unitesParCarton: '',
    prixAchat: '',
    prixVente: '',
    stockActuel: '0',
    stockMinimum: '5',
    active: true,
  });

  // Modale Scan Inventaire / Réception enchaîné
  const [showScanWorkflow, setShowScanWorkflow] = useState(false);
  const [scanWorkflowMode, setScanWorkflowMode] = useState<ScanWorkflowMode>('inventaire');

  // Modale Réception (Achat fournisseur)
  const [showReceptionModal, setShowReceptionModal] = useState(false);
  const [recArticleId, setRecArticleId] = useState('');
  const [recMode, setRecMode] = useState<'unite' | 'carton'>('unite');
  const [recQuantite, setRecQuantite] = useState('');
  const [recPrixAchat, setRecPrixAchat] = useState('');
  const [recDate, setRecDate] = useState(new Date().toISOString().split('T')[0]);
  const [recReference, setRecReference] = useState('');

  // Modale Inventaire rapide
  const [inventaireArticle, setInventaireArticle] = useState<ArticleSuperette | null>(null);
  const [inventaireCartons, setInventaireCartons] = useState('');
  const [inventaireQte, setInventaireQte] = useState('');

  // Suppression
  const [deletingArticle, setDeletingArticle] = useState<ArticleSuperette | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    chargerDonnees();
  }, [chargerDonnees]);

  // KPIs
  const { nbActifs, nbFaibles, valeurStock, valeurVentePotentielle, margePotentielle } = useMemo(() => {
    let actifs = 0;
    let faibles = 0;
    let valAchat = 0;
    let valVente = 0;
    articles.forEach(a => {
      if (a.active) actifs++;
      if (a.active && a.stockMinimum > 0 && a.stockActuel <= a.stockMinimum) faibles++;
      if (a.stockActuel > 0) {
        if (a.prixAchat > 0) valAchat += a.stockActuel * a.prixAchat;
        if (a.prixVente > 0) valVente += a.stockActuel * a.prixVente;
      }
    });
    return {
      nbActifs: actifs,
      nbFaibles: faibles,
      valeurStock: valAchat,
      valeurVentePotentielle: valVente,
      margePotentielle: valVente - valAchat,
    };
  }, [articles]);

  const articlesFiltres = useMemo(() => {
    const q = search.trim().toLowerCase();
    return articles.filter(a => {
      if (catFiltre !== 'Toutes' && a.categorie !== catFiltre) return false;
      if (q) {
        const matchNom = a.nom.toLowerCase().includes(q);
        const matchCode = (a.codeBarres || '').toLowerCase().includes(q);
        const matchMarque = (a.marque || '').toLowerCase().includes(q);
        if (!matchNom && !matchCode && !matchMarque) return false;
      }
      return true;
    });
  }, [articles, catFiltre, search]);

  const openNewArticle = () => {
    setEditingArticle(null);
    setShowArticleScanner(false);
    setFormArticle({
      nom: '',
      codeBarres: '',
      marque: '',
      conditionnement: '',
      imageUrl: '',
      categorie: 'Boissons',
      unite: 'pièce',
      unitesParCarton: '',
      prixAchat: '',
      prixVente: '',
      stockActuel: '0',
      stockMinimum: '5',
      active: true,
    });
    setShowArticleModal(true);
  };

  const openEditArticle = (a: ArticleSuperette) => {
    setEditingArticle(a);
    setShowArticleScanner(false);
    setFormArticle({
      nom: a.nom,
      codeBarres: a.codeBarres || '',
      marque: a.marque || '',
      conditionnement: a.conditionnement || '',
      imageUrl: a.imageUrl || '',
      categorie: a.categorie,
      unite: a.unite,
      unitesParCarton: a.unitesParCarton && a.unitesParCarton > 1 ? String(a.unitesParCarton) : '',
      prixAchat: String(a.prixAchat),
      prixVente: String(a.prixVente),
      stockActuel: String(a.stockActuel),
      stockMinimum: String(a.stockMinimum),
      active: a.active,
    });
    setShowArticleModal(true);
  };

  const openDuplicateArticle = (a: ArticleSuperette) => {
    setEditingArticle(null);
    setShowArticleScanner(false);
    setFormArticle({
      nom: `${a.nom} (variante)`,
      codeBarres: '',
      marque: a.marque || '',
      conditionnement: a.conditionnement || '',
      imageUrl: '',
      categorie: a.categorie,
      unite: a.unite,
      unitesParCarton: a.unitesParCarton && a.unitesParCarton > 1 ? String(a.unitesParCarton) : '',
      prixAchat: String(a.prixAchat),
      prixVente: String(a.prixVente),
      stockActuel: '0',
      stockMinimum: String(a.stockMinimum),
      active: true,
    });
    setShowArticleModal(true);
  };

  const handleArticleBarcodeScan = async (barcode: string) => {
    setShowArticleScanner(false);
    setFormArticle(p => ({ ...p, codeBarres: barcode }));
    setLookingUpArticleBarcode(true);
    try {
      const result = await lookupProductByBarcode(barcode);
      if (result.status === 'found') {
        const { product } = result;
        if (product.articleExistant && (!editingArticle || product.articleExistant.id !== editingArticle.id)) {
          toast.error(`Code-barres déjà utilisé par « ${product.articleExistant.nom} »`);
          return;
        }
        setFormArticle(p => ({
          ...p,
          codeBarres: barcode,
          nom: p.nom.trim() ? p.nom : product.nom,
          marque: p.marque.trim() ? p.marque : (product.marque || ''),
          conditionnement: p.conditionnement.trim() ? p.conditionnement : (product.conditionnement || ''),
          imageUrl: p.imageUrl.trim() ? p.imageUrl : (product.imageUrl || ''),
          categorie: product.categorie || p.categorie,
          unite: product.uniteSuggeree || p.unite,
        }));
        toast.success(
          product.source === 'open_food_facts'
            ? 'Produit trouvé via Open Food Facts — vérifiez les champs préremplis'
            : 'Informations produit préremplies'
        );
      } else if (result.status === 'not_found') {
        toast(result.warning || 'Code-barres enregistré. Complétez la fiche manuellement.', { icon: 'ℹ️' });
      }
    } finally {
      setLookingUpArticleBarcode(false);
    }
  };

  const handleSaveArticle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formArticle.nom.trim()) {
      toast.error('Indiquez le nom de l’article');
      return;
    }
    const prixAchat = Math.max(0, parseFloat(formArticle.prixAchat) || 0);
    const prixVente = Math.max(0, parseFloat(formArticle.prixVente) || 0);
    if (prixVente <= 0) {
      toast.error('Indiquez un prix de vente valide');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        nom: formArticle.nom.trim(),
        codeBarres: formArticle.codeBarres.trim() || undefined,
        marque: formArticle.marque.trim() || undefined,
        conditionnement: formArticle.conditionnement.trim() || undefined,
        imageUrl: formArticle.imageUrl.trim() || undefined,
        categorie: formArticle.categorie,
        unite: formArticle.unite,
        unitesParCarton: parseInt(formArticle.unitesParCarton, 10) > 1 ? parseInt(formArticle.unitesParCarton, 10) : undefined,
        prixAchat,
        prixVente,
        stockActuel: Math.max(0, parseFloat(formArticle.stockActuel) || 0),
        stockMinimum: Math.max(0, parseFloat(formArticle.stockMinimum) || 0),
        active: formArticle.active,
      };
      if (editingArticle) {
        const { synced } = await modifierArticle(editingArticle.id, payload);
        toast.success(synced ? 'Article mis à jour' : 'Article modifié en local (sync Firebase en attente)');
      } else {
        const { synced } = await ajouterArticle(payload);
        toast.success(synced ? 'Article ajouté à la supérette' : 'Article enregistré en local (sync Firebase en attente)');
      }
      setShowArticleModal(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erreur lors de l’enregistrement');
    } finally {
      setBusy(false);
    }
  };

  const openReception = (art?: ArticleSuperette) => {
    const cible = art || articles[0];
    const parCarton = cible?.unitesParCarton && cible.unitesParCarton > 1 ? cible.unitesParCarton : 0;
    setRecArticleId(cible?.id || '');
    setRecMode(parCarton > 1 ? 'carton' : 'unite');
    setRecQuantite('');
    setRecPrixAchat(
      cible && cible.prixAchat > 0
        ? String(parCarton > 1 ? Math.round(cible.prixAchat * parCarton) : cible.prixAchat)
        : ''
    );
    setRecDate(new Date().toISOString().split('T')[0]);
    setRecReference('');
    setShowReceptionModal(true);
  };

  const handleSaveReception = async (e: React.FormEvent) => {
    e.preventDefault();
    const rawQte = parseFloat(recQuantite);
    const rawPrix = parseFloat(recPrixAchat) || 0;
    if (!recArticleId || isNaN(rawQte) || rawQte <= 0) {
      toast.error('Sélectionnez un article et une quantité valide');
      return;
    }
    const art = articles.find(a => a.id === recArticleId);
    const parCarton = art?.unitesParCarton && art.unitesParCarton > 1 ? art.unitesParCarton : 1;
    const isCarton = recMode === 'carton' && parCarton > 1;
    const qteUnites = isCarton ? Math.round(rawQte * parCarton * 100) / 100 : rawQte;
    const prixUnitaire = isCarton ? Math.round(rawPrix / parCarton) : rawPrix;

    setBusy(true);
    try {
      const d = new Date(recDate);
      d.setHours(12, 0, 0, 0);
      const { synced } = await receptionnerStock({
        articleId: recArticleId,
        quantite: qteUnites,
        prixAchat: prixUnitaire,
        date: d,
        motif: isCarton
          ? `Réception gros : ${rawQte} carton(s) × ${parCarton} = +${qteUnites} ${art?.unite || 'u'} (${art?.nom || ''})`
          : undefined,
        reference: recReference
      });
      toast.success(
        synced
          ? `Réception enregistrée : +${qteUnites} ${art?.unite || 'u'}`
          : `Réception enregistrée en local : +${qteUnites} ${art?.unite || 'u'} (sync en attente)`
      );
      setShowReceptionModal(false);
    } catch {
      toast.error('Erreur lors de la réception');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveInventaire = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inventaireArticle) return;
    const parCarton = inventaireArticle.unitesParCarton && inventaireArticle.unitesParCarton > 1
      ? inventaireArticle.unitesParCarton
      : 0;
    const cartons = parCarton > 1 ? (parseFloat(inventaireCartons) || 0) : 0;
    const unites = parseFloat(inventaireQte) || 0;
    const qte = parCarton > 1 ? Math.round((cartons * parCarton + unites) * 100) / 100 : parseFloat(inventaireQte);

    if (isNaN(qte) || qte < 0 || cartons < 0 || unites < 0) {
      toast.error('Quantité invalide');
      return;
    }
    setBusy(true);
    try {
      const { synced } = await ajusterStock({
        articleId: inventaireArticle.id,
        nouveauStock: qte,
        motif: parCarton > 1
          ? `Inventaire : ${cartons} carton(s) × ${parCarton} + ${unites} = ${qte} ${inventaireArticle.unite}`
          : undefined,
      });
      toast.success(
        synced
          ? `Stock de ${inventaireArticle.nom} ajusté à ${qte} ${inventaireArticle.unite}`
          : `Stock de ${inventaireArticle.nom} ajusté en local à ${qte} (sync en attente)`
      );
      setInventaireArticle(null);
    } catch {
      toast.error('Erreur lors de l’ajustement');
    } finally {
      setBusy(false);
    }
  };

  const margePreview = (parseFloat(formArticle.prixVente) || 0) - (parseFloat(formArticle.prixAchat) || 0);
  const recSelectedArt = articles.find(a => a.id === recArticleId);
  const recParCarton = recSelectedArt?.unitesParCarton && recSelectedArt.unitesParCarton > 1 ? recSelectedArt.unitesParCarton : 0;
  const recIsCarton = recMode === 'carton' && recParCarton > 1;
  const recUnitesPreview = recIsCarton ? Math.round((parseFloat(recQuantite) || 0) * recParCarton * 100) / 100 : (parseFloat(recQuantite) || 0);
  const recPrixUnitairePreview = recIsCarton ? Math.round((parseFloat(recPrixAchat) || 0) / recParCarton) : (parseFloat(recPrixAchat) || 0);
  const recMontantTotal = (parseFloat(recQuantite) || 0) * (parseFloat(recPrixAchat) || 0);

  return (
    <div className="space-y-6">
      {/* En-tête */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 bg-teal-50 rounded-xl flex items-center justify-center shrink-0 border border-teal-200/70">
            <Icon icon="mdi:shopping-outline" className="text-xl text-teal-700" />
          </div>
          <div className="min-w-0">
            <h1 className="font-display text-2xl font-semibold text-sand-900 truncate">Supérette</h1>
            <p className="text-sand-500 text-sm truncate">Articles en rayon, prix d&apos;achat/vente &amp; réapprovisionnements</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => chargerDonnees(true)}
            className="p-2 text-sand-500 hover:text-sand-900 hover:bg-sand-100 rounded-lg border border-sand-200 bg-white shadow-xs transition-colors"
            title="Actualiser"
          >
            <Icon icon="mdi:refresh" className={`text-lg ${isLoading ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={() => {
              setScanWorkflowMode('inventaire');
              setShowScanWorkflow(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs sm:text-sm font-semibold shadow-xs transition-colors"
          >
            <Icon icon="mdi:barcode-scan" className="text-base" />
            <span>Scanner un produit</span>
          </button>
          <button
            onClick={() => openReception()}
            disabled={articles.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs sm:text-sm font-semibold shadow-xs transition-colors disabled:opacity-40"
          >
            <Icon icon="mdi:truck-delivery-outline" className="text-base" />
            <span>Réception / Achat</span>
          </button>
          <button
            onClick={openNewArticle}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-sand-900 hover:bg-sand-800 text-white rounded-xl text-xs sm:text-sm font-semibold shadow-xs transition-colors"
          >
            <Icon icon="mdi:plus" className="text-base" />
            <span>Nouvel Article</span>
          </button>
        </div>
      </div>

      {/* 4 Cartes KPI */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-sand-200 shadow-card flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
            <Icon icon="mdi:package-variant-closed" className="w-6 h-6" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-sand-500 uppercase tracking-wide">Articles en Rayon</p>
            <p className="text-xl font-black text-sand-900 mt-0.5">{nbActifs} article{nbActifs > 1 ? 's' : ''}</p>
            <p className="text-[11px] text-sand-400 mt-0.5 truncate">Disponibles en Caisse (onglet Supérette)</p>
          </div>
        </div>

        <div className={`bg-white p-5 rounded-2xl border shadow-card flex items-center gap-4 ${nbFaibles > 0 ? 'border-amber-300 bg-amber-50/20' : 'border-sand-200'}`}>
          <div className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${nbFaibles > 0 ? 'bg-amber-100 text-amber-800' : 'bg-emerald-50 text-emerald-700'}`}>
            <Icon icon={nbFaibles > 0 ? 'mdi:alert' : 'mdi:check-circle'} className="w-6 h-6" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-sand-500 uppercase tracking-wide">Stock Faible</p>
            <p className={`text-xl font-black mt-0.5 ${nbFaibles > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
              {nbFaibles} article{nbFaibles > 1 ? 's' : ''}
            </p>
            <p className="text-[11px] text-sand-400 mt-0.5 truncate">
              {nbFaibles > 0 ? 'Réapprovisionnement conseillé' : 'Tous les rayons sont fournis'}
            </p>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-sand-200 shadow-card flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-sand-100 text-sand-700 flex items-center justify-center shrink-0">
            <Icon icon="mdi:cash-multiple" className="w-6 h-6" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-sand-500 uppercase tracking-wide">Valeur Stock (Achat)</p>
            <p className="text-xl font-black text-sand-900 mt-0.5 truncate">{formatCurrency(Math.round(valeurStock))}</p>
            <p className="text-[11px] text-sand-400 mt-0.5 truncate">Valorisée au prix d&apos;achat</p>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-emerald-200/80 shadow-card flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
            <Icon icon="mdi:trending-up" className="w-6 h-6" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-sand-500 uppercase tracking-wide">Valeur Espérée (Vente)</p>
            <p className="text-xl font-black text-emerald-700 mt-0.5 truncate">{formatCurrency(Math.round(valeurVentePotentielle))}</p>
            <p className="text-[11px] text-emerald-700/80 font-medium mt-0.5 truncate">
              Marge potentielle : {margePotentielle >= 0 ? '+' : ''}{formatCurrency(Math.round(margePotentielle))}
            </p>
          </div>
        </div>
      </div>

      {/* Onglets */}
      <div className="bg-white rounded-2xl border border-sand-200 shadow-card overflow-hidden">
        <div className="border-b border-sand-100 px-5 flex flex-wrap items-center justify-between gap-3">
          <nav className="flex gap-4">
            <button
              onClick={() => setActiveTab('articles')}
              className={`py-3.5 px-1 border-b-2 text-sm font-semibold flex items-center gap-1.5 transition-colors ${
                activeTab === 'articles'
                  ? 'border-teal-600 text-teal-700'
                  : 'border-transparent text-sand-500 hover:text-sand-800'
              }`}
            >
              <Icon icon="mdi:view-list-outline" className="text-lg" />
              <span>Articles &amp; Stock ({articles.length})</span>
            </button>
            <button
              onClick={() => setActiveTab('mouvements')}
              className={`py-3.5 px-1 border-b-2 text-sm font-semibold flex items-center gap-1.5 transition-colors ${
                activeTab === 'mouvements'
                  ? 'border-teal-600 text-teal-700'
                  : 'border-transparent text-sand-500 hover:text-sand-800'
              }`}
            >
              <Icon icon="mdi:swap-horizontal" className="text-lg" />
              <span>Mouvements ({mouvements.length})</span>
            </button>
          </nav>

          {activeTab === 'articles' && (
            <div className="flex items-center gap-2 py-2">
              <select
                value={catFiltre}
                onChange={e => setCatFiltre(e.target.value as CategorieSuperette | 'Toutes')}
                className="text-xs bg-sand-50 border border-sand-200 rounded-lg px-2.5 py-1.5 text-sand-700 outline-none"
              >
                <option value="Toutes">Toutes catégories</option>
                {CATEGORIES_SUPERETTE.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
              <div className="relative">
                <Icon icon="mdi:magnify" className="absolute left-2.5 top-1/2 -translate-y-1/2 text-sand-400" />
                <input
                  type="text"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Rechercher..."
                  className="pl-8 pr-3 py-1.5 text-xs bg-sand-50 border border-sand-200 rounded-lg outline-none focus:bg-white focus:border-teal-600"
                />
              </div>
            </div>
          )}
        </div>

        {activeTab === 'articles' ? (
          <div className="overflow-x-auto">
            {articlesFiltres.length === 0 ? (
              <div className="py-12 text-center text-sand-500">
                <Icon icon="mdi:shopping-outline" className="w-12 h-12 mx-auto text-sand-300 mb-3" />
                <p className="text-sm font-semibold text-sand-700">Aucun article supérette</p>
                <p className="text-xs text-sand-400 mt-1">Ajoutez vos boissons, produits laitiers, épicerie… pour les vendre en Caisse.</p>
                <button
                  onClick={openNewArticle}
                  className="mt-4 px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-semibold"
                >
                  + Ajouter un premier article
                </button>
              </div>
            ) : (
              <table className="w-full text-xs sm:text-sm border-collapse min-w-[700px]">
                <thead>
                  <tr className="bg-sand-50 border-b border-sand-200 text-left text-[11px] uppercase text-sand-500 font-semibold">
                    <th className="py-3 px-4">Article</th>
                    <th className="py-3 px-3">Catégorie</th>
                    <th className="py-3 px-3 text-right">Prix d&apos;achat</th>
                    <th className="py-3 px-3 text-right">Prix de vente</th>
                    <th className="py-3 px-3 text-right">Marge</th>
                    <th className="py-3 px-3 text-right">Stock actuel</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-sand-100 tabular-nums">
                  {articlesFiltres.map(a => {
                    const marge = a.prixVente - a.prixAchat;
                    const estBas = a.stockMinimum > 0 && a.stockActuel <= a.stockMinimum;
                    return (
                      <tr key={a.id} className="hover:bg-sand-50/70 transition-colors">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            {a.imageUrl ? (
                              <img
                                src={a.imageUrl}
                                alt={a.nom}
                                className="w-10 h-10 rounded-xl object-cover border border-sand-200 bg-sand-50 shrink-0"
                              />
                            ) : (
                              <div className="w-10 h-10 rounded-xl bg-teal-50/70 border border-teal-100 text-teal-500 flex items-center justify-center shrink-0">
                                <Icon icon="mdi:shopping-outline" className="w-5 h-5" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="font-semibold text-sand-900">{a.nom}</div>
                              <div className="text-[11px] text-sand-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span>Unité : {a.unite}</span>
                                {a.unitesParCarton && a.unitesParCarton > 1 && (
                                  <span className="text-teal-700 font-semibold">· ×{a.unitesParCarton}/carton</span>
                                )}
                                {a.marque && <span>· {a.marque}</span>}
                                {a.conditionnement && <span>· {a.conditionnement}</span>}
                                {a.codeBarres && (
                                  <span className="font-mono text-sand-500 bg-sand-100 px-1.5 rounded">
                                    {a.codeBarres}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-teal-50 text-teal-800 border border-teal-200/60">
                            {a.categorie}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right text-sand-600">{formatCurrency(a.prixAchat)}</td>
                        <td className="py-3 px-3 text-right font-bold text-sand-900">{formatCurrency(a.prixVente)}</td>
                        <td className="py-3 px-3 text-right font-semibold text-emerald-700">
                          {marge >= 0 ? `+${formatCurrency(marge)}` : formatCurrency(marge)}
                        </td>
                        <td className="py-3 px-3 text-right">
                          <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold ${
                            a.stockActuel <= 0
                              ? 'bg-rose-50 text-rose-700 border border-rose-200'
                              : estBas
                              ? 'bg-amber-50 text-amber-800 border border-amber-200'
                              : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          }`}>
                            {a.stockActuel} {a.unite}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              onClick={() => openReception(a)}
                              className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200"
                              title="Réceptionner / Réapprovisionner"
                            >
                              + Réappro
                            </button>
                            <button
                              onClick={() => {
                                setInventaireArticle(a);
                                const parC = a.unitesParCarton && a.unitesParCarton > 1 ? a.unitesParCarton : 0;
                                if (parC > 1) {
                                  setInventaireCartons(String(Math.floor(a.stockActuel / parC)));
                                  setInventaireQte(String(Math.round((a.stockActuel % parC) * 100) / 100));
                                } else {
                                  setInventaireCartons('0');
                                  setInventaireQte(String(a.stockActuel));
                                }
                              }}
                              className="p-1.5 rounded-lg text-sand-500 hover:text-sand-900 hover:bg-sand-100"
                              title="Ajuster le stock (Inventaire)"
                            >
                              <Icon icon="mdi:clipboard-check-outline" className="text-base" />
                            </button>
                            <button
                              onClick={() => openDuplicateArticle(a)}
                              className="p-1.5 rounded-lg text-sand-500 hover:text-teal-700 hover:bg-teal-50"
                              title="Dupliquer pour créer une variante"
                            >
                              <Icon icon="mdi:content-copy" className="text-base" />
                            </button>
                            <button
                              onClick={() => openEditArticle(a)}
                              className="p-1.5 rounded-lg text-sand-500 hover:text-amber-700 hover:bg-amber-50"
                              title="Modifier"
                            >
                              <Icon icon="mdi:pencil-outline" className="text-base" />
                            </button>
                            <button
                              onClick={() => setDeletingArticle(a)}
                              className="p-1.5 rounded-lg text-sand-400 hover:text-danger-600 hover:bg-danger-50"
                              title="Supprimer"
                            >
                              <Icon icon="mdi:trash-can-outline" className="text-base" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            {mouvements.length === 0 ? (
              <div className="py-12 text-center text-sand-400 text-sm">
                Aucun mouvement enregistré pour la supérette.
              </div>
            ) : (
              <table className="w-full text-xs sm:text-sm border-collapse min-w-[650px]">
                <thead>
                  <tr className="bg-sand-50 border-b border-sand-200 text-left text-[11px] uppercase text-sand-500 font-semibold">
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-3">Type</th>
                    <th className="py-3 px-3">Article</th>
                    <th className="py-3 px-3 text-right">Quantité</th>
                    <th className="py-3 px-3 text-right">Montant</th>
                    <th className="py-3 px-4">Motif</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-sand-100 tabular-nums">
                  {mouvements.map(m => (
                    <tr key={m.id} className="hover:bg-sand-50/70">
                      <td className="py-2.5 px-4 text-sand-500 whitespace-nowrap">
                        {new Date(m.date).toLocaleDateString('fr-FR')}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                          m.type === 'achat'
                            ? 'bg-emerald-50 text-emerald-700'
                            : m.type === 'vente'
                            ? 'bg-sky-50 text-sky-700'
                            : 'bg-amber-50 text-amber-700'
                        }`}>
                          {m.type === 'achat' ? 'Achat' : m.type === 'vente' ? 'Vente caisse' : 'Ajustement'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-sand-900">{m.articleNom}</td>
                      <td className={`py-2.5 px-3 text-right font-bold ${m.type === 'vente' ? 'text-rose-700' : 'text-emerald-700'}`}>
                        {m.type === 'vente' ? `-${m.quantite}` : m.type === 'achat' ? `+${m.quantite}` : `${m.quantite > 0 ? '+' : ''}${m.quantite}`}
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold text-sand-900">
                        {formatCurrency(m.montantTotal)}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-sand-500 truncate max-w-[240px]">
                        {m.motif || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {/* Modale Création / Modification Article */}
      <Modal
        isOpen={showArticleModal}
        onClose={() => {
          setShowArticleScanner(false);
          setShowArticleModal(false);
        }}
        title={editingArticle ? 'Modifier l’article Supérette' : 'Nouvel article Supérette'}
        size="md"
      >
        <form onSubmit={handleSaveArticle} className="space-y-4">
          {/* Code-barres + action Scanner */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-xs font-semibold text-sand-700">
                Code-barres (optionnel)
              </label>
              <button
                type="button"
                onClick={() => setShowArticleScanner(v => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 transition-colors"
              >
                <Icon icon="mdi:barcode-scan" className="w-3.5 h-3.5" />
                {showArticleScanner ? 'Fermer caméra' : 'Scanner un produit'}
              </button>
            </div>
            <div className="relative">
              <input
                type="text"
                inputMode="numeric"
                value={formArticle.codeBarres}
                onChange={e => setFormArticle(p => ({ ...p, codeBarres: e.target.value }))}
                placeholder="Ex : 3017620422003 (laisser vide si sans code-barres)"
                className="w-full px-3 py-2 text-sm font-mono border border-sand-300 rounded-xl outline-none focus:border-teal-600"
              />
              {lookingUpArticleBarcode && (
                <Icon icon="mdi:loading" className="w-4 h-4 text-teal-600 animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
              )}
            </div>
            {showArticleScanner && (
              <BarcodeScanner
                onDetected={handleArticleBarcodeScan}
                onClose={() => setShowArticleScanner(false)}
                title="Scanner le code-barres"
                subtitle="Le nom, la marque et la catégorie seront préremplis si connus"
              />
            )}
          </div>

          {/* Photo du produit (optionnel) */}
          <div className="p-3 rounded-xl bg-sand-50 border border-sand-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-sand-700">Photo du produit (optionnel)</label>
              {formArticle.imageUrl && (
                <button
                  type="button"
                  onClick={() => setFormArticle(p => ({ ...p, imageUrl: '' }))}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-600 hover:text-rose-700"
                >
                  <Icon icon="mdi:trash-can-outline" className="w-3.5 h-3.5" />
                  Retirer
                </button>
              )}
            </div>
            <div className="flex items-center gap-3">
              <div className="w-14 h-14 rounded-xl border border-sand-200 bg-white flex items-center justify-center overflow-hidden shrink-0">
                {formArticle.imageUrl ? (
                  <img src={formArticle.imageUrl} alt="Aperçu produit" className="w-full h-full object-cover" />
                ) : (
                  <Icon icon="mdi:image-plus-outline" className="w-6 h-6 text-sand-300" />
                )}
              </div>
              <div className="flex-1 space-y-1.5 min-w-0">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sand-900 hover:bg-sand-800 text-white text-xs font-semibold cursor-pointer transition-colors">
                  <Icon icon="mdi:camera-plus-outline" className="w-4 h-4" />
                  <span>Photo / Galerie</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      try {
                        const compressed = await compressProductImage(file);
                        setFormArticle(p => ({ ...p, imageUrl: compressed }));
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : 'Erreur lors du traitement de l’image');
                      } finally {
                        e.target.value = '';
                      }
                    }}
                  />
                </label>
                <input
                  type="text"
                  value={formArticle.imageUrl.startsWith('data:') ? '' : formArticle.imageUrl}
                  onChange={e => setFormArticle(p => ({ ...p, imageUrl: e.target.value }))}
                  placeholder="Ou coller une URL d’image https://..."
                  className="w-full px-2.5 py-1.5 text-xs border border-sand-300 rounded-lg bg-white outline-none focus:border-teal-600"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-sand-700 mb-1">Nom de l&apos;article *</label>
            <input
              type="text"
              required
              value={formArticle.nom}
              onChange={e => setFormArticle(p => ({ ...p, nom: e.target.value }))}
              placeholder="Ex : Jus de bissap 1L, Eau Kirène 1,5L, Lait Vitalait..."
              className="w-full px-3 py-2 text-sm border border-sand-300 rounded-xl outline-none focus:border-teal-600"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-sand-700 mb-1">Marque</label>
              <input
                type="text"
                value={formArticle.marque}
                onChange={e => setFormArticle(p => ({ ...p, marque: e.target.value }))}
                placeholder="Ex : Kirène, Vitalait..."
                className="w-full px-3 py-2 text-sm border border-sand-300 rounded-xl outline-none focus:border-teal-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-sand-700 mb-1">Conditionnement</label>
              <input
                type="text"
                value={formArticle.conditionnement}
                onChange={e => setFormArticle(p => ({ ...p, conditionnement: e.target.value }))}
                placeholder="Ex : 1,5 L, 500 g..."
                className="w-full px-3 py-2 text-sm border border-sand-300 rounded-xl outline-none focus:border-teal-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-sand-700 mb-1">Catégorie</label>
              <select
                value={formArticle.categorie}
                onChange={e => setFormArticle(p => ({ ...p, categorie: e.target.value as CategorieSuperette }))}
                className="w-full px-3 py-2 text-sm border border-sand-300 rounded-xl bg-white outline-none focus:border-teal-600"
              >
                {CATEGORIES_SUPERETTE.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-sand-700 mb-1">Unité vente</label>
              <select
                value={formArticle.unite}
                onChange={e => setFormArticle(p => ({ ...p, unite: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-sand-300 rounded-xl bg-white outline-none focus:border-teal-600"
              >
                {UNITES.map(u => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-sand-700 mb-1">Qté / carton</label>
              <input
                type="number"
                min="2"
                step="1"
                value={formArticle.unitesParCarton}
                onChange={e => setFormArticle(p => ({ ...p, unitesParCarton: e.target.value }))}
                placeholder="Ex : 24"
                title="Nombre d'unités dans un carton/pack acheté en gros"
                className="w-full px-3 py-2 text-sm border border-sand-300 rounded-xl outline-none focus:border-teal-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-sand-700 mb-1">Prix d&apos;achat (FCFA)</label>
              <input
                type="number"
                min="0"
                step="1"
                value={formArticle.prixAchat}
                onChange={e => setFormArticle(p => ({ ...p, prixAchat: e.target.value }))}
                placeholder="Ex : 350"
                className="w-full px-3 py-2 text-sm font-semibold border border-sand-300 rounded-xl outline-none focus:border-teal-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-sand-700 mb-1">Prix de vente (FCFA) *</label>
              <input
                type="number"
                min="1"
                step="1"
                required
                value={formArticle.prixVente}
                onChange={e => setFormArticle(p => ({ ...p, prixVente: e.target.value }))}
                placeholder="Ex : 500"
                className="w-full px-3 py-2 text-sm font-semibold border border-sand-300 rounded-xl outline-none focus:border-teal-600"
              />
            </div>
          </div>

          {(parseFloat(formArticle.prixVente) > 0) && (
            <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between text-xs">
              <span className="text-emerald-900 font-medium">Marge unitaire estimée</span>
              <strong className="text-emerald-700 text-sm">
                {margePreview >= 0 ? `+${formatCurrency(margePreview)}` : formatCurrency(margePreview)}
              </strong>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-sand-700 mb-1">Stock actuel</label>
              <input
                type="number"
                min="0"
                step="any"
                value={formArticle.stockActuel}
                onChange={e => setFormArticle(p => ({ ...p, stockActuel: e.target.value }))}
                className="w-full px-3 py-2 text-sm font-semibold border border-sand-300 rounded-xl outline-none focus:border-teal-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-sand-700 mb-1">Seuil d&apos;alerte</label>
              <input
                type="number"
                min="0"
                step="1"
                value={formArticle.stockMinimum}
                onChange={e => setFormArticle(p => ({ ...p, stockMinimum: e.target.value }))}
                className="w-full px-3 py-2 text-sm font-semibold border border-sand-300 rounded-xl outline-none focus:border-teal-600"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-sand-100">
            <button
              type="button"
              onClick={() => setShowArticleModal(false)}
              className="px-4 py-2 text-xs font-semibold text-sand-600 border border-sand-200 rounded-xl hover:bg-sand-50"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white rounded-xl disabled:opacity-50"
            >
              {busy ? 'Enregistrement...' : editingArticle ? 'Mettre à jour' : 'Ajouter l’article'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modale Réception / Achat fournisseur */}
      <Modal
        isOpen={showReceptionModal}
        onClose={() => setShowReceptionModal(false)}
        title="Réception / Achat Supérette"
        size="md"
      >
        <form onSubmit={handleSaveReception} className="space-y-4">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-sand-100">
            <span className="text-xs text-sand-500">Sélectionnez un article ou scannez son code-barres</span>
            <button
              type="button"
              onClick={() => {
                setShowReceptionModal(false);
                setScanWorkflowMode('reception');
                setShowScanWorkflow(true);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 transition-colors shrink-0"
            >
              <Icon icon="mdi:barcode-scan" className="w-3.5 h-3.5" />
              Scanner un produit
            </button>
          </div>
          <div>
            <label className="block text-xs font-semibold text-sand-700 mb-1">Article *</label>
            <select
              value={recArticleId}
              onChange={e => {
                setRecArticleId(e.target.value);
                const found = articles.find(a => a.id === e.target.value);
                const parC = found?.unitesParCarton && found.unitesParCarton > 1 ? found.unitesParCarton : 0;
                setRecMode(parC > 1 ? 'carton' : 'unite');
                if (found) {
                  setRecPrixAchat(
                    found.prixAchat > 0
                      ? String(parC > 1 ? Math.round(found.prixAchat * parC) : found.prixAchat)
                      : ''
                  );
                }
              }}
              className="w-full px-3 py-2 text-sm font-semibold border border-sand-300 rounded-xl bg-white outline-none focus:border-emerald-600"
              required
            >
              {articles.map(a => (
                <option key={a.id} value={a.id}>
                  {a.nom} (Stock : {a.stockActuel} {a.unite}{a.unitesParCarton && a.unitesParCarton > 1 ? ` · ×${a.unitesParCarton}/carton` : ''})
                </option>
              ))}
            </select>
          </div>

          {recParCarton > 1 && (
            <div className="flex items-center p-1 rounded-xl bg-sand-100 border border-sand-200 gap-1">
              <button
                type="button"
                onClick={() => {
                  setRecMode('carton');
                  if (recSelectedArt && recSelectedArt.prixAchat > 0) {
                    setRecPrixAchat(String(Math.round(recSelectedArt.prixAchat * recParCarton)));
                  }
                }}
                className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  recMode === 'carton' ? 'bg-emerald-600 text-white shadow-xs' : 'text-sand-600 hover:text-sand-900'
                }`}
              >
                Par carton / pack (×{recParCarton})
              </button>
              <button
                type="button"
                onClick={() => {
                  setRecMode('unite');
                  if (recSelectedArt && recSelectedArt.prixAchat > 0) {
                    setRecPrixAchat(String(recSelectedArt.prixAchat));
                  }
                }}
                className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  recMode === 'unite' ? 'bg-sand-900 text-white shadow-xs' : 'text-sand-600 hover:text-sand-900'
                }`}
              >
                À l&apos;unité ({recSelectedArt?.unite || 'u'})
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-sand-700 mb-1">
                {recIsCarton ? `Nombre de cartons (×${recParCarton}) *` : `Quantité reçue (${recSelectedArt?.unite || 'u'}) *`}
              </label>
              <input
                type="number"
                min="0.1"
                step="any"
                required
                value={recQuantite}
                onChange={e => setRecQuantite(e.target.value)}
                placeholder={recIsCarton ? 'Ex : 5' : 'Ex : 24'}
                className="w-full px-3 py-2 text-sm font-semibold border border-sand-300 rounded-xl outline-none focus:border-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-sand-700 mb-1">
                {recIsCarton ? 'Prix d’achat du carton (FCFA)' : 'Prix d’achat unitaire (FCFA)'}
              </label>
              <input
                type="number"
                min="0"
                step="1"
                value={recPrixAchat}
                onChange={e => setRecPrixAchat(e.target.value)}
                className="w-full px-3 py-2 text-sm font-semibold border border-sand-300 rounded-xl outline-none focus:border-emerald-600"
              />
            </div>
          </div>

          {(recMontantTotal > 0 || (recIsCarton && recUnitesPreview > 0)) && (
            <div className="px-3.5 py-2.5 bg-emerald-50 border border-emerald-200 rounded-xl space-y-1 text-xs">
              {recIsCarton && (
                <div className="flex items-center justify-between text-emerald-900">
                  <span>Ajouté au stock :</span>
                  <strong>+{recUnitesPreview} {recSelectedArt?.unite || 'u'} ({formatCurrency(recPrixUnitairePreview)} / {recSelectedArt?.unite || 'u'})</strong>
                </div>
              )}
              {recMontantTotal > 0 && (
                <div className="flex items-center justify-between">
                  <span className="font-medium text-emerald-900">Coût total d&apos;achat</span>
                  <strong className="text-sm font-bold text-emerald-700">{formatCurrency(recMontantTotal)}</strong>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-sand-700 mb-1">Date de réception</label>
              <input
                type="date"
                required
                value={recDate}
                onChange={e => setRecDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-sand-300 rounded-xl outline-none focus:border-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-sand-700 mb-1">Référence / Facture</label>
              <input
                type="text"
                value={recReference}
                onChange={e => setRecReference(e.target.value)}
                placeholder="Optionnel"
                className="w-full px-3 py-2 text-sm border border-sand-300 rounded-xl outline-none focus:border-emerald-600"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-sand-100">
            <button
              type="button"
              onClick={() => setShowReceptionModal(false)}
              className="px-4 py-2 text-xs font-semibold text-sand-600 border border-sand-200 rounded-xl hover:bg-sand-50"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl disabled:opacity-50"
            >
              {busy ? 'Enregistrement...' : 'Confirmer l’entrée en stock'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modale Inventaire rapide */}
      <Modal
        isOpen={inventaireArticle !== null}
        onClose={() => setInventaireArticle(null)}
        title={`Inventaire — ${inventaireArticle?.nom || ''}`}
        size="sm"
      >
        <form onSubmit={handleSaveInventaire} className="space-y-4">
          <p className="text-xs text-sand-600">
            Stock théorique actuel : <strong>{inventaireArticle?.stockActuel} {inventaireArticle?.unite}</strong>
          </p>
          {inventaireArticle?.unitesParCarton && inventaireArticle.unitesParCarton > 1 ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-sand-700 mb-1">
                    Cartons fermés (×{inventaireArticle.unitesParCarton})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={inventaireCartons}
                    onChange={e => setInventaireCartons(e.target.value)}
                    className="w-full px-3 py-2 text-base font-bold border border-sand-300 rounded-xl outline-none focus:border-teal-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-sand-700 mb-1">
                    + {inventaireArticle.unite}(s) en rayon
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={inventaireQte}
                    onChange={e => setInventaireQte(e.target.value)}
                    className="w-full px-3 py-2 text-base font-bold border border-sand-300 rounded-xl outline-none focus:border-teal-600"
                  />
                </div>
              </div>
              <div className="px-3 py-2 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-between text-xs">
                <span className="font-semibold text-teal-900">Total compté :</span>
                <strong className="text-sm font-extrabold text-teal-800">
                  {Math.round(((parseFloat(inventaireCartons) || 0) * inventaireArticle.unitesParCarton + (parseFloat(inventaireQte) || 0)) * 100) / 100} {inventaireArticle.unite}
                </strong>
              </div>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-semibold text-sand-700 mb-1">Stock réel compté en rayon</label>
              <input
                type="number"
                min="0"
                step="any"
                required
                value={inventaireQte}
                onChange={e => setInventaireQte(e.target.value)}
                className="w-full px-3 py-2 text-base font-bold border border-sand-300 rounded-xl outline-none focus:border-teal-600"
              />
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setInventaireArticle(null)}
              className="px-4 py-2 text-xs font-semibold text-sand-600 border border-sand-200 rounded-xl"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 text-xs font-semibold bg-sand-900 text-white rounded-xl"
            >
              Valider l&apos;ajustement
            </button>
          </div>
        </form>
      </Modal>

      {/* Modale Workflow Scan Inventaire / Réception enchaîné */}
      <ScanWorkflowModal
        isOpen={showScanWorkflow}
        onClose={() => setShowScanWorkflow(false)}
        initialMode={scanWorkflowMode}
      />

      {/* Confirmation suppression */}
      <ConfirmModal
        isOpen={deletingArticle !== null}
        onClose={() => setDeletingArticle(null)}
        onConfirm={async () => {
          if (deletingArticle) {
            await supprimerArticle(deletingArticle.id);
            toast.success('Article supprimé');
            setDeletingArticle(null);
          }
        }}
        title="Supprimer cet article ?"
        message={`Voulez-vous supprimer « ${deletingArticle?.nom} » de la supérette ?`}
        confirmText="Supprimer"
        type="danger"
      />
    </div>
  );
};
