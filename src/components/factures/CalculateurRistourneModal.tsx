import React, { useState } from 'react';
import { Icon } from '@iconify/react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Select } from '../ui/Select';
import { TableLoader } from '../ui/Loader';
import { useFacturationStore } from '../../store/facturationStore';
import { useReferentielStore } from '../../store/referentielStore';
import { formatCurrency } from '../../utils/currency';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import toast from 'react-hot-toast';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  loadedMonth?: Date;
}

export const CalculateurRistourneModal: React.FC<Props> = ({ isOpen, onClose, loadedMonth }) => {
  const { chargerFactures, factures } = useFacturationStore();
  const { chargerClients, chargerProduits } = useReferentielStore();
  
  const [mois, setMois] = useState((loadedMonth || new Date()).getMonth()); // 0-11
  const [annee, setAnnee] = useState((loadedMonth || new Date()).getFullYear());
  const [lastFetchedPeriod, setLastFetchedPeriod] = useState<string | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [resultats, setResultats] = useState<any[]>([]);
  const [expandedClients, setExpandedClients] = useState<Record<number, boolean>>({});

  // Génération dynamique des années disponibles à partir des factures
  const anneesDisponibles = React.useMemo(() => {
    const years = factures.map(f => {
      const d = new Date(f.dateLivraison);
      return d.getFullYear();
    });
    // Toujours inclure au moins l'année précédente, en cours et suivante
    const currentYear = new Date().getFullYear();
    years.push(currentYear - 1, currentYear, currentYear + 1);
    const uniqueYears = Array.from(new Set(years)).filter(y => !isNaN(y));
    return uniqueYears.sort((a, b) => b - a);
  }, [factures]);

  const toggleExpand = (idx: number) => {
    setExpandedClients(prev => ({
      ...prev,
      [idx]: !prev[idx]
    }));
  };

  const handleCalculer = async () => {
    setCalculating(true);
    setExpandedClients({});
    try {
        const periodKey = `${annee}-${mois}`;
        const sameAsLoadedMonth =
            loadedMonth &&
            loadedMonth.getFullYear() === annee &&
            loadedMonth.getMonth() === mois &&
            useFacturationStore.getState().factures.length > 0;

        const needFetchFactures = !sameAsLoadedMonth && lastFetchedPeriod !== periodKey;
        const needClients = useReferentielStore.getState().clients.length === 0;
        const needProduits = useReferentielStore.getState().produits.length === 0;

        // Ne lire Firestore que si les données ne sont pas déjà en mémoire (économie maximale du quota)
        const promises: Promise<any>[] = [];
        if (needFetchFactures) {
            const dateDebut = new Date(annee, mois, 1, 0, 0, 0, 0);
            const dateFin = new Date(annee, mois + 1, 0, 23, 59, 59, 999);
            promises.push(chargerFactures(dateDebut, dateFin).then(() => setLastFetchedPeriod(periodKey)));
        }
        if (needClients) promises.push(chargerClients());
        if (needProduits) promises.push(chargerProduits());

        if (promises.length > 0) {
            await Promise.all(promises);
        }

        const allClients = useReferentielStore.getState().clients;
        const allProduits = useReferentielStore.getState().produits;
        const allFactures = useFacturationStore.getState().factures;

        // 1. Filtrer les clients éligibles (Boutique + Option ristourne cochée)
        const clientsEligibles = allClients.filter(
            c => c.typeClient === 'boutique' && c.eligibleRistourne
        );

        if (clientsEligibles.length === 0) {
            setResultats([]);
            toast('Aucun client éligible à la ristourne trouvé.', { icon: 'ℹ️' });
            return;
        }

        const getStatutScore = (statut: string) => {
            switch (statut) {
                case 'payee': return 5;
                case 'partiellement_payee': return 4;
                case 'envoyee': return 3;
                case 'validee': return 2;
                case 'en_attente_retours': return 1;
                default: return 0;
            }
        };

        const statsClients: any[] = [];

        // 2. Pour chaque client, trouver et dédoublonner ses factures du mois (1 meilleure facture par jour)
        for (const client of clientsEligibles) {
            const rawFacturesClient = allFactures.filter(f => {
                const d = new Date(f.dateLivraison);
                return f.clientId === client.id &&
                       !isNaN(d.getTime()) &&
                       d.getMonth() === mois &&
                       d.getFullYear() === annee &&
                       f.statut !== 'annulee' &&
                       f.statut !== 'brouillon';
            });

            if (rawFacturesClient.length === 0) continue;

            // Dédoublonnage par jour
            const uniqueByDay = new Map<string, typeof rawFacturesClient[0]>();
            rawFacturesClient.forEach(f => {
                const dayKey = new Date(f.dateLivraison).toISOString().split('T')[0];
                const existing = uniqueByDay.get(dayKey);
                if (!existing) {
                    uniqueByDay.set(dayKey, f);
                } else {
                    const sNew = getStatutScore(f.statut);
                    const sOld = getStatutScore(existing.statut);
                    if (sNew > sOld || (sNew === sOld && new Date(f.updatedAt).getTime() > new Date(existing.updatedAt).getTime())) {
                        uniqueByDay.set(dayKey, f);
                    }
                }
            });

            const facturesClient = Array.from(uniqueByDay.values());

            let totalRistourne = 0;
            let totalVolume = 0; // Quantité produits totale
            let totalPaye = 0;   // Montant TTC facturé (base boutique)
            const details: any[] = [];

            // 3. Calculer la ristourne par facture (en résolvant les prix depuis le catalogue si absent sur la ligne)
            facturesClient.forEach(facture => {
                let invoiceRistourne = 0;
                let invoiceVolume = 0;
                const productsList: string[] = [];

                (facture.lignes || []).forEach(ligne => {
                   const qte = ligne.quantiteFacturee ?? Math.max(0, (ligne.quantiteLivree || 0) - (ligne.quantiteRetournee || 0));
                   if (qte <= 0) return;

                   const prodCatalogue = allProduits.find(p => p.id === ligne.produitId);
                   const produit = ligne.produit || prodCatalogue;
                   const prixBoutique = prodCatalogue?.prixBoutique || produit?.prixBoutique || ligne.prixUnitaire || 0;
                   const prixClient = prodCatalogue?.prixClient || produit?.prixClient || 0;
                   const nomProduit = prodCatalogue?.nom || produit?.nom || ligne.produitId;

                   if (prixClient > 0 && prixBoutique > prixClient) {
                       const difference = prixBoutique - prixClient;
                       const lineRistourne = difference * qte;
                       invoiceRistourne += lineRistourne;
                       productsList.push(`${nomProduit} (${qte} × +${difference} F = ${formatCurrency(lineRistourne)})`);
                   }

                   invoiceVolume += qte;
                   totalVolume += qte;
                   totalPaye += (ligne.montantLigne || (qte * (ligne.prixUnitaire || prixBoutique)));
                });

                if (invoiceRistourne > 0) {
                    totalRistourne += invoiceRistourne;
                    details.push({
                        dateLivraison: facture.dateLivraison,
                        numeroFacture: facture.numeroFacture,
                        produitsList: productsList,
                        quantite: invoiceVolume,
                        totalRistourne: invoiceRistourne
                    });
                }
            });

            if (totalRistourne > 0) {
                details.sort((a, b) => new Date(a.dateLivraison).getTime() - new Date(b.dateLivraison).getTime());
                statsClients.push({
                    client: [client.prenom, client.nom].filter(Boolean).join(' ').trim() || client.nom,
                    nombreFactures: facturesClient.length,
                    volumeProduits: totalVolume,
                    totalPaye,
                    totalRistourne,
                    details
                });
            }
        }

        statsClients.sort((a, b) => b.totalRistourne - a.totalRistourne);
        setResultats(statsClients);
        if (statsClients.length === 0) {
            toast('Aucune ristourne générée pour cette période.', { icon: 'ℹ️' });
        } else {
            toast.success(`${statsClients.length} client(s) avec ristourne calculée !`);
        }

    } catch (error) {
        console.error(error);
        toast.error("Erreur lors du calcul");
    } finally {
        setCalculating(false);
    }
  };

  const formatPdfCurrency = (amount: number) =>
    Math.round(amount).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' FCFA';

  const exportPDF = () => {
     const doc = new jsPDF();
     
     // En-tête
     doc.setFontSize(18);
     doc.text("Rapport des Ristournes Mensuelles", 14, 22);
     
     doc.setFontSize(11);
     const dateStr = new Date(annee, mois).toLocaleString('fr-FR', { month: 'long', year: 'numeric' });
     doc.text(`Période : ${dateStr}`, 14, 32);
     doc.text(`Généré le : ${new Date().toLocaleDateString('fr-FR')}`, 14, 38);

     // Tableau récapitulatif
     const tableColumn = ["Client", "Nbr Factures", "Qté Produits", "Total Ristourne"];
     const tableRows = resultats.map(row => [
         row.client,
         row.nombreFactures,
         row.volumeProduits,
         formatPdfCurrency(row.totalRistourne)
     ]);

     autoTable(doc, {
         head: [tableColumn],
         body: tableRows,
         startY: 45,
         theme: 'grid',
         styles: { fontSize: 10 },
         headStyles: { fillColor: [66, 66, 66] }
     });
     
     // Total général
     const totalGeneral = resultats.reduce((sum, r) => sum + r.totalRistourne, 0);
     let currentY = (doc as any).lastAutoTable.finalY || 50;
     
     doc.setFontSize(12);
     doc.setFont('helvetica', 'bold');
     doc.text(`Total à reverser : ${formatPdfCurrency(totalGeneral)}`, 14, currentY + 12);
     currentY += 25;

     // Section détails
     doc.setFontSize(14);
     doc.text("Détails des Calculs par Client", 14, currentY);
     currentY += 8;

     resultats.forEach((row) => {
         // Vérifier s'il y a assez d'espace sur la page actuelle, sinon ajouter une page
         if (currentY > 250) {
             doc.addPage();
             currentY = 20;
         }

         doc.setFontSize(11);
         doc.setFont('helvetica', 'bold');
         doc.text(`Client : ${row.client} (Total Ristourne : ${formatPdfCurrency(row.totalRistourne)})`, 14, currentY);
         currentY += 4;

         if (row.details && row.details.length > 0) {
             const detailColumns = ["Facture", "Date", "Détail Produits", "Quantité", "Ristourne"];
             const detailRows = row.details.map((d: any) => [
                 d.numeroFacture,
                 new Date(d.dateLivraison).toLocaleDateString('fr-FR'),
                 d.produitsList.map((s: string) => s.replace(/\u202f|\u00a0/g, ' ')).join('\n'),
                 d.quantite.toString(),
                 formatPdfCurrency(d.totalRistourne)
             ]);

             autoTable(doc, {
                 head: [detailColumns],
                 body: detailRows,
                 startY: currentY,
                 theme: 'striped',
                 styles: { fontSize: 8 },
                 headStyles: { fillColor: [100, 100, 100] },
                 columnStyles: {
                     0: { cellWidth: 35 },
                     1: { cellWidth: 25 },
                     2: { cellWidth: 'auto' },
                     3: { halign: 'right', cellWidth: 25 },
                     4: { halign: 'right', cellWidth: 35 }
                 }
             });

             currentY = (doc as any).lastAutoTable.finalY + 12;
         } else {
             doc.setFontSize(9);
             doc.setFont('helvetica', 'normal');
             doc.text("Aucun détail disponible.", 14, currentY);
             currentY += 10;
         }
     });

     doc.save(`ristournes_${annee}_${mois+1}.pdf`);
     toast.success("PDF téléchargé !");
  };

  const exportPDFClient = (row: any) => {
     const doc = new jsPDF();
     
     // En-tête
     doc.setFontSize(18);
     doc.setTextColor(66, 66, 66);
     doc.setFont('helvetica', 'bold');
     doc.text(`Fiche Ristourne - ${row.client}`, 14, 22);
     
     doc.setFontSize(11);
     doc.setFont('helvetica', 'normal');
     const dateStr = new Date(annee, mois).toLocaleString('fr-FR', { month: 'long', year: 'numeric' });
     doc.text(`Période : ${dateStr}`, 14, 32);
     doc.text(`Généré le : ${new Date().toLocaleDateString('fr-FR')}`, 14, 38);

     // Résumé
     doc.setFontSize(12);
     doc.setFont('helvetica', 'bold');
     doc.text(`Synthèse :`, 14, 48);

     const summaryColumns = ["Nombre de Factures", "Quantité Produits", "Total Ristourne"];
     const summaryRows = [[
         row.nombreFactures.toString(),
         row.volumeProduits.toString(),
         formatPdfCurrency(row.totalRistourne)
     ]];

     autoTable(doc, {
         head: [summaryColumns],
         body: summaryRows,
         startY: 52,
         theme: 'grid',
         styles: { fontSize: 10 },
         headStyles: { fillColor: [66, 66, 66] }
     });

     let currentY = (doc as any).lastAutoTable.finalY + 12;

     // Tableau de détail
     doc.setFontSize(12);
     doc.setFont('helvetica', 'bold');
     doc.text(`Détails des calculs :`, 14, currentY);
     currentY += 6;

     if (row.details && row.details.length > 0) {
         const detailColumns = ["Facture", "Date", "Détail Produits", "Quantité", "Ristourne"];
         const detailRows = row.details.map((d: any) => [
             d.numeroFacture,
             new Date(d.dateLivraison).toLocaleDateString('fr-FR'),
             d.produitsList.map((s: string) => s.replace(/\u202f|\u00a0/g, ' ')).join('\n'),
             d.quantite.toString(),
             formatPdfCurrency(d.totalRistourne)
         ]);

         autoTable(doc, {
             head: [detailColumns],
             body: detailRows,
             startY: currentY,
             theme: 'striped',
             styles: { fontSize: 8 },
             headStyles: { fillColor: [100, 100, 100] },
             columnStyles: {
                 0: { cellWidth: 35 },
                 1: { cellWidth: 25 },
                 2: { cellWidth: 'auto' },
                 3: { halign: 'right', cellWidth: 25 },
                 4: { halign: 'right', cellWidth: 35 }
             }
         });
     }

     doc.save(`ristourne_${row.client.replace(/\s+/g, '_')}_${annee}_${mois+1}.pdf`);
     toast.success(`PDF de ${row.client} téléchargé !`);
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Calculateur de Ristournes (Cashback)" size="xl">
      <div className="space-y-6">
        
        {/* Filtres */}
        <div className="flex gap-4 items-end bg-sand-50 p-4 rounded-lg">
            <div className="flex-1">
                <Select
                    label="Mois"
                    value={mois.toString()}
                    onChange={(e) => setMois(parseInt(e.target.value))}
                    options={Array.from({length: 12}, (_, i) => ({
                        value: i.toString(),
                        label: new Date(2000, i, 1).toLocaleString('fr-FR', { month: 'long' })
                    }))}
                />
            </div>
            <div className="flex-1">
                <Select
                    label="Année"
                    value={annee.toString()}
                    onChange={(e) => setAnnee(parseInt(e.target.value))}
                    options={anneesDisponibles.map(y => ({
                        value: y.toString(),
                        label: y.toString()
                    }))}
                />
            </div>
            <Button onClick={handleCalculer} isLoading={calculating}>
                Calculer
            </Button>
        </div>

        {/* Résultats */}
        <div className="min-h-[200px]">
            {calculating ? (
                <TableLoader message="Analyse des factures en cours..." />
            ) : resultats.length > 0 ? (
                <div className="space-y-4">
                    <div className="overflow-x-auto border rounded-lg">
                        <table className="min-w-full divide-y divide-sand-200">
                            <thead className="bg-sand-50">
                                <tr>
                                    <th className="px-4 py-3 text-left text-xs font-medium text-sand-500 uppercase">Client</th>
                                    <th className="px-4 py-3 text-right text-xs font-medium text-sand-500 uppercase">Vol. Produits</th>
                                    <th className="px-4 py-3 text-right text-xs font-medium text-sand-500 uppercase">Ristourne</th>
                                    <th className="px-4 py-3 text-center text-xs font-medium text-sand-500 uppercase w-20">Action</th>
                                </tr>
                            </thead>
                            <tbody className="bg-white divide-y divide-sand-200">
                                {resultats.map((row, idx) => (
                                    <React.Fragment key={idx}>
                                        <tr 
                                            className="hover:bg-sand-50 cursor-pointer transition-colors"
                                            onClick={() => toggleExpand(idx)}
                                        >
                                            <td className="px-4 py-3 text-sm font-medium text-sand-900 flex items-center gap-2 select-none">
                                                <Icon 
                                                    icon={expandedClients[idx] ? "mdi:chevron-down" : "mdi:chevron-right"} 
                                                    className="text-sand-500 text-lg transition-transform" 
                                                />
                                                {row.client}
                                            </td>
                                            <td className="px-4 py-3 text-sm text-right text-sand-500">{row.volumeProduits}</td>
                                            <td className="px-4 py-3 text-sm text-right font-semibold text-success-600">
                                                {formatCurrency(row.totalRistourne)}
                                            </td>
                                            <td className="px-4 py-3 text-center">
                                                <button
                                                    className="p-1 hover:bg-sand-200 rounded text-danger-500 hover:text-danger-700 transition-colors"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        exportPDFClient(row);
                                                    }}
                                                    title="Télécharger le PDF client"
                                                >
                                                    <Icon icon="mdi:file-pdf-box" className="text-xl" />
                                                </button>
                                            </td>
                                        </tr>
                                        {expandedClients[idx] && row.details && row.details.length > 0 && (
                                            <tr>
                                                <td colSpan={4} className="px-4 py-3 bg-sand-50">
                                                    <div className="flex justify-between items-center mb-2">
                                                        <div className="text-xs font-semibold text-sand-600">
                                                            Détails des calculs de ristourne :
                                                        </div>
                                                        <Button 
                                                            variant="secondary" 
                                                            size="sm"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                exportPDFClient(row);
                                                            }}
                                                        >
                                                            <Icon icon="mdi:file-pdf-box" className="mr-1 text-base" />
                                                            Télécharger PDF Client
                                                        </Button>
                                                    </div>
                                                    <div className="overflow-x-auto border border-sand-200 rounded-lg bg-white shadow-sm">
                                                        <table className="min-w-full divide-y divide-sand-100 text-xs">
                                                            <thead className="bg-sand-50 text-sand-500">
                                                                <tr>
                                                                    <th className="px-3 py-2 text-left font-medium">Facture</th>
                                                                    <th className="px-3 py-2 text-left font-medium">Date</th>
                                                                    <th className="px-3 py-2 text-left font-medium">Détail Produits</th>
                                                                    <th className="px-3 py-2 text-right font-medium">Quantité</th>
                                                                    <th className="px-3 py-2 text-right font-medium">Ristourne</th>
                                                                </tr>
                                                            </thead>
                                                            <tbody className="divide-y divide-sand-100 text-sand-700">
                                                                {row.details.map((detail: any, dIdx: number) => (
                                                                    <tr key={dIdx} className="hover:bg-sand-50">
                                                                        <td className="px-3 py-2 font-mono font-medium text-sand-900">{detail.numeroFacture}</td>
                                                                        <td className="px-3 py-2 text-sand-500">
                                                                            {new Date(detail.dateLivraison).toLocaleDateString('fr-FR')}
                                                                        </td>
                                                                        <td className="px-3 py-2 font-medium text-sand-600">
                                                                            <div className="flex flex-col gap-1 py-1">
                                                                                {detail.produitsList.map((prod: string, pIdx: number) => (
                                                                                    <div 
                                                                                        key={pIdx} 
                                                                                        className="bg-white border border-sand-200 px-2 py-1 rounded text-[11px] text-sand-700 shadow-sm font-mono whitespace-nowrap inline-block"
                                                                                    >
                                                                                        {prod}
                                                                                    </div>
                                                                                ))}
                                                                            </div>
                                                                        </td>
                                                                        <td className="px-3 py-2 text-right">{detail.quantite}</td>
                                                                        <td className="px-3 py-2 text-right font-semibold text-success-600 bg-success-50/20">
                                                                            {formatCurrency(detail.totalRistourne)}
                                                                        </td>
                                                                    </tr>
                                                                ))}
                                                            </tbody>
                                                        </table>
                                                    </div>
                                                </td>
                                            </tr>
                                        )}
                                    </React.Fragment>
                                ))}
                            </tbody>
                            <tfoot className="bg-sand-50">
                                <tr>
                                    <td colSpan={2} className="px-4 py-3 text-sm font-semibold text-sand-900 text-right">TOTAL</td>
                                    <td className="px-4 py-3 text-sm font-semibold text-success-700 text-right">
                                        {formatCurrency(resultats.reduce((acc, curr) => acc + curr.totalRistourne, 0))}
                                    </td>
                                    <td></td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>

                    <div className="flex justify-end">
                        <Button variant="secondary" onClick={exportPDF}>
                            <Icon icon="mdi:file-pdf-box" className="mr-2 text-lg" />
                            Télécharger le rapport PDF
                        </Button>
                    </div>
                </div>
            ) : (
                <div className="text-center py-10 text-sand-500">
                    Cliquez sur Calculer pour voir les ristournes à reverser.
                </div>
            )}
        </div>

      </div>
    </Modal>
  );
};
