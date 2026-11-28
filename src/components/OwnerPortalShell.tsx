import { useState } from 'react';
import type { User } from 'firebase/auth';
import { ArrowLeft, LogOut, Shield, ShieldAlert, Store, Warehouse as WarehouseIcon } from 'lucide-react';
import { signInWithGooglePopup, signOutUser } from '../firebase';
import type {
  Language,
  PlatformAdminRole,
  PlatformInvoice,
  PlatformPublicConfig,
  PlatformStaff,
  Tenant,
} from '../types/wms';
import { Avatar } from './Avatar';
import { PlatformAdminView } from './PlatformAdminView';
import { StatusIndicator } from './StatusIndicator';

interface OwnerPortalShellProps {
  user: User | null;
  lang: Language;
  isAdminDomainLocked: boolean;
  adminCheckReady: boolean;
  isPlatformAdmin: boolean;
  isSuperAdmin: boolean;
  adminRole: PlatformAdminRole | null;
  allTenants: Tenant[];
  platformStaff: PlatformStaff[];
  platformInvoices: PlatformInvoice[];
  publicConfig?: PlatformPublicConfig;
  activeTenantId: string | null;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onInspectTenant: (tenantId: string) => void;
  onCreateTenant: () => void;
  onSwitchToClientPortal: () => void;
  onOpenLandingPage?: () => void;
}

export function OwnerPortalShell({
  user,
  lang,
  isAdminDomainLocked,
  adminCheckReady,
  isPlatformAdmin,
  isSuperAdmin,
  adminRole,
  allTenants,
  platformStaff,
  platformInvoices,
  publicConfig,
  activeTenantId,
  searchQuery,
  onSearchChange,
  onInspectTenant,
  onCreateTenant,
  onSwitchToClientPortal,
  onOpenLandingPage,
}: OwnerPortalShellProps) {
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState('');

  async function handleSignIn() {
    setAuthError('');
    setAuthLoading(true);
    try {
      await signInWithGooglePopup();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setAuthLoading(false);
    }
  }

  // 1. Dedicated Owner Portal Login Gate
  if (!user) {
    return (
      <div
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
        className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col"
      >
        <header className="h-16 px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-8">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center">
              <Shield className="w-4 h-4" />
            </div>
            <span className="font-display font-bold text-base tracking-tight">Gadolyo Owner Console</span>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-5">
            <div className="w-11 h-11 rounded-lg bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900 flex items-center justify-center text-blue-600 dark:text-blue-400">
              <Shield className="w-5 h-5" />
            </div>
            <div className="space-y-1.5">
              <h1 className="font-display font-bold text-xl text-slate-900 dark:text-white">
                {lang === 'ar' ? 'بوابة مالك منصة Gadolyo السحابية' : 'Gadolyo Platform Owner Portal'}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {lang === 'ar'
                  ? 'لوحة منفصلة لإدارة الشركات المشتركة، الباقات، وإضافة إيميلات فريق إدارة المنصة. الدخول مقتصر على المالك والمشرفين المعتمدين.'
                  : 'Dedicated control plane for managing cloud tenants, subscriptions, and platform staff emails. Restricted to authorized owners and admins.'}
              </p>
            </div>

            {authError && (
              <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
                {authError}
              </div>
            )}

            <button
              type="button"
              disabled={authLoading}
              onClick={() => void handleSignIn()}
              className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              {authLoading
                ? lang === 'ar'
                  ? 'جاري التحقق...'
                  : 'Authenticating...'
                : lang === 'ar'
                  ? 'دخول المالك عبر Google'
                  : 'Sign in with Google'}
            </button>

            {!isAdminDomainLocked && (
              <div className="grid sm:grid-cols-2 gap-2">
                {onOpenLandingPage && (
                  <button
                    type="button"
                    onClick={onOpenLandingPage}
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Store className="w-3.5 h-3.5" />
                    {lang === 'ar' ? 'صفحة الهبوط' : 'Landing Page'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onSwitchToClientPortal}
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <WarehouseIcon className="w-3.5 h-3.5" />
                  {lang === 'ar' ? 'بوابة الشركات' : 'Client WMS'}
                </button>
              </div>
            )}
          </div>
        </main>
      </div>
    );
  }

  // 2. Verifying Admin Privileges
  if (!adminCheckReady) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
          {lang === 'ar' ? 'جاري التحقق من صلاحيات مالك المنصة...' : 'Verifying Platform Owner credentials...'}
        </div>
      </div>
    );
  }

  // 3. Unauthorized Non-Admin Gate
  if (!isPlatformAdmin || !adminRole) {
    return (
      <div
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
        className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-6"
      >
        <div className="max-w-md w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
          <div className="w-10 h-10 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 flex items-center justify-center text-rose-600 dark:text-rose-400">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h1 className="font-display font-bold text-lg text-slate-900 dark:text-white">
              {lang === 'ar' ? 'وصول مقتصر على إدارة المنصة' : 'Restricted Platform Owner Portal'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {lang === 'ar'
                ? `الحساب (${user.email}) غير مدرج في قائمة إيميلات مالك أو فريق إدارة المنصة.`
                : `The signed-in account (${user.email}) is not authorized in Platform Staff or Root Owner records.`}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 pt-2">
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              {lang === 'ar' ? 'تبديل الحساب' : 'Switch Account'}
            </button>
            {!isAdminDomainLocked && (
              <button
                type="button"
                onClick={onSwitchToClientPortal}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                {lang === 'ar' ? 'بوابة الشركات' : 'Client WMS Portal'}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // 4. Dedicated Owner Control Plane Shell
  return (
    <div
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col"
    >
      <header className="h-16 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4 sticky top-0 z-30">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
            <Shield className="w-4 h-4" />
          </div>
          <span className="font-display font-bold text-base text-slate-900 dark:text-white whitespace-nowrap">
            {lang === 'ar' ? 'بوابة مالك Gadolyo' : 'Gadolyo Owner Console'}
          </span>
          <StatusIndicator label={adminRole} />
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={lang === 'ar' ? 'ابحث عن شركة أو إيميل...' : 'Search tenants or admin emails...'}
            className="hidden md:block w-60 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />

          {onOpenLandingPage && (
            <button
              type="button"
              onClick={onOpenLandingPage}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              <Store className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span className="hidden sm:inline">{lang === 'ar' ? 'صفحة الهبوط' : 'Landing & Checkout'}</span>
            </button>
          )}

          {!isAdminDomainLocked && (
            <button
              type="button"
              onClick={onSwitchToClientPortal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              <WarehouseIcon className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{lang === 'ar' ? 'بوابة العملاء' : 'Client WMS'}</span>
            </button>
          )}

          <div className="flex items-center gap-2 ps-2 border-s border-slate-200 dark:border-slate-800">
            <Avatar name={user.displayName || user.email || 'Owner'} src={user.photoURL} size="sm" />
            <button
              type="button"
              onClick={() => void signOutUser()}
              title={lang === 'ar' ? 'تسجيل الخروج' : 'Sign out'}
              className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
        <PlatformAdminView
          lang={lang}
          actorUid={user.uid}
          actorEmail={user.email || ''}
          isSuperAdmin={isSuperAdmin}
          adminRole={adminRole}
          allTenants={allTenants}
          platformStaff={platformStaff}
          platformInvoices={platformInvoices}
          publicConfig={publicConfig}
          activeTenantId={activeTenantId}
          searchQuery={searchQuery}
          onInspectTenant={onInspectTenant}
          onCreateTenant={onCreateTenant}
        />
      </main>
    </div>
  );
}
