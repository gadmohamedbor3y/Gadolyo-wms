import {
  ArrowDownToLine,
  Building2,
  ChevronDown,
  Headphones,
  LayoutDashboard,
  Package,
  Plus,
  ScanBarcode,
  Settings,
  Shield,
  ShoppingCart,
  Users,
  Warehouse as WarehouseIcon,
  X,
} from 'lucide-react';
import { getCopy } from '../i18n';
import type { Language, NavSection, Tenant, UserTenantMembership } from '../types/wms';

interface SidebarProps {
  lang: Language;
  activeNav: NavSection;
  onSelectNav: (nav: NavSection) => void;
  tenants: UserTenantMembership[];
  activeTenant: Tenant | null;
  onSelectTenant: (tenantId: string) => void;
  onOpenNewTenant: () => void;
  isPlatformAdmin: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  lang,
  activeNav,
  onSelectNav,
  tenants,
  activeTenant,
  onSelectTenant,
  onOpenNewTenant,
  isPlatformAdmin,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const t = getCopy(lang);

  const navGroups: {
    label: string;
    items: { id: NavSection; label: string; icon: typeof LayoutDashboard }[];
  }[] = [];

  if (isPlatformAdmin) {
    navGroups.push({
      label: t.navGroupPlatform,
      items: [{ id: 'platform-admin', label: t.navPlatformAdmin, icon: Shield }],
    });
  }

  if (activeTenant) {
    navGroups.push(
      {
        label: t.navGroupOperations,
        items: [
          { id: 'overview', label: t.navOverview, icon: LayoutDashboard },
          { id: 'orders', label: t.navOrders, icon: ShoppingCart },
          { id: 'shipments', label: t.navShipments, icon: ScanBarcode },
          { id: 'inventory', label: t.navInventory, icon: Package },
          { id: 'warehouses', label: t.navWarehouses, icon: WarehouseIcon },
          { id: 'inbound', label: t.navInbound, icon: ArrowDownToLine },
          { id: 'support', label: t.navSupport, icon: Headphones },
        ],
      },
      {
        label: t.navGroupManagement,
        items: [
          { id: 'team', label: t.navTeam, icon: Users },
          { id: 'settings', label: t.navSettings, icon: Settings },
        ],
      }
    );
  }

  const content = (
    <div className="h-full flex flex-col bg-white dark:bg-slate-900 border-e border-slate-200 dark:border-slate-800 w-64 shrink-0">
      <div className="h-16 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
            <WarehouseIcon className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="font-display font-bold text-base tracking-tight text-slate-900 dark:text-white leading-none">
              {t.brandName}
            </div>
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 mt-1">
              {t.brandTag}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation"
          className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Multi-Tenant Workspace Switcher */}
      <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2">
        <label className="block text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1">
          {t.switchWorkspace}
        </label>
        <div className="relative">
          <Building2 className="w-3.5 h-3.5 text-slate-400 absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none" />
          <select
            value={activeTenant?.tenantId || ''}
            disabled={tenants.length === 0}
            onChange={(e) => onSelectTenant(e.target.value)}
            className="w-full appearance-none ps-8 pe-7 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
          >
            {tenants.length === 0 ? (
              <option value="">
                {lang === 'ar' ? 'لا توجد شركات بعد' : 'No organizations yet'}
              </option>
            ) : (
              tenants.map((item) => (
                <option key={item.tenantId} value={item.tenantId}>
                  {item.tenantName} ({item.role})
                </option>
              ))
            )}
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute top-1/2 -translate-y-1/2 end-2.5 pointer-events-none" />
        </div>
        <button
          type="button"
          onClick={onOpenNewTenant}
          className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          {t.newOrJoinWorkspace}
        </button>
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 overflow-y-auto p-3 space-y-5">
        {navGroups.map((group) => (
          <div key={group.label} className="space-y-1">
            <div className="px-2.5 text-[10px] font-mono uppercase tracking-wider text-slate-400 dark:text-slate-500">
              {group.label}
            </div>
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectNav(item.id);
                    onCloseMobile();
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-900/70'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100 border border-transparent'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {activeTenant && (
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 text-[11px] space-y-1 bg-slate-50/70 dark:bg-slate-950/40">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span>{lang === 'ar' ? 'الباقة' : 'Plan'}</span>
            <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{activeTenant.plan}</span>
          </div>
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span>{lang === 'ar' ? 'المعرّف' : 'Tenant ID'}</span>
            <span className="font-mono text-[10px] text-slate-600 dark:text-slate-400">{activeTenant.slug}</span>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block h-screen sticky top-0">{content}</aside>
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="fixed inset-0 bg-slate-950/50" onClick={onCloseMobile} />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
}
