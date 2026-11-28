import { useState, type FormEvent } from 'react';
import type { User } from 'firebase/auth';
import {
  Building2,
  CheckCircle2,
  KeyRound,
  Layers,
  LogOut,
  ShieldCheck,
  Warehouse as WarehouseIcon,
} from 'lucide-react';
import { getCopy } from '../i18n';
import { signInWithGooglePopup, signOutUser } from '../firebase';
import { createTenantWorkspace, redeemTenantInvite, sanitizeSlug } from '../services/wmsService';
import type { Language, TenantPlan } from '../types/wms';
import { Avatar } from './Avatar';

interface AuthOnboardingScreenProps {
  user: User | null;
  lang: Language;
  initialInviteCode?: string;
  onTenantReady: (tenantId: string) => void;
  onCancelCreate?: () => void;
}

export function AuthOnboardingScreen({
  user,
  lang,
  initialInviteCode = '',
  onTenantReady,
  onCancelCreate,
}: AuthOnboardingScreenProps) {
  const t = getCopy(lang);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState('');

  const [tab, setTab] = useState<'create' | 'join'>(initialInviteCode ? 'join' : 'create');
  const [orgName, setOrgName] = useState('');
  const [orgSlug, setOrgSlug] = useState('');
  const [plan, setPlan] = useState<TenantPlan>('Growth');
  const [region, setRegion] = useState('North America & EMEA');
  const [seedDemo, setSeedDemo] = useState(true);
  const [inviteCode, setInviteCode] = useState(initialInviteCode);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  async function handleGoogleLogin() {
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

  async function handleCreateTenant(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    if (orgName.trim().length < 2) {
      setFormError(lang === 'ar' ? 'أدخل اسم المؤسسة (حرفين على الأقل).' : 'Organization name must be at least 2 characters.');
      return;
    }
    setFormError('');
    setSubmitting(true);
    try {
      const tenantId = await createTenantWorkspace({
        user,
        name: orgName,
        slugInput: orgSlug || orgName,
        plan,
        defaultRegion: region,
        seedDemoData: seedDemo,
      });
      onTenantReady(tenantId);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to create workspace.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleJoinTenant(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    setFormError('');
    setSubmitting(true);
    try {
      const joined = await redeemTenantInvite({ inviteCode, user });
      onTenantReady(joined.tenantId);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not redeem invite token.');
    } finally {
      setSubmitting(false);
    }
  }

  // State 1: Unauthenticated Sign-In Gate
  if (!user) {
    return (
      <div
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
        className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col"
      >
        <header className="h-16 px-6 lg:px-10 border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 backdrop-blur flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center">
              <WarehouseIcon className="w-4 h-4" />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="font-display font-bold text-lg tracking-tight">{t.brandName}</span>
              <span className="text-[11px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                {t.brandTag}
              </span>
            </div>
          </div>
        </header>

        <main className="flex-1 grid lg:grid-cols-12 max-w-6xl w-full mx-auto px-6 py-10 lg:py-16 gap-10 items-center">
          <div className="lg:col-span-6 space-y-6">
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-900/70 text-blue-700 dark:text-blue-400 text-xs font-medium">
              <ShieldCheck className="w-3.5 h-3.5" />
              {lang === 'ar' ? 'عزل كامل لبيانات كل مؤسسة • RBAC متعدد المستأجرين' : 'Zero-Trust Multi-Tenant Isolation • Real-Time Cloud Sync'}
            </div>

            <h1 className="font-display font-bold text-3xl sm:text-4xl tracking-tight text-slate-900 dark:text-white leading-tight">
              {t.signInTitle}
            </h1>

            <p className="text-slate-600 dark:text-slate-400 text-base leading-relaxed">
              {t.signInSubtitle}
            </p>

            <div className="grid sm:grid-cols-3 gap-3 pt-1">
              <div className="p-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                <Building2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {lang === 'ar' ? 'عزل المؤسسات' : 'Tenant Isolation'}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {lang === 'ar' ? 'قاعدة مخزون وطلبات مستقلة لكل عميل' : 'Dedicated SKUs, bins & orders per org'}
                </div>
              </div>
              <div className="p-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                <Layers className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {lang === 'ar' ? 'دورة التجهيز الكاملة' : 'Pick / Pack / Ship'}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {lang === 'ar' ? 'من الاستلام بالميناء حتى الشحن' : 'Inbound ASN dock to carrier tracking'}
                </div>
              </div>
              <div className="p-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                <KeyRound className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {lang === 'ar' ? 'دعوات وصلاحيات' : 'Invite & RBAC'}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {lang === 'ar' ? 'أدوار Owner و Manager و Operator' : 'Owner, Manager, Operator & Viewer roles'}
                </div>
              </div>
            </div>

            {authError && (
              <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
                {authError}
              </div>
            )}

            <div className="pt-2">
              <button
                type="button"
                onClick={handleGoogleLogin}
                disabled={authLoading}
                className="inline-flex items-center justify-center gap-3 px-5 py-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-medium text-sm transition-colors cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                {authLoading ? t.signingIn : t.signInButton}
              </button>
              {initialInviteCode && (
                <p className="mt-3 text-xs font-mono text-emerald-700 dark:text-emerald-400">
                  {lang === 'ar'
                    ? `تم رصد رمز دعوة نشط (${initialInviteCode}) — سجل الدخول للانضمام فوراً.`
                    : `Invite token detected (${initialInviteCode}) — sign in to join the workspace.`}
                </p>
              )}
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <img
                src="/src/assets/images/hero_gadolyo_fulfillment_1795631819746.jpg"
                alt="Cloud WMS Fulfillment Center"
                referrerPolicy="no-referrer"
                className="w-full h-72 sm:h-88 object-cover"
              />
              <div className="p-5 border-t border-slate-200 dark:border-slate-800 grid grid-cols-3 gap-4 text-center">
                <div>
                  <div className="font-display font-bold text-lg tabular-nums text-slate-900 dark:text-white">99.98%</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {lang === 'ar' ? 'دقة الجرد' : 'Inventory Accuracy'}
                  </div>
                </div>
                <div>
                  <div className="font-display font-bold text-lg tabular-nums text-slate-900 dark:text-white">Multi-Tenant</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {lang === 'ar' ? 'عزل سحابي' : 'Isolated Tenants'}
                  </div>
                </div>
                <div>
                  <div className="font-display font-bold text-lg tabular-nums text-slate-900 dark:text-white">Real-Time</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {lang === 'ar' ? 'مزامنة فورية' : 'Cloud Firestore'}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // State 2: Authenticated Workspace Provisioning / Invite Redemption
  return (
    <div
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col"
    >
      <header className="h-16 px-6 lg:px-10 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center">
            <WarehouseIcon className="w-4 h-4" />
          </div>
          <span className="font-display font-bold text-lg tracking-tight">{t.brandName}</span>
        </div>
        <div className="flex items-center gap-3">
          <div className="hidden sm:flex items-center gap-2 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
            <Avatar name={user.displayName || user.email || 'User'} src={user.photoURL} size="sm" />
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">{user.email}</span>
          </div>
          <button
            type="button"
            onClick={() => void signOutUser()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <LogOut className="w-3.5 h-3.5" />
            {t.signOut}
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="max-w-xl w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 space-y-6">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <h1 className="font-display font-bold text-xl text-slate-900 dark:text-white">{t.onboardingTitle}</h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">{t.onboardingSubtitle}</p>
            </div>
            {onCancelCreate && (
              <button
                type="button"
                onClick={onCancelCreate}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {t.cancel}
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 border border-slate-200 dark:border-slate-800 rounded-lg p-1 bg-slate-50 dark:bg-slate-950">
            <button
              type="button"
              onClick={() => {
                setTab('create');
                setFormError('');
              }}
              className={`py-2 px-3 rounded-md text-xs font-semibold transition-colors ${
                tab === 'create'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.tabCreateTenant}
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('join');
                setFormError('');
              }}
              className={`py-2 px-3 rounded-md text-xs font-semibold transition-colors ${
                tab === 'join'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.tabJoinTenant}
            </button>
          </div>

          {formError && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
              {formError}
            </div>
          )}

          {tab === 'create' ? (
            <form onSubmit={handleCreateTenant} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {t.orgNameLabel}
                </label>
                <input
                  type="text"
                  required
                  value={orgName}
                  onChange={(e) => {
                    const next = e.target.value;
                    setOrgName(next);
                    if (!orgSlug || orgSlug === sanitizeSlug(orgName, 'org')) {
                      setOrgSlug(next.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''));
                    }
                  }}
                  placeholder="Atlas Logistics Group"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t.orgSlugLabel}
                  </label>
                  <input
                    type="text"
                    value={orgSlug}
                    onChange={(e) => setOrgSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                    placeholder="atlas-logistics"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t.planLabel}
                  </label>
                  <select
                    value={plan}
                    onChange={(e) => setPlan(e.target.value as TenantPlan)}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="Starter">Starter (2,500 orders/mo)</option>
                    <option value="Growth">Growth (25,000 orders/mo)</option>
                    <option value="Enterprise">Enterprise (250,000 orders/mo)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {t.regionLabel}
                </label>
                <input
                  type="text"
                  required
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={seedDemo}
                  onChange={(e) => setSeedDemo(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t.seedStarterData}
                </span>
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {submitting ? t.creatingWorkspace : t.createWorkspaceBtn}
              </button>
            </form>
          ) : (
            <form onSubmit={handleJoinTenant} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {t.inviteCodeLabel}
                </label>
                <input
                  type="text"
                  required
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                  placeholder={t.inviteCodePlaceholder}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono uppercase tracking-wider text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  {lang === 'ar'
                    ? 'اطلب رمز الدعوة (مثال: GAD-8X4K2M) من مالك أو مدير المؤسسة.'
                    : 'Enter the single-use invite token generated in Team & RBAC by an organization owner or manager.'}
                </p>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {submitting ? t.joiningWorkspace : t.joinWorkspaceBtn}
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
