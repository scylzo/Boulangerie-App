import React from 'react';
import { NavLink } from 'react-router-dom';
import { Icon } from '@iconify/react';
import { useAuthStore } from '../../store';
import { useOrganizationStore } from '../../store/organizationStore';
import { DEFAULT_ORGANIZATION_ID, isNavModuleEnabledForOrg } from '../../types/organization';
import { X } from 'lucide-react';
import { APP_MODULES } from '../../constants/modules';
import logoImg from '../../assets/logo.png';

interface SidebarProps {
  mobileOpen: boolean;
  collapsed: boolean;
  onClose: () => void;
}

// Regroupement des modules en sections (par id)
const SECTIONS: { label: string; ids: string[] }[] = [
  { label: 'Principal', ids: ['dashboard', 'production', 'boulanger', 'rotation'] },
  { label: 'Commercial', ids: ['pos', 'pos_historique', 'facturation', 'livraison', 'retours', 'boutique', 'superette'] },
  { label: 'Gestion', ids: ['stocks', 'depenses', 'comptabilite', 'suivi_saveur', 'rapport'] },
  { label: 'Administration', ids: ['fiche_produit', 'admin_produits', 'admin_clients', 'admin_livreurs', 'admin_users'] },
];

export const Sidebar: React.FC<SidebarProps> = ({ mobileOpen, collapsed, onClose }) => {
  const { user, logout } = useAuthStore();
  const { organization } = useOrganizationStore();

  // Filtrage silencieux : d'abord les modules actifs de l'entreprise, puis les permissions utilisateur
  const filteredNavigation = APP_MODULES.filter(module => {
    if (!user) return false;
    if (!isNavModuleEnabledForOrg(module.id, organization.modules)) return false;
    if (user.role === 'admin' || user.role === 'super_admin') return true;
    if (user.permissions && user.permissions.length > 0) {
      return user.permissions.includes(module.id);
    }
    const rolePermissions: Record<string, string[]> = {
      gestionnaire: ['dashboard', 'pos', 'pos_historique', 'production', 'rotation', 'facturation', 'stocks', 'superette', 'depenses', 'comptabilite', 'suivi_saveur', 'rapport', 'fiche_produit'],
      boulanger: ['boulanger'],
      livreur: ['livraison', 'retours'],
      vendeuse: ['pos', 'pos_historique', 'boutique', 'superette']
    };
    return rolePermissions[user.role]?.includes(module.id) || false;
  });

  // Sections avec leurs modules visibles (dans l'ordre défini), sections vides masquées
  const sections = SECTIONS
    .map(s => ({ label: s.label, items: s.ids.map(id => filteredNavigation.find(m => m.id === id)).filter(Boolean) as typeof filteredNavigation }))
    .filter(s => s.items.length > 0);

  return (
    <aside
      className={`fixed inset-y-0 left-0 z-40 bg-sand-950 flex flex-col transition-all duration-300
        ${collapsed ? 'w-64 lg:w-16' : 'w-64'}
        ${mobileOpen ? 'translate-x-0' : '-translate-x-full'} lg:translate-x-0`}
    >
      {/* Brand */}
      <div className="flex items-center h-16 px-4 border-b border-white/10 gap-2.5 shrink-0">
        {collapsed ? (
          organization.logoUrl ? (
            <img
              src={organization.logoUrl}
              alt={organization.nom}
              className="w-9 h-9 rounded-lg object-contain bg-white/10 p-1 shrink-0 lg:mx-auto"
            />
          ) : (
            <div className="w-8 h-8 rounded-lg bg-gold-500 text-white flex items-center justify-center shrink-0 lg:mx-auto">
              <Icon icon={organization.modules.boulangerie ? 'mdi:bread-slice-outline' : 'mdi:shopping-outline'} className="text-lg" />
            </div>
          )
        ) : organization.logoUrl ? (
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={organization.logoUrl}
              alt={organization.nom}
              className="h-10 max-w-[140px] w-auto object-contain rounded-lg select-none"
            />
            <span className="font-display text-sm font-bold text-white truncate">
              {organization.nom}
            </span>
          </div>
        ) : organization.id === DEFAULT_ORGANIZATION_ID ? (
          <img
            src={logoImg}
            alt="Chez Mina Noflaye"
            className="h-14 w-auto max-h-full object-contain select-none"
            style={{ filter: 'brightness(0) invert(1)' }}
          />
        ) : (
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-gold-500 text-white flex items-center justify-center shrink-0">
              <Icon icon={organization.modules.boulangerie ? 'mdi:bread-slice-outline' : 'mdi:shopping-outline'} className="text-lg" />
            </div>
            <span className="font-display text-base font-bold text-white truncate">
              {organization.nom}
            </span>
          </div>
        )}
        <button onClick={onClose} className="lg:hidden ml-auto p-1.5 text-sand-400 hover:text-white rounded-md">
          <X size={20} />
        </button>
      </div>

      {/* Navigation en sections */}
      <nav className="flex-1 overflow-y-auto scrollbar-hide px-3 py-5 space-y-6">
        {sections.map((section) => (
          <div key={section.label}>
            {!collapsed && (
              <p className="px-3 mb-2 text-[10px] font-semibold uppercase tracking-widest text-sand-600">{section.label}</p>
            )}
            <div className="space-y-1.5">
              {section.items.map((module) => (
                <NavLink
                  key={module.id}
                  to={module.href}
                  onClick={onClose}
                  title={collapsed ? module.name : undefined}
                  className={({ isActive }) =>
                    `group flex items-center ${collapsed ? 'lg:justify-center' : ''} gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                      isActive ? 'bg-white/10 text-white' : 'text-sand-400 hover:bg-white/5 hover:text-white'
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <Icon
                        icon={module.icon}
                        className={`text-xl shrink-0 ${isActive ? 'text-gold-400' : 'text-sand-500 group-hover:text-sand-300'}`}
                      />
                      {!collapsed && <span className="truncate">{module.name}</span>}
                    </>
                  )}
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>

      {/* Profil */}
      {user && (
        <div className="border-t border-white/10 p-3 shrink-0">
          <div className={`flex items-center gap-2.5 px-2 py-2 rounded-lg ${collapsed ? 'lg:justify-center' : ''}`}>
            <div className="w-9 h-9 rounded-full bg-gold-500 text-white flex items-center justify-center text-xs font-semibold shrink-0">
              {(user.nom || user.email || 'U').charAt(0).toUpperCase()}
              {(user.prenom || '').charAt(0).toUpperCase()}
            </div>
            {!collapsed && (
              <>
                <div className="min-w-0 flex-1">
                  <div className="text-white text-sm font-medium truncate">
                    {user.nom ? `${user.nom} ${user.prenom || ''}` : user.email}
                  </div>
                  <div className="text-sand-500 text-xs capitalize">{user.role}</div>
                </div>
                <button onClick={logout} title="Déconnexion" className="text-sand-500 hover:text-danger-500 transition-colors shrink-0">
                  <Icon icon="mdi:logout" className="text-lg" />
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </aside>
  );
};
