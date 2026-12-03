import React, { useEffect, Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from './firebase/config';
import { Layout } from './components/layout/Layout';
import { Login } from './pages/auth/Login';
import { PageLoader } from './components/ui/PageLoader';
// Pages chargées à la demande (code-splitting) — allège le bundle initial.
const Dashboard = lazy(() => import('./pages/Dashboard').then(m => ({ default: m.Dashboard })));
const PointOfSale = lazy(() => import('./pages/pos/PointOfSale').then(m => ({ default: m.PointOfSale })));
const HistoriqueTickets = lazy(() => import('./pages/pos/HistoriqueTickets').then(m => ({ default: m.HistoriqueTickets })));
const ProgrammeProduction = lazy(() => import('./pages/production/ProgrammeProduction').then(m => ({ default: m.ProgrammeProduction })));
const RotationBoulangers = lazy(() => import('./pages/production/RotationBoulangers').then(m => ({ default: m.RotationBoulangers })));
const VueBoulanger = lazy(() => import('./pages/production/VueBoulanger').then(m => ({ default: m.VueBoulanger })));
const PageLivraison = lazy(() => import('./pages/livraison/PageLivraison').then(m => ({ default: m.PageLivraison })));
const SaisieRetours = lazy(() => import('./pages/livraison/SaisieRetours').then(m => ({ default: m.SaisieRetours })));
const PageBoutique = lazy(() => import('./pages/boutique/PageBoutique').then(m => ({ default: m.PageBoutique })));
const GestionSuperette = lazy(() => import('./pages/superette/GestionSuperette').then(m => ({ default: m.GestionSuperette })));
const RapportJournalier = lazy(() => import('./pages/rapport/RapportJournalier').then(m => ({ default: m.RapportJournalier })));
const GestionProduits = lazy(() => import('./pages/admin/GestionProduits').then(m => ({ default: m.GestionProduits })));
const GestionClients = lazy(() => import('./pages/admin/GestionClients').then(m => ({ default: m.GestionClients })));
const GestionLivreurs = lazy(() => import('./pages/admin/GestionLivreurs').then(m => ({ default: m.GestionLivreurs })));
const GestionUtilisateurs = lazy(() => import('./pages/admin/GestionUtilisateurs').then(m => ({ default: m.GestionUtilisateurs })));
const FicheProduit = lazy(() => import('./pages/admin/FicheProduit').then(m => ({ default: m.FicheProduit })));
const GestionFactures = lazy(() => import('./pages/facturation/GestionFactures').then(m => ({ default: m.GestionFactures })));
const GestionStock = lazy(() => import('./pages/stock/GestionStock').then(m => ({ default: m.GestionStock })));
const GestionDepenses = lazy(() => import('./pages/finance/GestionDepenses').then(m => ({ default: m.GestionDepenses })));
const Comptabilite = lazy(() => import('./pages/finance/Comptabilite').then(m => ({ default: m.Comptabilite })));
const SuiviSaveur = lazy(() => import('./pages/finance/SuiviSaveur').then(m => ({ default: m.SuiviSaveur })));
const SaisieConsommations = lazy(() => import('./pages/stock/SaisieConsommations').then(m => ({ default: m.SaisieConsommations })));
const CarteKiosques = lazy(() => import('./pages/admin/CarteKiosques').then(m => ({ default: m.CarteKiosques })));
import { useAuthStore } from './store';
import { useOrganizationStore } from './store/organizationStore';
import {
  DEFAULT_ORGANIZATION_ID,
  getDefaultHomeRoute,
  type OrganizationModules
} from './types/organization';
import 'leaflet/dist/leaflet.css';


const ProtectedRoute: React.FC<{
  children: React.ReactNode;
  requiredModule?: keyof OrganizationModules;
}> = ({ children, requiredModule }) => {
  const { isAuthenticated, isLoading, user, logout } = useAuthStore();
  const { organization, isLoading: orgLoading } = useOrganizationStore();

  if (isLoading || orgLoading) {
    return <PageLoader />;
  }

  if (!isAuthenticated) {
    return <Login />;
  }

  // Compte entreprise suspendu (sauf super_admin)
  if (organization.statut === 'suspendu' && user?.role !== 'super_admin') {
    return (
      <div className="min-h-screen bg-sand-100 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-2xl border border-sand-200 shadow-card p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-amber-50 text-amber-700 mx-auto flex items-center justify-center font-bold text-xl">
            !
          </div>
          <h1 className="text-lg font-bold text-sand-900">Accès momentanément suspendu</h1>
          <p className="text-sm text-sand-600">
            L&apos;abonnement de <strong>{organization.nom}</strong> est actuellement suspendu.
            Veuillez contacter votre administrateur pour réactiver votre espace.
          </p>
          <button
            type="button"
            onClick={() => logout()}
            className="px-4 py-2 rounded-xl bg-sand-900 hover:bg-sand-800 text-white text-sm font-semibold"
          >
            Se déconnecter
          </button>
        </div>
      </div>
    );
  }

  // Si un module n'est pas activé pour ce client, redirection silencieuse vers son accueil
  if (requiredModule && !organization.modules[requiredModule]) {
    const target = getDefaultHomeRoute(organization.modules);
    if (typeof window !== 'undefined' && window.location.pathname === target) {
      return (
        <div className="min-h-screen bg-sand-100 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-2xl border border-sand-200 shadow-card p-6 text-center space-y-4">
            <h1 className="text-lg font-bold text-sand-900">Aucun module activé</h1>
            <p className="text-sm text-sand-600">
              Aucun module n&apos;est actuellement activé pour <strong>{organization.nom}</strong>.
              Activez au moins un module (ex. Supérette, Caisse) depuis la console Admin.
            </p>
            <button
              type="button"
              onClick={() => logout()}
              className="px-4 py-2 rounded-xl bg-sand-900 hover:bg-sand-800 text-white text-sm font-semibold"
            >
              Se déconnecter
            </button>
          </div>
        </div>
      );
    }
    return <Navigate to={target} replace />;
  }

  return <Layout><Suspense fallback={<PageLoader />}>{children}</Suspense></Layout>;
};

function App() {
  const { setUser, setLoading } = useAuthStore();
  const { organization, loadOrganization, subscribeOrganization, resetOrganization } = useOrganizationStore();

  useEffect(() => {
    let unsubOrg: (() => void) | null = null;

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setLoading(true);
      if (unsubOrg) {
        unsubOrg();
        unsubOrg = null;
      }

      if (user) {
        try {
          // Récupérer le profil utilisateur depuis Firestore
          const userDocRef = doc(db, 'users', user.uid);
          const userDoc = await getDoc(userDocRef);

          if (userDoc.exists()) {
            const userData = userDoc.data();
            const orgId = (typeof userData.organizationId === 'string' && userData.organizationId.trim())
              ? userData.organizationId.trim()
              : DEFAULT_ORGANIZATION_ID;

            await loadOrganization(orgId);
            unsubOrg = subscribeOrganization(orgId);

            setUser({
              id: user.uid,
              email: user.email || '',
              nom: userData.nom || '',
              prenom: userData.prenom || '',
              role: (userData.role as any) || 'admin',
              organizationId: orgId,
              permissions: Array.isArray(userData.permissions) ? userData.permissions : undefined,
              active: userData.active ?? true,
              createdAt: userData.createdAt?.toDate() || new Date(),
              updatedAt: userData.updatedAt?.toDate() || new Date()
            });
          } else {
            // Cas spécial: Premier admin ou utilisateur sans profil
            console.warn('Profil utilisateur introuvable dans Firestore');
            setUser({
              id: user.uid,
              email: user.email || '',
              nom: '',
              prenom: '',
              role: 'admin',
              organizationId: DEFAULT_ORGANIZATION_ID,
              active: true,
              createdAt: new Date(),
              updatedAt: new Date()
            });
            await loadOrganization(DEFAULT_ORGANIZATION_ID);
            unsubOrg = subscribeOrganization(DEFAULT_ORGANIZATION_ID);
          }
        } catch (error) {
          console.error('Erreur lors de la récupération du profil:', error);
          setUser(null);
        }
      } else {
        setUser(null);
        resetOrganization();
      }
      setLoading(false);
    });

    return () => {
      unsubscribe();
      if (unsubOrg) unsubOrg();
    };
  }, [setUser, setLoading, loadOrganization, subscribeOrganization, resetOrganization]);

  return (
    <Router>
      <Routes>
        <Route path="/login" element={<Login />} />

        <Route path="/dashboard" element={
          <ProtectedRoute requiredModule="boulangerie">
            <Dashboard />
          </ProtectedRoute>
        } />

        <Route path="/caisse" element={
          <ProtectedRoute requiredModule="caisse">
            <PointOfSale />
          </ProtectedRoute>
        } />

        <Route path="/caisse/historique" element={
          <ProtectedRoute requiredModule="caisse">
            <HistoriqueTickets />
          </ProtectedRoute>
        } />

        <Route path="/production" element={
          <ProtectedRoute requiredModule="boulangerie">
            <ProgrammeProduction />
          </ProtectedRoute>
        } />

        <Route path="/rotation-boulangers" element={
          <ProtectedRoute requiredModule="boulangerie">
            <RotationBoulangers />
          </ProtectedRoute>
        } />

        <Route path="/boulanger" element={
          <ProtectedRoute requiredModule="boulangerie">
            <VueBoulanger />
          </ProtectedRoute>
        } />

        <Route path="/livraison" element={
          <ProtectedRoute requiredModule="boulangerie">
            <PageLivraison />
          </ProtectedRoute>
        } />

        <Route path="/retours" element={
          <ProtectedRoute requiredModule="boulangerie">
            <SaisieRetours />
          </ProtectedRoute>
        } />

        <Route path="/boutique" element={
          <ProtectedRoute requiredModule="boulangerie">
            <PageBoutique />
          </ProtectedRoute>
        } />

        <Route path="/superette" element={
          <ProtectedRoute requiredModule="superette">
            <GestionSuperette />
          </ProtectedRoute>
        } />

        <Route path="/rapport" element={
          <ProtectedRoute requiredModule="boulangerie">
            <RapportJournalier />
          </ProtectedRoute>
        } />

        <Route path="/admin/produits" element={
          <ProtectedRoute requiredModule="boulangerie">
            <GestionProduits />
          </ProtectedRoute>
        } />

        <Route path="/admin/clients" element={
          <ProtectedRoute requiredModule="boulangerie">
            <GestionClients />
          </ProtectedRoute>
        } />

        <Route path="/admin/carte" element={
          <ProtectedRoute requiredModule="boulangerie">
            <CarteKiosques />
          </ProtectedRoute>
        } />


        <Route path="/admin/livreurs" element={
          <ProtectedRoute requiredModule="boulangerie">
            <GestionLivreurs />
          </ProtectedRoute>
        } />

        <Route path="/admin/users" element={
          <ProtectedRoute>
            <GestionUtilisateurs />
          </ProtectedRoute>
        } />

        <Route path="/admin/fiche-produit" element={
          <ProtectedRoute requiredModule="boulangerie">
            <FicheProduit />
          </ProtectedRoute>
        } />

        <Route path="/facturation" element={
          <ProtectedRoute requiredModule="boulangerie">
            <GestionFactures />
          </ProtectedRoute>
        } />


        <Route path="/stocks" element={
          <ProtectedRoute requiredModule="boulangerie">
            <GestionStock />
          </ProtectedRoute>
        } />

        <Route path="/stocks/declaration" element={
          <ProtectedRoute requiredModule="boulangerie">
            <SaisieConsommations />
          </ProtectedRoute>
        } />

        <Route path="/depenses" element={
          <ProtectedRoute requiredModule="depenses">
            <GestionDepenses />
          </ProtectedRoute>
        } />

        <Route path="/comptabilite" element={
          <ProtectedRoute requiredModule="comptabilite">
            <Comptabilite />
          </ProtectedRoute>
        } />

        <Route path="/suivi-saveur" element={
          <ProtectedRoute requiredModule="boulangerie">
            <SuiviSaveur />
          </ProtectedRoute>
        } />


        <Route path="/" element={<Navigate to={getDefaultHomeRoute(organization.modules)} replace />} />
        <Route path="*" element={<Navigate to={getDefaultHomeRoute(organization.modules)} replace />} />
      </Routes>
    </Router>
  );
}

export default App;
