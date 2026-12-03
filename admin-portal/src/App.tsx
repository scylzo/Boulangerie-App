import React, { useEffect, useMemo, useState } from 'react';
import { initializeApp, getApps } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User as FirebaseUser
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  Timestamp,
} from 'firebase/firestore';
import {
  Building2,
  CheckCircle2,
  LogOut,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Users,
  X,
  Pencil,
  AlertTriangle,
  UserPlus,
  Eye,
  EyeOff,
  ImagePlus,
  Trash2,
} from 'lucide-react';
import { auth, db, firebaseConfig } from './firebase';
import {
  MODULE_LABELS,
  PLAN_DEFAULT_MODULES,
  type Organization,
  type OrganizationModules,
  type OrganizationPlan,
  type OrganizationStatus,
  type PlatformUser,
} from './types';

const toDate = (v: any): Date => {
  if (!v) return new Date();
  if (v instanceof Date) return v;
  if (typeof v.toDate === 'function') return v.toDate();
  if (typeof v.seconds === 'number') return new Date(v.seconds * 1000);
  return new Date(v);
};

const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

/**
 * Redimensionne et compresse une image locale (max 240x240) en Data URL légère
 * pour la stocker directement dans organizations/{orgId}.logoUrl (0 coût Storage).
 */
const compressLogoFile = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Impossible de lire le fichier image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format d’image non supporté.'));
      img.onload = () => {
        const maxDim = 240;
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
        // Conserver la transparence en WebP (fallback PNG si WebP non supporté)
        let dataUrl = canvas.toDataURL('image/webp', 0.85);
        if (!dataUrl.startsWith('data:image/webp')) {
          dataUrl = canvas.toDataURL('image/png');
        }
        if (dataUrl.length > 140000) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.8);
        }
        if (dataUrl.length > 145000) {
          reject(new Error('Logo trop lourd même après compression. Utilisez une image plus petite.'));
          return;
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });

export const App: React.FC = () => {
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Login form
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);

  // Data
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [users, setUsers] = useState<PlatformUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [activeTab, setActiveTab] = useState<'clients' | 'users'>('clients');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'tous' | OrganizationStatus>('tous');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Create / Edit Org modal
  const [showOrgModal, setShowOrgModal] = useState(false);
  const [editingOrg, setEditingOrg] = useState<Organization | null>(null);
  const [orgForm, setOrgForm] = useState({
    nom: '',
    slug: '',
    logoUrl: '',
    telephone: '',
    adresse: '',
    emailContact: '',
    plan: 'superette' as OrganizationPlan,
    statut: 'actif' as OrganizationStatus,
    modules: { ...PLAN_DEFAULT_MODULES.superette } as OrganizationModules,
    dateFinEssai: '',
    notes: '',
  });
  const [savingOrg, setSavingOrg] = useState(false);

  // Create User modal (Firebase Auth + Firestore users/{uid})
  const [showUserModal, setShowUserModal] = useState(false);
  const [showUserPassword, setShowUserPassword] = useState(false);
  const [savingUser, setSavingUser] = useState(false);
  const [userForm, setUserForm] = useState({
    email: '',
    password: '',
    nom: '',
    prenom: '',
    role: 'admin' as 'admin' | 'gestionnaire' | 'vendeuse' | 'boulanger' | 'livreur',
    organizationId: '',
  });

  const notify = (type: 'ok' | 'err', text: string) => {
    setFeedback({ type, text });
    setTimeout(() => setFeedback(null), 4000);
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      if (!u) {
        setFbUser(null);
        setIsSuperAdmin(false);
        setAuthChecked(true);
        return;
      }

      try {
        const snap = await getDoc(doc(db, 'users', u.uid));
        const role = snap.exists() ? snap.data().role : null;
        if (role === 'super_admin') {
          setFbUser(u);
          setIsSuperAdmin(true);
          setAuthError(null);
        } else {
          await signOut(auth);
          setFbUser(null);
          setIsSuperAdmin(false);
          setAuthError('Accès réservé au propriétaire SaaS (rôle super_admin requis).');
        }
      } catch (err) {
        console.error(err);
        setAuthError('Impossible de vérifier vos droits administrateur.');
      } finally {
        setAuthChecked(true);
      }
    });
    return () => unsub();
  }, []);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [orgSnap, usersSnap] = await Promise.all([
        getDocs(collection(db, 'organizations')),
        getDocs(collection(db, 'users')),
      ]);

      const loadedOrgs: Organization[] = orgSnap.docs
        .map((d) => {
          const data = d.data();
          const plan: OrganizationPlan =
            data.plan === 'boulangerie' || data.plan === 'superette' || data.plan === 'complet'
              ? data.plan
              : 'complet';
          const fallback = PLAN_DEFAULT_MODULES[plan];
          const m = data.modules || {};
          return {
            id: d.id,
            nom: data.nom || d.id,
            slug: data.slug || d.id,
            logoUrl: typeof data.logoUrl === 'string' && data.logoUrl.trim() ? data.logoUrl.trim() : undefined,
            telephone: data.telephone,
            adresse: data.adresse,
            emailContact: data.emailContact,
            statut: (data.statut || 'actif') as OrganizationStatus,
            plan,
            modules: {
              boulangerie: m.boulangerie ?? fallback.boulangerie,
              superette: m.superette ?? fallback.superette,
              caisse: m.caisse ?? fallback.caisse,
              depenses: m.depenses ?? fallback.depenses,
              comptabilite: m.comptabilite ?? fallback.comptabilite,
            },
            dateFinEssai: data.dateFinEssai ? toDate(data.dateFinEssai) : null,
            notes: data.notes,
            createdAt: toDate(data.createdAt),
            updatedAt: toDate(data.updatedAt),
          };
        })
        .sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));

      const loadedUsers: PlatformUser[] = usersSnap.docs
        .map((d) => {
          const data = d.data();
          const role = data.role || 'vendeuse';
          return {
            id: d.id,
            email: data.email || '',
            nom: data.nom || '',
            prenom: data.prenom || '',
            role,
            organizationId: role === 'super_admin' ? '' : (data.organizationId || 'chez-mina'),
            active: data.active !== false,
          };
        })
        .sort((a, b) => a.email.localeCompare(b.email));

      setOrgs(loadedOrgs);
      setUsers(loadedUsers);
      setHasLoaded(true);
    } catch (err) {
      console.error(err);
      notify('err', 'Erreur lors du chargement des clients Firestore.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isSuperAdmin) {
      loadAll();
    }
  }, [isSuperAdmin]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setLoginBusy(true);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch {
      setAuthError('Identifiants invalides.');
    } finally {
      setLoginBusy(false);
    }
  };

  const openNewOrg = () => {
    setEditingOrg(null);
    setOrgForm({
      nom: '',
      slug: '',
      logoUrl: '',
      telephone: '',
      adresse: '',
      emailContact: '',
      plan: 'superette',
      statut: 'actif',
      modules: { ...PLAN_DEFAULT_MODULES.superette },
      dateFinEssai: '',
      notes: '',
    });
    setShowOrgModal(true);
  };

  const openEditOrg = (org: Organization) => {
    setEditingOrg(org);
    setOrgForm({
      nom: org.nom,
      slug: org.slug,
      logoUrl: org.logoUrl || '',
      telephone: org.telephone || '',
      adresse: org.adresse || '',
      emailContact: org.emailContact || '',
      plan: org.plan,
      statut: org.statut,
      modules: { ...org.modules },
      dateFinEssai: org.dateFinEssai ? org.dateFinEssai.toISOString().split('T')[0] : '',
      notes: org.notes || '',
    });
    setShowOrgModal(true);
  };

  const handleSaveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgForm.nom.trim()) return;
    const id = editingOrg ? editingOrg.id : slugify(orgForm.slug || orgForm.nom);
    if (!id) {
      notify('err', 'Identifiant (slug) invalide.');
      return;
    }

    setSavingOrg(true);
    try {
      const now = Timestamp.fromDate(new Date());
      const payload: Record<string, any> = {
        nom: orgForm.nom.trim(),
        slug: id,
        logoUrl: orgForm.logoUrl.trim(),
        telephone: orgForm.telephone.trim(),
        adresse: orgForm.adresse.trim(),
        emailContact: orgForm.emailContact.trim(),
        plan: orgForm.plan,
        statut: orgForm.statut,
        modules: orgForm.modules,
        notes: orgForm.notes.trim(),
        dateFinEssai: orgForm.dateFinEssai ? Timestamp.fromDate(new Date(orgForm.dateFinEssai)) : null,
        updatedAt: now,
      };
      if (!editingOrg) {
        payload.createdAt = now;
      }

      await setDoc(doc(db, 'organizations', id), payload, { merge: true });
      notify('ok', editingOrg ? `Client « ${orgForm.nom} » mis à jour.` : `Client « ${orgForm.nom} » créé.`);
      setShowOrgModal(false);
      await loadAll();
    } catch (err) {
      console.error(err);
      notify('err', 'Erreur lors de la sauvegarde (vérifiez les règles Firestore).');
    } finally {
      setSavingOrg(false);
    }
  };

  const initChezMina = async () => {
    setSavingOrg(true);
    try {
      const now = Timestamp.fromDate(new Date());
      await setDoc(
        doc(db, 'organizations', 'chez-mina'),
        {
          nom: 'Boulangerie Chez Mina',
          slug: 'chez-mina',
          statut: 'actif',
          plan: 'complet',
          modules: { ...PLAN_DEFAULT_MODULES.complet },
          createdAt: now,
          updatedAt: now,
        },
        { merge: true }
      );
      notify('ok', 'Client par défaut « Chez Mina » initialisé.');
      await loadAll();
    } catch (err) {
      console.error(err);
      notify('err', 'Impossible d’initialiser Chez Mina.');
    } finally {
      setSavingOrg(false);
    }
  };

  const toggleModule = async (org: Organization, key: keyof OrganizationModules) => {
    const updatedModules: OrganizationModules = {
      ...org.modules,
      [key]: !org.modules[key],
    };
    const nextPlan: OrganizationPlan =
      updatedModules.boulangerie && updatedModules.superette
        ? 'complet'
        : updatedModules.superette
          ? 'superette'
          : 'boulangerie';

    try {
      await updateDoc(doc(db, 'organizations', org.id), {
        modules: updatedModules,
        plan: nextPlan,
        updatedAt: Timestamp.fromDate(new Date()),
      });
      setOrgs((prev) =>
        prev.map((o) => (o.id === org.id ? { ...o, modules: updatedModules, plan: nextPlan } : o))
      );
      notify('ok', `Module « ${key} » ${updatedModules[key] ? 'activé' : 'désactivé'} pour ${org.nom}.`);
    } catch (err) {
      console.error(err);
      notify('err', 'Erreur lors de la mise à jour du module.');
    }
  };

  const toggleStatus = async (org: Organization) => {
    const nextStatus: OrganizationStatus = org.statut === 'suspendu' ? 'actif' : 'suspendu';
    try {
      await updateDoc(doc(db, 'organizations', org.id), {
        statut: nextStatus,
        updatedAt: Timestamp.fromDate(new Date()),
      });
      setOrgs((prev) => prev.map((o) => (o.id === org.id ? { ...o, statut: nextStatus } : o)));
      notify('ok', `${org.nom} est maintenant ${nextStatus === 'actif' ? 'actif' : 'suspendu'}.`);
    } catch (err) {
      console.error(err);
      notify('err', 'Erreur lors du changement de statut.');
    }
  };

  const updateUserOrg = async (userId: string, organizationId: string) => {
    try {
      await updateDoc(doc(db, 'users', userId), {
        organizationId,
        updatedAt: Timestamp.fromDate(new Date()),
      });
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, organizationId } : u)));
      notify('ok', 'Entreprise utilisateur mise à jour.');
    } catch (err) {
      console.error(err);
      notify('err', 'Erreur lors de l’affectation de l’utilisateur.');
    }
  };

  const openNewUserModal = (presetOrgId?: string) => {
    setShowUserPassword(false);
    setUserForm({
      email: '',
      password: '',
      nom: '',
      prenom: '',
      role: 'admin',
      organizationId: presetOrgId || orgs[0]?.id || 'chez-mina',
    });
    setShowUserModal(true);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userForm.email.trim() || userForm.password.length < 6 || !userForm.organizationId) {
      notify('err', 'Renseignez un email valide, un mot de passe (min. 6 caractères) et une entreprise.');
      return;
    }
    setSavingUser(true);
    try {
      // Instance secondaire pour créer le compte Auth sans déconnecter le super_admin
      const secondaryApp =
        getApps().find((a) => a.name === 'AdminPortalUserCreator') ||
        initializeApp(firebaseConfig, 'AdminPortalUserCreator');
      const secondaryAuth = getAuth(secondaryApp);

      const cred = await createUserWithEmailAndPassword(
        secondaryAuth,
        userForm.email.trim(),
        userForm.password
      );
      const newUid = cred.user.uid;
      await signOut(secondaryAuth);

      const now = Timestamp.fromDate(new Date());
      await setDoc(doc(db, 'users', newUid), {
        email: userForm.email.trim(),
        nom: userForm.nom.trim(),
        prenom: userForm.prenom.trim(),
        role: userForm.role,
        organizationId: userForm.organizationId,
        active: true,
        createdAt: now,
        updatedAt: now,
      });

      notify('ok', `Compte ${userForm.email.trim()} créé et rattaché à « ${userForm.organizationId} ».`);
      setShowUserModal(false);
      await loadAll();
    } catch (err: any) {
      console.error(err);
      const code = err?.code || '';
      if (code === 'auth/email-already-in-use') {
        notify('err', 'Cet email possède déjà un compte Firebase Auth.');
      } else if (code === 'auth/weak-password') {
        notify('err', 'Le mot de passe doit contenir au moins 6 caractères.');
      } else {
        notify('err', err?.message || 'Erreur lors de la création du compte.');
      }
    } finally {
      setSavingUser(false);
    }
  };

  const filteredOrgs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orgs.filter((o) => {
      if (statusFilter !== 'tous' && o.statut !== statusFilter) return false;
      if (q && !o.nom.toLowerCase().includes(q) && !o.slug.toLowerCase().includes(q) && !(o.telephone || '').includes(q)) {
        return false;
      }
      return true;
    });
  }, [orgs, search, statusFilter]);

  const kpis = useMemo(() => {
    const actifs = orgs.filter((o) => o.statut === 'actif').length;
    const essais = orgs.filter((o) => o.statut === 'essai').length;
    const suspendus = orgs.filter((o) => o.statut === 'suspendu').length;
    const superettesSeules = orgs.filter((o) => !o.modules.boulangerie && o.modules.superette).length;
    return { total: orgs.length, actifs, essais, suspendus, superettesSeules };
  }, [orgs]);

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-white">
        <RefreshCw className="w-6 h-6 animate-spin text-teal-400" />
      </div>
    );
  }

  if (!fbUser || !isSuperAdmin) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-6">
          <div className="text-center space-y-2">
            <div className="w-12 h-12 rounded-2xl bg-teal-500/15 border border-teal-500/30 text-teal-400 flex items-center justify-center mx-auto">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-bold text-white">Console Super-Admin SaaS</h1>
            <p className="text-xs text-slate-400">
              Monitoring des clients, modules actifs &amp; abonnements
            </p>
          </div>

          {authError && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{authError}</span>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Email Super-Admin</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@votresaas.com"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm outline-none focus:border-teal-400"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Mot de passe</label>
              <div className="relative">
                <input
                  type={showLoginPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm outline-none focus:border-teal-400"
                />
                <button
                  type="button"
                  onClick={() => setShowLoginPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white transition-colors"
                  aria-label={showLoginPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                >
                  {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <button
              type="submit"
              disabled={loginBusy}
              className="w-full py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white font-semibold text-sm transition-colors disabled:opacity-50"
            >
              {loginBusy ? 'Connexion...' : 'Accéder à la console'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const hasChezMina = orgs.some((o) => o.id === 'chez-mina');

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <header className="bg-slate-950 text-white border-b border-slate-800 px-4 sm:px-6 py-4">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-500/20 border border-teal-500/40 text-teal-400 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-bold">Console Admin SaaS</h1>
              <p className="text-xs text-slate-400">Pilotage des clients · Modules actifs en temps réel</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {hasLoaded && !hasChezMina && (
              <button
                onClick={initChezMina}
                disabled={savingOrg}
                className="px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition-colors"
              >
                + Initialiser Chez Mina
              </button>
            )}
            <button
              onClick={loadAll}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors"
              title="Actualiser"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={openNewOrg}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs sm:text-sm font-semibold transition-colors"
            >
              <Plus className="w-4 h-4" />
              Nouveau client
            </button>
            <button
              onClick={() => signOut(auth)}
              className="p-2 rounded-xl bg-slate-800 hover:bg-rose-600 text-slate-300 hover:text-white transition-colors"
              title="Déconnexion"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto p-4 sm:p-6 space-y-6">
        {feedback && (
          <div
            className={`px-4 py-3 rounded-xl text-xs sm:text-sm font-semibold border ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
            <p className="text-xs font-semibold text-slate-500 uppercase">Clients totaux</p>
            <p className="text-2xl font-extrabold text-slate-900 mt-1">{kpis.total}</p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {users.filter((u) => u.role !== 'super_admin').length} utilisateur(s) clients
            </p>
          </div>
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
            <p className="text-xs font-semibold text-slate-500 uppercase">Actifs / Essai</p>
            <p className="text-2xl font-extrabold text-emerald-700 mt-1">
              {kpis.actifs} <span className="text-sm font-semibold text-sky-600">({kpis.essais} essai)</span>
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5">Accès ouvert</p>
          </div>
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
            <p className="text-xs font-semibold text-slate-500 uppercase">Suspendus</p>
            <p className="text-2xl font-extrabold text-rose-600 mt-1">{kpis.suspendus}</p>
            <p className="text-[11px] text-slate-400 mt-0.5">Accès bloqué côté client</p>
          </div>
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
            <p className="text-xs font-semibold text-slate-500 uppercase">Supérettes seules</p>
            <p className="text-2xl font-extrabold text-teal-700 mt-1">{kpis.superettesSeules}</p>
            <p className="text-[11px] text-slate-400 mt-0.5">Sans module boulangerie</p>
          </div>
        </div>

        {/* Onglets */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setActiveTab('clients')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors ${
                  activeTab === 'clients' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Building2 className="w-4 h-4" />
                Clients ({orgs.length})
              </button>
              <button
                onClick={() => setActiveTab('users')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors ${
                  activeTab === 'users' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Users className="w-4 h-4" />
                Utilisateurs ({users.length})
              </button>
            </div>

            {activeTab === 'clients' ? (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as 'tous' | OrganizationStatus)}
                  className="text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-700 outline-none"
                >
                  <option value="tous">Tous statuts</option>
                  <option value="actif">Actifs</option>
                  <option value="essai">En essai</option>
                  <option value="suspendu">Suspendus</option>
                </select>
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Rechercher un client..."
                    className="pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none focus:bg-white focus:border-teal-500"
                  />
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => openNewUserModal()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold transition-colors"
              >
                <UserPlus className="w-4 h-4" />
                Créer un compte utilisateur
              </button>
            )}
          </div>

          {activeTab === 'clients' ? (
            <div className="divide-y divide-slate-100">
              {filteredOrgs.length === 0 ? (
                <div className="py-12 text-center text-slate-400 text-sm">
                  Aucun client trouvé. Cliquez sur « Nouveau client » pour créer une entreprise.
                </div>
              ) : (
                filteredOrgs.map((org) => {
                  const nbUsers = users.filter((u) => u.organizationId === org.id).length;
                  return (
                    <div key={org.id} className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          {org.logoUrl && (
                            <img
                              src={org.logoUrl}
                              alt={org.nom}
                              className="w-8 h-8 rounded-lg object-contain border border-slate-200 bg-white p-0.5 shrink-0"
                            />
                          )}
                          <h3 className="text-base font-bold text-slate-900">{org.nom}</h3>
                          <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                            {org.id}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                              org.statut === 'actif'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : org.statut === 'essai'
                                  ? 'bg-sky-50 text-sky-700 border border-sky-200'
                                  : 'bg-rose-50 text-rose-700 border border-rose-200'
                            }`}
                          >
                            {org.statut === 'actif' && <CheckCircle2 className="w-3 h-3" />}
                            {org.statut.toUpperCase()}
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-teal-50 text-teal-800">
                            <ShoppingBag className="w-3 h-3" />
                            {org.plan === 'complet'
                              ? 'Boulangerie + Supérette'
                              : org.plan === 'superette'
                                ? 'Supérette seule'
                                : 'Boulangerie seule'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 flex flex-wrap gap-x-4 gap-y-1">
                          <span>{nbUsers} utilisateur(s)</span>
                          {org.telephone && <span>Tél : {org.telephone}</span>}
                          {org.adresse && <span>{org.adresse}</span>}
                          {org.dateFinEssai && (
                            <span className="text-sky-700 font-medium">
                              Fin essai : {org.dateFinEssai.toLocaleDateString('fr-FR')}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Toggles modules en 1 clic + actions */}
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {MODULE_LABELS.map(({ key, label }) => {
                            const active = org.modules[key];
                            return (
                              <button
                                key={key}
                                type="button"
                                onClick={() => toggleModule(org, key)}
                                title={`Cliquer pour ${active ? 'désactiver' : 'activer'} ${label}`}
                                className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all ${
                                  active
                                    ? 'bg-teal-600 text-white border-teal-600 shadow-xs'
                                    : 'bg-white text-slate-400 border-slate-200 hover:text-slate-700'
                                }`}
                              >
                                {label}
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex items-center gap-1.5 pl-2 border-l border-slate-200">
                          <button
                            type="button"
                            onClick={() => openNewUserModal(org.id)}
                            className="p-2 rounded-lg text-teal-600 hover:text-teal-800 hover:bg-teal-50"
                            title="Créer un compte utilisateur pour ce client"
                          >
                            <UserPlus className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditOrg(org)}
                            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                            title="Modifier la fiche client"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleStatus(org)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                              org.statut === 'suspendu'
                                ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                : 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                            }`}
                          >
                            {org.statut === 'suspendu' ? (
                              <>
                                <PlayCircle className="w-3.5 h-3.5" />
                                Réactiver
                              </>
                            ) : (
                              <>
                                <PauseCircle className="w-3.5 h-3.5" />
                                Suspendre
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm border-collapse min-w-[650px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-left text-[11px] uppercase text-slate-500 font-semibold">
                    <th className="py-3 px-4">Utilisateur</th>
                    <th className="py-3 px-3">Email</th>
                    <th className="py-3 px-3">Rôle</th>
                    <th className="py-3 px-4">Entreprise rattachée (organizationId)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-semibold text-slate-900">
                        {[u.prenom, u.nom].filter(Boolean).join(' ') || '—'}
                      </td>
                      <td className="py-3 px-3 text-slate-600">{u.email}</td>
                      <td className="py-3 px-3">
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700">
                          {u.role}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        {u.role === 'super_admin' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-slate-900 text-teal-300">
                            <ShieldCheck className="w-3.5 h-3.5" />
                            Plateforme (Super-Admin)
                          </span>
                        ) : (
                          <select
                            value={u.organizationId}
                            onChange={(e) => updateUserOrg(u.id, e.target.value)}
                            className="text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-800 outline-none focus:border-teal-500"
                          >
                            {!orgs.some((o) => o.id === u.organizationId) && (
                              <option value={u.organizationId}>{u.organizationId}</option>
                            )}
                            {orgs.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.nom} ({o.id})
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>

      {/* Modale Création / Modification Client */}
      {showOrgModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                {editingOrg ? `Modifier « ${editingOrg.nom} »` : 'Nouveau client SaaS'}
              </h2>
              <button
                type="button"
                onClick={() => setShowOrgModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveOrg} className="p-5 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Nom de l&apos;entreprise *</label>
                  <input
                    type="text"
                    required
                    value={orgForm.nom}
                    onChange={(e) => {
                      const nom = e.target.value;
                      setOrgForm((p) => ({
                        ...p,
                        nom,
                        slug: editingOrg ? p.slug : slugify(nom),
                      }));
                    }}
                    placeholder="Ex : Supérette Almadies"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl outline-none focus:border-teal-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Identifiant (slug)</label>
                  <input
                    type="text"
                    disabled={Boolean(editingOrg)}
                    value={orgForm.slug}
                    onChange={(e) => setOrgForm((p) => ({ ...p, slug: slugify(e.target.value) }))}
                    placeholder="superette-almadies"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl outline-none disabled:bg-slate-100"
                  />
                </div>
              </div>

              {/* Logo personnalisé de l'entreprise */}
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-700">Logo du client (optionnel)</label>
                  {orgForm.logoUrl && (
                    <button
                      type="button"
                      onClick={() => setOrgForm((p) => ({ ...p, logoUrl: '' }))}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-600 hover:text-rose-700"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Retirer
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <div className="w-14 h-14 rounded-xl border border-slate-200 bg-white flex items-center justify-center overflow-hidden shrink-0">
                    {orgForm.logoUrl ? (
                      <img src={orgForm.logoUrl} alt="Aperçu logo" className="w-full h-full object-contain p-1" />
                    ) : (
                      <ImagePlus className="w-6 h-6 text-slate-300" />
                    )}
                  </div>
                  <div className="flex-1 space-y-1.5 min-w-0">
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer transition-colors">
                      <ImagePlus className="w-3.5 h-3.5" />
                      <span>Importer une image</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          try {
                            const compressed = await compressLogoFile(file);
                            setOrgForm((p) => ({ ...p, logoUrl: compressed }));
                          } catch (err: any) {
                            notify('err', err?.message || 'Erreur lors du traitement du logo.');
                          } finally {
                            e.target.value = '';
                          }
                        }}
                      />
                    </label>
                    <input
                      type="text"
                      value={orgForm.logoUrl.startsWith('data:') ? '' : orgForm.logoUrl}
                      onChange={(e) => setOrgForm((p) => ({ ...p, logoUrl: e.target.value }))}
                      placeholder="Ou coller une URL https://..."
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white outline-none focus:border-teal-500"
                    />
                  </div>
                </div>
              </div>

              {/* Profil préconfiguré */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Profil d&apos;activité</label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'superette', label: 'Supérette seule' },
                      { id: 'boulangerie', label: 'Boulangerie seule' },
                      { id: 'complet', label: 'Boul. + Supérette' },
                    ] as const
                  ).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        setOrgForm((prev) => ({
                          ...prev,
                          plan: p.id,
                          modules: { ...PLAN_DEFAULT_MODULES[p.id] },
                        }))
                      }
                      className={`py-2 px-2.5 rounded-xl text-xs font-semibold border transition-all ${
                        orgForm.plan === p.id
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Modules activés */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Modules activés</label>
                <div className="flex flex-wrap gap-2">
                  {MODULE_LABELS.map(({ key, label }) => {
                    const active = orgForm.modules[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() =>
                          setOrgForm((p) => ({
                            ...p,
                            modules: { ...p.modules, [key]: !p.modules[key] },
                          }))
                        }
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                          active
                            ? 'bg-teal-600 text-white border-teal-600'
                            : 'bg-white text-slate-500 border-slate-200'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Statut</label>
                  <select
                    value={orgForm.statut}
                    onChange={(e) => setOrgForm((p) => ({ ...p, statut: e.target.value as OrganizationStatus }))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
                  >
                    <option value="actif">Actif</option>
                    <option value="essai">En essai</option>
                    <option value="suspendu">Suspendu</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Fin d&apos;essai (optionnel)</label>
                  <input
                    type="date"
                    value={orgForm.dateFinEssai}
                    onChange={(e) => setOrgForm((p) => ({ ...p, dateFinEssai: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Téléphone</label>
                  <input
                    type="text"
                    value={orgForm.telephone}
                    onChange={(e) => setOrgForm((p) => ({ ...p, telephone: e.target.value }))}
                    placeholder="77 000 00 00"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Adresse</label>
                  <input
                    type="text"
                    value={orgForm.adresse}
                    onChange={(e) => setOrgForm((p) => ({ ...p, adresse: e.target.value }))}
                    placeholder="Dakar..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Notes internes</label>
                <textarea
                  rows={2}
                  value={orgForm.notes}
                  onChange={(e) => setOrgForm((p) => ({ ...p, notes: e.target.value }))}
                  placeholder="Forfait, date de facturation, remarques..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowOrgModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 border border-slate-200 rounded-xl"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={savingOrg}
                  className="px-4 py-2 text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white rounded-xl disabled:opacity-50"
                >
                  {savingOrg ? 'Enregistrement...' : editingOrg ? 'Mettre à jour' : 'Créer le client'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modale Création Compte Utilisateur (Auth + Firestore) */}
      {showUserModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-teal-600" />
                Créer un compte client
              </h2>
              <button
                type="button"
                onClick={() => setShowUserModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateUser} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Entreprise cliente *</label>
                <select
                  required
                  value={userForm.organizationId}
                  onChange={(e) => setUserForm((p) => ({ ...p, organizationId: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white outline-none focus:border-teal-500"
                >
                  {orgs.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.nom} ({o.id})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Prénom *</label>
                  <input
                    type="text"
                    required
                    value={userForm.prenom}
                    onChange={(e) => setUserForm((p) => ({ ...p, prenom: e.target.value }))}
                    placeholder="Ex : Moussa"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl outline-none focus:border-teal-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Nom *</label>
                  <input
                    type="text"
                    required
                    value={userForm.nom}
                    onChange={(e) => setUserForm((p) => ({ ...p, nom: e.target.value }))}
                    placeholder="Ex : Diop"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl outline-none focus:border-teal-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Email de connexion *</label>
                <input
                  type="email"
                  required
                  value={userForm.email}
                  onChange={(e) => setUserForm((p) => ({ ...p, email: e.target.value }))}
                  placeholder="gerant@superette.sn"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl outline-none focus:border-teal-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Mot de passe *</label>
                  <div className="relative">
                    <input
                      type={showUserPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={userForm.password}
                      onChange={(e) => setUserForm((p) => ({ ...p, password: e.target.value }))}
                      placeholder="Min. 6 caractères"
                      className="w-full pl-3 pr-9 py-2 text-sm border border-slate-300 rounded-xl outline-none focus:border-teal-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowUserPassword((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 transition-colors"
                      aria-label={showUserPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                    >
                      {showUserPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Rôle</label>
                  <select
                    value={userForm.role}
                    onChange={(e) => setUserForm((p) => ({ ...p, role: e.target.value as any }))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white outline-none focus:border-teal-500"
                  >
                    <option value="admin">Admin (Gérant)</option>
                    <option value="gestionnaire">Gestionnaire</option>
                    <option value="vendeuse">Vendeuse / Caissier</option>
                    <option value="boulanger">Boulanger</option>
                    <option value="livreur">Livreur</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowUserModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 border border-slate-200 rounded-xl"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={savingUser}
                  className="px-4 py-2 text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white rounded-xl disabled:opacity-50"
                >
                  {savingUser ? 'Création...' : 'Créer le compte'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
