import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '@iconify/react';
import toast from 'react-hot-toast';
import { Modal } from '../ui/Modal';
import { BarcodeScanner } from './BarcodeScanner';
import {
  lookupProductByBarcode,
  type BarcodeLookupResult
} from '../../services/barcodeLookupService';
import { useSuperetteStore } from '../../store/superetteStore';
import {
  CATEGORIES_SUPERETTE,
  type ArticleSuperette,
  type CategorieSuperette,
  type NormalizedBarcodeProduct
} from '../../types/superette';
import { formatCurrency } from '../../utils/currency';

export type ScanWorkflowMode = 'inventaire' | 'reception';

const UNITES = ['pièce', 'bouteille', 'canette', 'paquet', 'boîte', 'sachet', 'carton', 'kg', 'litre'];

interface ScanWorkflowModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialMode?: ScanWorkflowMode;
}

type ModalStep = 'scanning' | 'loading' | 'existing_action' | 'create_product' | 'error';

export const ScanWorkflowModal: React.FC<ScanWorkflowModalProps> = ({
  isOpen,
  onClose,
  initialMode = 'inventaire',
}) => {
  const { ajouterArticle, ajusterStock, receptionnerStock } = useSuperetteStore();

  const [mode, setMode] = useState<ScanWorkflowMode>(initialMode);
  const [step, setStep] = useState<ModalStep>('scanning');
  const [scannedBarcode, setScannedBarcode] = useState('');
  const [lookupWarning, setLookupWarning] = useState<string | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [isOfflineResult, setIsOfflineResult] = useState(false);

  // Produit existant reconnu
  const [existingArticle, setExistingArticle] = useState<ArticleSuperette | null>(null);
  const [externalSuggestion, setExternalSuggestion] = useState<NormalizedBarcodeProduct | null>(null);

  // Formulaire quantité (inventaire physique ou réception)
  const [quantiteInput, setQuantiteInput] = useState('');
  const [cartonsInput, setCartonsInput] = useState('');
  const [recScanMode, setRecScanMode] = useState<'unite' | 'carton'>('unite');
  const [prixAchatReception, setPrixAchatReception] = useState('');
  const [referenceReception, setReferenceReception] = useState('');
  const [motifInput, setMotifInput] = useState('');

  // Formulaire création produit inconnu ou suggéré (Open Food Facts)
  const [createForm, setCreateForm] = useState({
    nom: '',
    marque: '',
    conditionnement: '',
    categorie: 'Épicerie' as CategorieSuperette,
    unite: 'pièce',
    unitesParCarton: '',
    prixAchat: '',
    prixVente: '',
    quantite: '',
    stockMinimum: '5',
  });

  const [busy, setBusy] = useState(false);
  const [sessionCount, setSessionCount] = useState(0);

  const qtyInputRef = useRef<HTMLInputElement | null>(null);
  const createNomRef = useRef<HTMLInputElement | null>(null);
  const createQtyRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setStep('scanning');
      setScannedBarcode('');
      setLookupWarning(null);
      setLookupError(null);
      setExistingArticle(null);
      setExternalSuggestion(null);
      setSessionCount(0);
    }
  }, [isOpen, initialMode]);

  // Focus automatique sur la quantité dès qu'un produit existant est reconnu
  useEffect(() => {
    if (step === 'existing_action') {
      const id = setTimeout(() => {
        qtyInputRef.current?.focus();
        qtyInputRef.current?.select();
      }, 60);
      return () => clearTimeout(id);
    }
    if (step === 'create_product') {
      const id = setTimeout(() => {
        if (createNomRef.current && createNomRef.current.value.trim()) {
          createQtyRef.current?.focus();
        } else {
          createNomRef.current?.focus();
        }
      }, 60);
      return () => clearTimeout(id);
    }
  }, [step]);

  const resetToScanner = () => {
    setScannedBarcode('');
    setLookupWarning(null);
    setLookupError(null);
    setExistingArticle(null);
    setExternalSuggestion(null);
    setQuantiteInput('');
    setCartonsInput('');
    setRecScanMode('unite');
    setPrixAchatReception('');
    setReferenceReception('');
    setMotifInput('');
    setStep('scanning');
  };

  const applyLookupResult = (result: BarcodeLookupResult) => {
    setIsOfflineResult(result.offline);

    if (result.status === 'error') {
      setLookupError(result.message);
      setStep('error');
      return;
    }

    if (result.status === 'found') {
      const { product } = result;
      // Cas 1 : l'article existe déjà dans le catalogue ChezMina
      if (product.articleExistant) {
        const art = product.articleExistant;
        const parC = art.unitesParCarton && art.unitesParCarton > 1 ? art.unitesParCarton : 0;
        setExistingArticle(art);
        setExternalSuggestion(null);
        setRecScanMode(parC > 1 ? 'carton' : 'unite');
        if (mode === 'inventaire') {
          if (parC > 1) {
            setCartonsInput(String(Math.floor(art.stockActuel / parC)));
            setQuantiteInput(String(Math.round((art.stockActuel % parC) * 100) / 100));
          } else {
            setCartonsInput('0');
            setQuantiteInput(String(art.stockActuel));
          }
        } else {
          setCartonsInput('');
          setQuantiteInput('');
        }
        setPrixAchatReception(
          art.prixAchat > 0
            ? String(parC > 1 ? Math.round(art.prixAchat * parC) : art.prixAchat)
            : ''
        );
        setReferenceReception('');
        setMotifInput('');
        setStep('existing_action');
        return;
      }

      // Cas 2 : suggestion externe (Open Food Facts ou cache externe) — jamais enregistrée auto
      setExistingArticle(null);
      setExternalSuggestion(product);
      setCreateForm({
        nom: product.nom || '',
        marque: product.marque || '',
        conditionnement: product.conditionnement || '',
        categorie: product.categorie || 'Épicerie',
        unite: product.uniteSuggeree || 'pièce',
        unitesParCarton: '',
        prixAchat: '',
        prixVente: '',
        quantite: '',
        stockMinimum: '5',
      });
      setStep('create_product');
      return;
    }

    // Cas 3 : produit totalement inconnu
    setExistingArticle(null);
    setExternalSuggestion(null);
    setLookupWarning(result.warning || null);
    setCreateForm({
      nom: '',
      marque: '',
      conditionnement: '',
      categorie: 'Épicerie',
      unite: 'pièce',
      unitesParCarton: '',
      prixAchat: '',
      prixVente: '',
      quantite: '',
      stockMinimum: '5',
    });
    setStep('create_product');
  };

  const handleBarcodeDetected = async (barcode: string) => {
    setScannedBarcode(barcode);
    setLookupWarning(null);
    setLookupError(null);
    setStep('loading');

    const result = await lookupProductByBarcode(barcode);
    applyLookupResult(result);
  };

  const handleValidateExisting = async (scanNext: boolean) => {
    if (!existingArticle) return;
    const parCarton = existingArticle.unitesParCarton && existingArticle.unitesParCarton > 1
      ? existingArticle.unitesParCarton
      : 0;

    if (mode === 'inventaire') {
      const cartons = parCarton > 1 ? (parseFloat(cartonsInput) || 0) : 0;
      const unites = parseFloat(quantiteInput) || 0;
      const qte = parCarton > 1
        ? Math.round((cartons * parCarton + unites) * 100) / 100
        : parseFloat(quantiteInput);

      if (isNaN(qte) || qte < 0 || cartons < 0 || unites < 0) {
        toast.error('Indiquez une quantité comptée valide (≥ 0)');
        return;
      }
      setBusy(true);
      try {
        const { synced } = await ajusterStock({
          articleId: existingArticle.id,
          nouveauStock: qte,
          motif:
            motifInput.trim() ||
            (parCarton > 1
              ? `Inventaire scan : ${cartons} carton(s) × ${parCarton} + ${unites} = ${qte} ${existingArticle.unite}`
              : `Inventaire physique (scan ${existingArticle.codeBarres || ''}) : ${existingArticle.stockActuel} → ${qte} ${existingArticle.unite}`.trim()),
        });
        setSessionCount(c => c + 1);
        toast.success(
          synced
            ? `Inventaire validé : ${existingArticle.nom} → ${qte} ${existingArticle.unite}`
            : `Inventaire enregistré localement (sync en attente) : ${existingArticle.nom} → ${qte}`
        );
        if (scanNext) {
          resetToScanner();
        } else {
          onClose();
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Erreur lors de la mise à jour du stock');
      } finally {
        setBusy(false);
      }
    } else {
      // Mode réception de marchandises (entrée de stock + PMP)
      const rawQte = parseFloat(quantiteInput);
      if (isNaN(rawQte) || rawQte <= 0) {
        toast.error('Indiquez une quantité reçue supérieure à 0');
        return;
      }
      const isCarton = recScanMode === 'carton' && parCarton > 1;
      const qteUnites = isCarton ? Math.round(rawQte * parCarton * 100) / 100 : rawQte;
      const rawPrix = Math.max(0, parseFloat(prixAchatReception) || 0);
      const prixUnitaire = isCarton ? Math.round(rawPrix / parCarton) : rawPrix;

      setBusy(true);
      try {
        const now = new Date();
        const { synced } = await receptionnerStock({
          articleId: existingArticle.id,
          quantite: qteUnites,
          prixAchat: prixUnitaire,
          date: now,
          reference: referenceReception.trim() || undefined,
          motif:
            motifInput.trim() ||
            (isCarton
              ? `Réception gros (scan) : ${rawQte} carton(s) × ${parCarton} = +${qteUnites} ${existingArticle.unite}`
              : `Réception scannée : +${qteUnites} ${existingArticle.unite} de ${existingArticle.nom}`),
        });
        setSessionCount(c => c + 1);
        toast.success(
          synced
            ? `Réception validée : +${qteUnites} ${existingArticle.unite} de ${existingArticle.nom}`
            : `Réception enregistrée localement (sync en attente) : +${qteUnites} ${existingArticle.nom}`
        );
        if (scanNext) {
          resetToScanner();
        } else {
          onClose();
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Erreur lors de la réception');
      } finally {
        setBusy(false);
      }
    }
  };

  const handleCreateAndValidate = async (scanNext: boolean) => {
    if (!createForm.nom.trim()) {
      toast.error('Indiquez le nom du produit');
      createNomRef.current?.focus();
      return;
    }
    const prixVente = Math.max(0, parseFloat(createForm.prixVente) || 0);
    if (prixVente <= 0) {
      toast.error('Indiquez un prix de vente valide (> 0 FCFA)');
      return;
    }
    const prixAchat = Math.max(0, parseFloat(createForm.prixAchat) || 0);
    const qte = parseFloat(createForm.quantite);
    if (isNaN(qte) || qte < 0) {
      toast.error('Indiquez une quantité valide (≥ 0)');
      createQtyRef.current?.focus();
      return;
    }

    setBusy(true);
    try {
      const { article, synced } = await ajouterArticle({
        nom: createForm.nom.trim(),
        codeBarres: scannedBarcode || undefined,
        marque: createForm.marque.trim() || undefined,
        conditionnement: createForm.conditionnement.trim() || undefined,
        imageUrl: externalSuggestion?.imageUrl || undefined,
        categorie: createForm.categorie,
        unite: createForm.unite,
        unitesParCarton: parseInt(createForm.unitesParCarton, 10) > 1 ? parseInt(createForm.unitesParCarton, 10) : undefined,
        prixAchat,
        prixVente,
        stockActuel: mode === 'reception' ? 0 : qte,
        stockMinimum: Math.max(0, parseFloat(createForm.stockMinimum) || 0),
        active: true,
      });

      // En mode réception, enregistrer explicitement le mouvement d'achat si quantité > 0
      if (mode === 'reception' && qte > 0) {
        await receptionnerStock({
          articleId: article.id,
          quantite: qte,
          prixAchat,
          date: new Date(),
          motif: `Réception initiale (scan ${scannedBarcode})`,
        });
      }

      setSessionCount(c => c + 1);
      toast.success(
        synced
          ? `${article.nom} ajouté au catalogue Supérette (stock : ${qte})`
          : `${article.nom} enregistré en local — synchronisation Firebase en attente`
      );
      if (scanNext) {
        resetToScanner();
      } else {
        onClose();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erreur lors de la création du produit');
    } finally {
      setBusy(false);
    }
  };

  const existingParCarton =
    existingArticle?.unitesParCarton && existingArticle.unitesParCarton > 1
      ? existingArticle.unitesParCarton
      : 0;
  const totalInventaireCalcule = existingArticle
    ? existingParCarton > 1
      ? Math.round(((parseFloat(cartonsInput) || 0) * existingParCarton + (parseFloat(quantiteInput) || 0)) * 100) / 100
      : quantiteInput !== '' && !isNaN(parseFloat(quantiteInput))
        ? parseFloat(quantiteInput)
        : null
    : null;
  const ecartInventaire =
    existingArticle && totalInventaireCalcule !== null
      ? Math.round((totalInventaireCalcule - existingArticle.stockActuel) * 100) / 100
      : null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={mode === 'inventaire' ? 'Scanner · Inventaire physique' : 'Scanner · Réception marchandises'}
      size="lg"
    >
      <div className="space-y-4">
        {/* Barre de sélection stricte du type d'opération + compteur de session */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-sand-100">
          <div className="inline-flex p-1 rounded-xl bg-sand-100 border border-sand-200 gap-1">
            <button
              type="button"
              onClick={() => {
                setMode('inventaire');
                if (existingArticle) setQuantiteInput(String(existingArticle.stockActuel));
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                mode === 'inventaire'
                  ? 'bg-teal-600 text-white shadow-xs'
                  : 'text-sand-600 hover:text-sand-900'
              }`}
            >
              Inventaire physique
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('reception');
                if (existingArticle) setQuantiteInput('');
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                mode === 'reception'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-sand-600 hover:text-sand-900'
              }`}
            >
              Réception (+ Stock)
            </button>
          </div>

          {sessionCount > 0 && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-semibold">
              <Icon icon="mdi:check-all" className="w-4 h-4" />
              {sessionCount} validé{sessionCount > 1 ? 's' : ''}
            </span>
          )}
        </div>

        {/* ÉTAPE 1 : SCANNER CAMÉRA */}
        {step === 'scanning' && (
          <BarcodeScanner
            onDetected={handleBarcodeDetected}
            title={mode === 'inventaire' ? 'Scanner pour inventorier' : 'Scanner un colis reçu'}
            subtitle="Visez le code-barres du produit (détection automatique)"
          />
        )}

        {/* ÉTAPE 2 : CHARGEMENT RECHERCHE */}
        {step === 'loading' && (
          <div className="py-12 text-center space-y-3">
            <Icon icon="mdi:loading" className="w-10 h-10 mx-auto text-teal-600 animate-spin" />
            <p className="text-sm font-bold text-sand-900">Recherche du produit…</p>
            <p className="text-xs font-mono text-sand-500">Code-barres : {scannedBarcode}</p>
            <p className="text-[11px] text-sand-400">
              Vérification du catalogue ChezMina, cache local et Open Food Facts
            </p>
          </div>
        )}

        {/* ÉTAPE 3 : PRODUIT RECONNU DANS LE CATALOGUE */}
        {step === 'existing_action' && existingArticle && (
          <div className="space-y-4">
            <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                    <Icon icon="mdi:check-circle" className="w-3.5 h-3.5" />
                    Produit reconnu{isOfflineResult ? ' (cache hors-ligne)' : ''}
                  </span>
                  <h4 className="text-base font-extrabold text-sand-900 mt-1">{existingArticle.nom}</h4>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-sand-600 mt-0.5">
                    {existingArticle.marque && <span className="font-semibold">{existingArticle.marque}</span>}
                    {existingArticle.conditionnement && <span>· {existingArticle.conditionnement}</span>}
                    <span className="px-2 py-0.5 rounded-full bg-white border border-sand-200 text-[11px]">
                      {existingArticle.categorie}
                    </span>
                  </div>
                </div>
                <span className="text-[11px] font-mono text-sand-500 bg-white px-2 py-1 rounded-lg border border-sand-200">
                  {existingArticle.codeBarres || scannedBarcode}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-emerald-200/70 text-xs">
                <div>
                  <span className="text-sand-500">Stock actuel :</span>{' '}
                  <strong className="text-sand-900">
                    {existingArticle.stockActuel} {existingArticle.unite}
                  </strong>
                </div>
                <div className="text-right">
                  <span className="text-sand-500">Prix vente :</span>{' '}
                  <strong className="text-sand-900">{formatCurrency(existingArticle.prixVente)}</strong>
                </div>
              </div>
            </div>

            {/* Saisie quantité selon le mode strictement séparé */}
            <form
              onSubmit={e => {
                e.preventDefault();
                handleValidateExisting(true);
              }}
              className="space-y-3"
            >
              {mode === 'inventaire' && existingParCarton > 1 ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-sand-800 mb-1">
                        Cartons fermés (×{existingParCarton})
                      </label>
                      <input
                        ref={qtyInputRef}
                        type="number"
                        step="1"
                        min="0"
                        value={cartonsInput}
                        onChange={e => setCartonsInput(e.target.value)}
                        className="w-full px-4 py-3 text-lg font-extrabold text-sand-900 border-2 border-teal-500 rounded-xl outline-none focus:ring-2 focus:ring-teal-200"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-sand-800 mb-1">
                        + {existingArticle.unite}(s) en rayon
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={quantiteInput}
                        onChange={e => setQuantiteInput(e.target.value)}
                        className="w-full px-4 py-3 text-lg font-extrabold text-sand-900 border-2 border-sand-300 rounded-xl outline-none focus:border-teal-500"
                      />
                    </div>
                  </div>
                  <p className="text-xs font-semibold text-sand-600">
                    Total compté : <strong className="text-teal-800">{totalInventaireCalcule ?? 0} {existingArticle.unite}</strong>
                    {ecartInventaire !== null && (
                      <>
                        {' · '}Écart :{' '}
                        <span className={ecartInventaire === 0 ? 'text-sand-500' : ecartInventaire > 0 ? 'text-emerald-700' : 'text-rose-700'}>
                          {ecartInventaire > 0 ? `+${ecartInventaire}` : ecartInventaire} {existingArticle.unite}
                        </span>
                      </>
                    )}
                    {' · '}Aucune modification avant validation.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {mode === 'reception' && existingParCarton > 1 && (
                    <div className="flex items-center p-1 rounded-xl bg-sand-100 border border-sand-200 gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setRecScanMode('carton');
                          if (existingArticle.prixAchat > 0) {
                            setPrixAchatReception(String(Math.round(existingArticle.prixAchat * existingParCarton)));
                          }
                        }}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                          recScanMode === 'carton' ? 'bg-emerald-600 text-white shadow-xs' : 'text-sand-600'
                        }`}
                      >
                        Par carton (×{existingParCarton})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRecScanMode('unite');
                          setPrixAchatReception(String(existingArticle.prixAchat || ''));
                        }}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                          recScanMode === 'unite' ? 'bg-sand-900 text-white shadow-xs' : 'text-sand-600'
                        }`}
                      >
                        À l&apos;unité ({existingArticle.unite})
                      </button>
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-bold text-sand-800 mb-1">
                      {mode === 'inventaire'
                        ? `Quantité comptée en rayon (${existingArticle.unite}) *`
                        : recScanMode === 'carton' && existingParCarton > 1
                          ? `Nombre de cartons reçus (×${existingParCarton}) *`
                          : `Quantité reçue à ajouter (${existingArticle.unite}) *`}
                    </label>
                    <input
                      ref={qtyInputRef}
                      type="number"
                      step="any"
                      min="0"
                      required
                      value={quantiteInput}
                      onChange={e => setQuantiteInput(e.target.value)}
                      placeholder={mode === 'inventaire' ? String(existingArticle.stockActuel) : recScanMode === 'carton' ? 'Ex : 5' : 'Ex : 24'}
                      className="w-full px-4 py-3 text-lg font-extrabold text-sand-900 border-2 border-teal-500 rounded-xl outline-none focus:ring-2 focus:ring-teal-200"
                    />
                    {mode === 'inventaire' && ecartInventaire !== null && (
                      <p className="text-xs mt-1.5 font-semibold text-sand-600">
                        Écart d&apos;inventaire :{' '}
                        <span
                          className={
                            ecartInventaire === 0
                              ? 'text-sand-500'
                              : ecartInventaire > 0
                              ? 'text-emerald-700'
                              : 'text-rose-700'
                          }
                        >
                          {ecartInventaire > 0 ? `+${ecartInventaire}` : ecartInventaire} {existingArticle.unite}
                        </span>
                        {' · '}Aucune modification avant validation.
                      </p>
                    )}
                    {mode === 'reception' && recScanMode === 'carton' && existingParCarton > 1 && (parseFloat(quantiteInput) || 0) > 0 && (
                      <p className="text-xs mt-1.5 font-semibold text-emerald-700">
                        = +{Math.round((parseFloat(quantiteInput) || 0) * existingParCarton * 100) / 100} {existingArticle.unite} ajoutés au stock
                        {(parseFloat(prixAchatReception) || 0) > 0 && ` (${formatCurrency(Math.round((parseFloat(prixAchatReception) || 0) / existingParCarton))} / ${existingArticle.unite})`}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {mode === 'reception' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-sand-700 mb-1">
                      {recScanMode === 'carton' && existingParCarton > 1
                        ? 'Prix d’achat du carton (FCFA)'
                        : 'Prix d’achat unitaire (FCFA)'}
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={prixAchatReception}
                      onChange={e => setPrixAchatReception(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-sand-300 rounded-xl outline-none focus:border-emerald-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-sand-700 mb-1">
                      Réf. bon / Fournisseur (optionnel)
                    </label>
                    <input
                      type="text"
                      value={referenceReception}
                      onChange={e => setReferenceReception(e.target.value)}
                      placeholder="Ex : BL-204"
                      className="w-full px-3 py-2 text-sm border border-sand-300 rounded-xl outline-none focus:border-emerald-600"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-sand-700 mb-1">
                  Note / Motif (optionnel)
                </label>
                <input
                  type="text"
                  value={motifInput}
                  onChange={e => setMotifInput(e.target.value)}
                  placeholder={mode === 'inventaire' ? 'Ex : Inventaire fin de mois' : 'Ex : Livraison grossiste'}
                  className="w-full px-3 py-2 text-sm border border-sand-300 rounded-xl outline-none focus:border-teal-600"
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-sand-100">
                <button
                  type="button"
                  onClick={resetToScanner}
                  disabled={busy}
                  className="px-3.5 py-2 text-xs sm:text-sm font-semibold text-sand-600 hover:bg-sand-100 rounded-xl"
                >
                  Annuler / Rescanner
                </button>
                <button
                  type="button"
                  onClick={() => handleValidateExisting(false)}
                  disabled={busy}
                  className="px-4 py-2 text-xs sm:text-sm font-semibold bg-sand-900 hover:bg-sand-800 text-white rounded-xl disabled:opacity-50"
                >
                  Valider et fermer
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold bg-teal-600 hover:bg-teal-700 text-white rounded-xl disabled:opacity-50"
                >
                  <Icon icon="mdi:barcode-scan" className="w-4 h-4" />
                  Valider &amp; suivant
                </button>
              </div>
            </form>
          </div>
        )}

        {/* ÉTAPE 4 : PRODUIT INCONNU OU SUGGÉRÉ PAR OPEN FOOD FACTS */}
        {step === 'create_product' && (
          <div className="space-y-4">
            <div
              className={`p-3.5 rounded-2xl border space-y-1 ${
                externalSuggestion
                  ? 'bg-sky-50/70 border-sky-200'
                  : 'bg-amber-50/70 border-amber-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center gap-1 text-xs font-bold ${
                    externalSuggestion ? 'text-sky-800' : 'text-amber-800'
                  }`}
                >
                  <Icon
                    icon={externalSuggestion ? 'mdi:database-search-outline' : 'mdi:alert-circle-outline'}
                    className="w-4 h-4"
                  />
                  {externalSuggestion
                    ? 'Suggestion Open Food Facts — vérifiez avant d’enregistrer'
                    : 'Produit inconnu dans le catalogue'}
                </span>
                <span className="text-[11px] font-mono bg-white px-2 py-0.5 rounded-lg border border-sand-200 text-sand-700">
                  {scannedBarcode}
                </span>
              </div>
              {lookupWarning && <p className="text-xs text-amber-800">{lookupWarning}</p>}
              {isOfflineResult && (
                <p className="text-xs text-amber-800 font-medium">
                  Hors connexion : l&apos;article sera sauvegardé localement et synchronisé dès le retour du réseau.
                </p>
              )}
            </div>

            <form
              onSubmit={e => {
                e.preventDefault();
                handleCreateAndValidate(true);
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-semibold text-sand-700 mb-1">Nom du produit *</label>
                <input
                  ref={createNomRef}
                  type="text"
                  required
                  value={createForm.nom}
                  onChange={e => setCreateForm(p => ({ ...p, nom: e.target.value }))}
                  placeholder="Ex : Eau minérale Kirène 1,5L"
                  className="w-full px-3 py-2 text-sm border border-sand-300 rounded-xl outline-none focus:border-teal-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-sand-700 mb-1">Marque</label>
                  <input
                    type="text"
                    value={createForm.marque}
                    onChange={e => setCreateForm(p => ({ ...p, marque: e.target.value }))}
                    placeholder="Ex : Kirène, Vitalait..."
                    className="w-full px-3 py-2 text-sm border border-sand-300 rounded-xl outline-none focus:border-teal-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-sand-700 mb-1">Conditionnement</label>
                  <input
                    type="text"
                    value={createForm.conditionnement}
                    onChange={e => setCreateForm(p => ({ ...p, conditionnement: e.target.value }))}
                    placeholder="Ex : 1,5 L, 500 g..."
                    className="w-full px-3 py-2 text-sm border border-sand-300 rounded-xl outline-none focus:border-teal-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-sand-700 mb-1">Catégorie</label>
                  <select
                    value={createForm.categorie}
                    onChange={e => setCreateForm(p => ({ ...p, categorie: e.target.value as CategorieSuperette }))}
                    className="w-full px-3 py-2 text-sm border border-sand-300 rounded-xl bg-white outline-none focus:border-teal-600"
                  >
                    {CATEGORIES_SUPERETTE.map(c => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-sand-700 mb-1">Unité vente</label>
                  <select
                    value={createForm.unite}
                    onChange={e => setCreateForm(p => ({ ...p, unite: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-sand-300 rounded-xl bg-white outline-none focus:border-teal-600"
                  >
                    {UNITES.map(u => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-sand-700 mb-1">Qté / carton</label>
                  <input
                    type="number"
                    min="2"
                    step="1"
                    value={createForm.unitesParCarton}
                    onChange={e => setCreateForm(p => ({ ...p, unitesParCarton: e.target.value }))}
                    placeholder="Ex : 24"
                    className="w-full px-3 py-2 text-sm border border-sand-300 rounded-xl outline-none focus:border-teal-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-teal-800 mb-1">
                    {mode === 'inventaire' ? 'Qté comptée *' : 'Qté reçue *'}
                  </label>
                  <input
                    ref={createQtyRef}
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={createForm.quantite}
                    onChange={e => setCreateForm(p => ({ ...p, quantite: e.target.value }))}
                    placeholder="0"
                    className="w-full px-3 py-2 text-sm font-bold border-2 border-teal-500 rounded-xl outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-sand-700 mb-1">Prix achat</label>
                  <input
                    type="number"
                    min="0"
                    value={createForm.prixAchat}
                    onChange={e => setCreateForm(p => ({ ...p, prixAchat: e.target.value }))}
                    placeholder="FCFA"
                    className="w-full px-3 py-2 text-sm border border-sand-300 rounded-xl outline-none focus:border-teal-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-sand-700 mb-1">Prix vente *</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={createForm.prixVente}
                    onChange={e => setCreateForm(p => ({ ...p, prixVente: e.target.value }))}
                    placeholder="FCFA"
                    className="w-full px-3 py-2 text-sm border border-sand-300 rounded-xl outline-none focus:border-teal-600"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-sand-100">
                <button
                  type="button"
                  onClick={resetToScanner}
                  disabled={busy}
                  className="px-3.5 py-2 text-xs sm:text-sm font-semibold text-sand-600 hover:bg-sand-100 rounded-xl"
                >
                  Annuler / Rescanner
                </button>
                <button
                  type="button"
                  onClick={() => handleCreateAndValidate(false)}
                  disabled={busy}
                  className="px-4 py-2 text-xs sm:text-sm font-semibold bg-sand-900 hover:bg-sand-800 text-white rounded-xl disabled:opacity-50"
                >
                  Créer et fermer
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold bg-teal-600 hover:bg-teal-700 text-white rounded-xl disabled:opacity-50"
                >
                  <Icon icon="mdi:barcode-scan" className="w-4 h-4" />
                  Créer &amp; suivant
                </button>
              </div>
            </form>
          </div>
        )}

        {/* ÉTAPE 5 : ERREUR */}
        {step === 'error' && (
          <div className="py-8 text-center space-y-3">
            <div className="w-12 h-12 mx-auto rounded-full bg-rose-50 text-rose-600 flex items-center justify-center">
              <Icon icon="mdi:alert-circle-outline" className="w-6 h-6" />
            </div>
            <p className="text-sm font-bold text-sand-900">{lookupError || 'Erreur de lecture'}</p>
            <button
              type="button"
              onClick={resetToScanner}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold"
            >
              <Icon icon="mdi:reload" className="w-4 h-4" />
              Recommencer un scan
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
};
