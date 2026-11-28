import type { User } from 'firebase/auth';
import { LogOut, Menu, Search } from 'lucide-react';
import { getCopy } from '../i18n';
import { signOutUser } from '../firebase';
import type { Language, NavSection, Tenant, TenantRole } from '../types/wms';
import { Avatar } from './Avatar';
import { StatusIndicator } from './StatusIndicator';

interface TopHeaderProps {
  user: User;
  lang: Language;
  activeNav: NavSection;
  activeTenant: Tenant | null;
  activeRole: TenantRole | null;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onOpenMobileMenu: () => void;
}

export function TopHeader({
  user,
  lang,
  activeNav,
  activeTenant,
  activeRole,
  searchQuery,
  onSearchChange,
  onOpenMobileMenu,
}: TopHeaderProps) {
  const t = getCopy(lang);

  const navTitles: Record<NavSection, string> = {
    overview: t.navOverview,
    orders: t.navOrders,
    shipments: t.navShipments,
    inventory: t.navInventory,
    warehouses: t.navWarehouses,
    inbound: t.navInbound,
    support: t.navSupport,
    team: t.navTeam,
    settings: t.navSettings,
    'platform-admin': t.navPlatformAdmin,
  };

  return (
    <header className="h-16 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4 sticky top-0 z-30">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation"
          className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300"
        >
          <Menu className="w-4 h-4" />
        </button>
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="font-display font-bold text-base sm:text-lg text-slate-900 dark:text-white truncate">
              {navTitles[activeNav]}
            </h1>
            {activeTenant && (
              <span className="hidden sm:inline-block text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                {activeTenant.name}
              </span>
            )}
            {activeRole && <StatusIndicator label={activeRole} />}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 sm:gap-3">
        <div className="relative hidden md:block w-64">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t.searchPlaceholder}
            className="w-full ps-8 pe-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div className="flex items-center gap-2 ps-2 border-s border-slate-200 dark:border-slate-800">
          <Avatar name={user.displayName || user.email || 'User'} src={user.photoURL} size="sm" />
          <button
            type="button"
            onClick={() => void signOutUser()}
            title={t.signOut}
            className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
