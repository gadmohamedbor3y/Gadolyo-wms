import { useEffect, useState, type FormEvent } from 'react';
import {
  Activity,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Globe2,
  KeyRound,
  Plus,
  Save,
  Send,
  Settings2,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  DEFAULT_GATEWAY_SETTINGS,
  DEFAULT_PUBLIC_CONFIG,
  dispatchSignedWebhookTest,
  fetchPlatformGatewaySettings,
  savePlatformGatewaySettings,
  savePlatformPublicConfig,
  verifyDomainDnsLive,
} from '../services/wmsService';
import type {
  DomainDnsDiagnostic,
  GatewayCode,
  Language,
  PlatformCurrency,
  PlatformGatewaySettings,
  PlatformPublicConfig,
  WebhookDispatchDiagnostic,
} from '../types/wms';

interface OwnerSettingsPanelProps {
  lang: Language;
  actorUid: string;
  isSuperAdmin: boolean;
  publicConfig: PlatformPublicConfig;
}

export function OwnerSettingsPanel({
  lang,
  actorUid,
  isSuperAdmin,
  publicConfig,
}: OwnerSettingsPanelProps) {
  const isAr = lang === 'ar';

  // Public platform config state
  const [appDomain, setAppDomain] = useState(publicConfig.appDomain);
  const [adminDomain, setAdminDomain] = useState(publicConfig.adminDomain);
  const [landingDomain, setLandingDomain] = useState(publicConfig.landingDomain);
  const [supportEmail, setSupportEmail] = useState(publicConfig.supportEmail);
  const [defaultCurrency, setDefaultCurrency] = useState<PlatformCurrency>(publicConfig.defaultCurrency);
  const [allowSelfSignup, setAllowSelfSignup] = useState(publicConfig.allowSelfSignup);
  const [maintenanceMode, setMaintenanceMode] = useState(publicConfig.maintenanceMode);
  const [announcementText, setAnnouncementText] = useState(publicConfig.announcementText);

  const [starterPriceUsd, setStarterPriceUsd] = useState(publicConfig.starterPriceUsd);
  const [growthPriceUsd, setGrowthPriceUsd] = useState(publicConfig.growthPriceUsd);
  const [enterprisePriceUsd, setEnterprisePriceUsd] = useState(publicConfig.enterprisePriceUsd);
  const [starterQuota, setStarterQuota] = useState(publicConfig.starterQuota);
  const [growthQuota, setGrowthQuota] = useState(publicConfig.growthQuota);
  const [enterpriseQuota, setEnterpriseQuota] = useState(publicConfig.enterpriseQuota);

  const [customAddons, setCustomAddons] = useState<string[]>(publicConfig.customAddons || []);
  const [newAddon, setNewAddon] = useState('');

  // Private payment gateway credentials state (admin-only doc)
  const [gw, setGw] = useState<Omit<PlatformGatewaySettings, 'updatedByUid' | 'updatedAt'>>({
    stripeEnabled: DEFAULT_GATEWAY_SETTINGS.stripeEnabled,
    stripeMode: DEFAULT_GATEWAY_SETTINGS.stripeMode,
    stripePublishableKey: DEFAULT_GATEWAY_SETTINGS.stripePublishableKey,
    stripeSecretMasked: DEFAULT_GATEWAY_SETTINGS.stripeSecretMasked,
    paymobEnabled: DEFAULT_GATEWAY_SETTINGS.paymobEnabled,
    paymobMode: DEFAULT_GATEWAY_SETTINGS.paymobMode,
    paymobIntegrationId: DEFAULT_GATEWAY_SETTINGS.paymobIntegrationId,
    paymobIframeId: DEFAULT_GATEWAY_SETTINGS.paymobIframeId,
    paymobApiKeyMasked: DEFAULT_GATEWAY_SETTINGS.paymobApiKeyMasked,
    tapEnabled: DEFAULT_GATEWAY_SETTINGS.tapEnabled,
    tapPublishableKey: DEFAULT_GATEWAY_SETTINGS.tapPublishableKey,
    bankTransferEnabled: DEFAULT_GATEWAY_SETTINGS.bankTransferEnabled,
    bankTransferInstructions: DEFAULT_GATEWAY_SETTINGS.bankTransferInstructions,
  });

  const [loadingGw, setLoadingGw] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Real Live DNS & Gateway Diagnostics State
  const [dnsLoading, setDnsLoading] = useState(false);
  const [dnsResults, setDnsResults] = useState<DomainDnsDiagnostic[]>([]);
  const [gwTesting, setGwTesting] = useState(false);
  const [gwDiagnostics, setGwDiagnostics] = useState<
    Array<{ provider: string; ok: boolean; latencyMs: number; detail: string }>
  >([]);
  const [webhookTestUrl, setWebhookTestUrl] = useState('https://httpbin.org/post');
  const [webhookTestSecret, setWebhookTestSecret] = useState('gdl_whsec_live_test');
  const [webhookTesting, setWebhookTesting] = useState(false);
  const [webhookResult, setWebhookResult] = useState<WebhookDispatchDiagnostic | null>(null);

  useEffect(() => {
    setAppDomain(publicConfig.appDomain);
    setAdminDomain(publicConfig.adminDomain);
    setLandingDomain(publicConfig.landingDomain);
    setSupportEmail(publicConfig.supportEmail);
    setDefaultCurrency(publicConfig.defaultCurrency);
    setAllowSelfSignup(publicConfig.allowSelfSignup);
    setMaintenanceMode(publicConfig.maintenanceMode);
    setAnnouncementText(publicConfig.announcementText);
    setStarterPriceUsd(publicConfig.starterPriceUsd);
    setGrowthPriceUsd(publicConfig.growthPriceUsd);
    setEnterprisePriceUsd(publicConfig.enterprisePriceUsd);
    setStarterQuota(publicConfig.starterQuota);
    setGrowthQuota(publicConfig.growthQuota);
    setEnterpriseQuota(publicConfig.enterpriseQuota);
    setCustomAddons(publicConfig.customAddons || []);
  }, [publicConfig]);

  useEffect(() => {
    let active = true;
    setLoadingGw(true);
    void fetchPlatformGatewaySettings()
      .then((res) => {
        if (!active) return;
        setGw({
          stripeEnabled: res.stripeEnabled,
          stripeMode: res.stripeMode,
          stripePublishableKey: res.stripePublishableKey,
          stripeSecretMasked: res.stripeSecretMasked,
          paymobEnabled: res.paymobEnabled,
          paymobMode: res.paymobMode,
          paymobIntegrationId: res.paymobIntegrationId,
          paymobIframeId: res.paymobIframeId,
          paymobApiKeyMasked: res.paymobApiKeyMasked,
          tapEnabled: res.tapEnabled,
          tapPublishableKey: res.tapPublishableKey,
          bankTransferEnabled: res.bankTransferEnabled,
          bankTransferInstructions: res.bankTransferInstructions,
        });
      })
      .finally(() => {
        if (active) setLoadingGw(false);
      });
    return () => {
      active = false;
    };
  }, []);

  function handleAddAddon() {
    const clean = newAddon.trim();
    if (!clean || customAddons.length >= 12) return;
    if (customAddons.includes(clean)) return;
    setCustomAddons((prev) => [...prev, clean]);
    setNewAddon('');
  }

  function handleRemoveAddon(index: number) {
    setCustomAddons((prev) => prev.filter((_, idx) => idx !== index));
  }

  function copyValue(key: string, text: string) {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1600);
    });
  }

  async function handleSaveAll(e: FormEvent) {
    e.preventDefault();
    if (!isSuperAdmin) return;
    setSaving(true);
    setSavedMsg('');
    setErrorMsg('');

    const enabledGateways: GatewayCode[] = [];
    if (gw.stripeEnabled) enabledGateways.push('Stripe');
    if (gw.paymobEnabled) enabledGateways.push('Paymob');
    if (gw.tapEnabled) enabledGateways.push('Tap');
    if (gw.bankTransferEnabled) enabledGateways.push('Invoice');

    if (enabledGateways.length === 0) {
      enabledGateways.push('Invoice');
    }

    try {
      await Promise.all([
        savePlatformPublicConfig({
          actorUid,
          config: {
            appDomain: appDomain || DEFAULT_PUBLIC_CONFIG.appDomain,
            adminDomain: adminDomain || DEFAULT_PUBLIC_CONFIG.adminDomain,
            landingDomain: landingDomain || DEFAULT_PUBLIC_CONFIG.landingDomain,
            supportEmail: supportEmail || DEFAULT_PUBLIC_CONFIG.supportEmail,
            defaultCurrency,
            allowSelfSignup,
            maintenanceMode,
            announcementText,
            starterPriceUsd: Math.max(0, Number(starterPriceUsd) || 0),
            growthPriceUsd: Math.max(0, Number(growthPriceUsd) || 0),
            enterprisePriceUsd: Math.max(0, Number(enterprisePriceUsd) || 0),
            starterQuota: Math.max(100, Number(starterQuota) || 2500),
            growthQuota: Math.max(100, Number(growthQuota) || 25000),
            enterpriseQuota: Math.max(100, Number(enterpriseQuota) || 250000),
            enabledGateways,
            customAddons,
          },
        }),
        savePlatformGatewaySettings({
          actorUid,
          settings: {
            ...gw,
            bankTransferEnabled: enabledGateways.includes('Invoice') ? true : gw.bankTransferEnabled,
          },
        }),
      ]);
      setSavedMsg(
        isAr
          ? 'تم حفظ بوابات الدفع، الدومينات، وأسعار الباقات ومزامنتها مع صفحة الهبوط فوراً.'
          : 'Saved payment gateways, custom domains, and live plan pricing synced to the Landing Page.'
      );
      window.setTimeout(() => setSavedMsg(''), 4500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save platform settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleVerifyDomainsLive() {
    setDnsLoading(true);
    try {
      const hosts = Array.from(
        new Set(
          [landingDomain, appDomain, adminDomain]
            .map((d) => d.trim().replace(/^https?:\/\//i, '').split('/')[0])
            .filter(Boolean)
        )
      );
      const results = await Promise.all(hosts.map((h) => verifyDomainDnsLive(h)));
      setDnsResults(results);
    } finally {
      setDnsLoading(false);
    }
  }

  async function handleRunGatewayDiagnostics() {
    setGwTesting(true);
    const checks: Array<{ provider: string; ok: boolean; latencyMs: number; detail: string }> = [];

    const probeEndpoint = async (url: string): Promise<{ reachable: boolean; ms: number }> => {
      const t0 = performance.now();
      try {
        await fetch(url, { mode: 'no-cors', cache: 'no-store' });
        return { reachable: true, ms: Math.round(performance.now() - t0) };
      } catch {
        return { reachable: false, ms: Math.round(performance.now() - t0) };
      }
    };

    const [stripeProbe, paymobProbe, tapProbe] = await Promise.all([
      probeEndpoint('https://js.stripe.com/v3/'),
      probeEndpoint('https://accept.paymob.com/api/auth/tokens'),
      probeEndpoint('https://api.tap.company/v2/charges'),
    ]);

    const stripePrefixValid =
      gw.stripeMode === 'live'
        ? gw.stripePublishableKey.trim().startsWith('pk_live_')
        : gw.stripePublishableKey.trim().startsWith('pk_test_');
    checks.push({
      provider: 'Stripe',
      ok: gw.stripeEnabled && stripePrefixValid && stripeProbe.reachable,
      latencyMs: stripeProbe.ms,
      detail: !gw.stripeEnabled
        ? 'Gateway disabled in settings.'
        : !stripePrefixValid
          ? `Publishable key should start with ${gw.stripeMode === 'live' ? 'pk_live_' : 'pk_test_'}.`
          : `Key format valid (${gw.stripeMode}) · js.stripe.com reachable (${stripeProbe.ms}ms).`,
    });

    const paymobValid = Boolean(gw.paymobIntegrationId.trim() && gw.paymobIframeId.trim());
    checks.push({
      provider: 'Paymob',
      ok: gw.paymobEnabled && paymobValid && paymobProbe.reachable,
      latencyMs: paymobProbe.ms,
      detail: !gw.paymobEnabled
        ? 'Gateway disabled in settings.'
        : !paymobValid
          ? 'Integration ID and iFrame ID are required.'
          : `Integration #${gw.paymobIntegrationId} configured · accept.paymob.com reachable (${paymobProbe.ms}ms).`,
    });

    const tapValid = gw.tapPublishableKey.trim().startsWith('pk_');
    checks.push({
      provider: 'Tap Payments',
      ok: gw.tapEnabled && tapValid && tapProbe.reachable,
      latencyMs: tapProbe.ms,
      detail: !gw.tapEnabled
        ? 'Gateway disabled in settings.'
        : !tapValid
          ? 'Tap publishable key must start with pk_.'
          : `Tap key configured · api.tap.company reachable (${tapProbe.ms}ms).`,
    });

    setGwDiagnostics(checks);
    setGwTesting(false);
  }

  async function handleTestWebhookPing() {
    if (!webhookTestUrl.trim()) return;
    setWebhookTesting(true);
    try {
      const res = await dispatchSignedWebhookTest({
        url: webhookTestUrl.trim(),
        secret: webhookTestSecret.trim(),
        payload: {
          event: 'platform.billing.diagnostic_ping',
          appDomain,
          landingDomain,
          enabledGateways: [
            gw.stripeEnabled && 'Stripe',
            gw.paymobEnabled && 'Paymob',
            gw.tapEnabled && 'Tap',
            gw.bankTransferEnabled && 'Invoice',
          ].filter(Boolean),
        },
      });
      setWebhookResult(res);
    } finally {
      setWebhookTesting(false);
    }
  }

  return (
    <form onSubmit={handleSaveAll} className="space-y-6">
      {!isSuperAdmin && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">
          {isAr
            ? 'تعديل إعدادات بوابات الدفع والدومينات والأسعار مقتصر على صلاحية Super Admin فقط.'
            : 'Modifying payment gateways, custom domains, and global plan pricing requires Super Admin permissions.'}
        </div>
      )}

      {errorMsg && (
        <div className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {savedMsg && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{savedMsg}</span>
        </div>
      )}

      {/* 1. Payment Gateways Configuration */}
      <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-md bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
              <CreditCard className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                {isAr ? 'بوابات الدفع الإلكتروني وتحصيل الاشتراكات' : 'Payment Gateways & Checkout Providers'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isAr
                  ? 'فعّل أو عدّل مفاتيح Stripe وPaymob وTap والتحويل البنكي؛ تظهر البوابات المفعّلة تلقائياً في صفحة الدفع.'
                  : 'Configure Stripe, Paymob, Tap Payments, and Net-14 Bank Transfer. Enabled options appear live on Landing Checkout.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
              {isAr ? 'العملة الافتراضية:' : 'Currency:'}
            </label>
            <select
              disabled={!isSuperAdmin}
              value={defaultCurrency}
              onChange={(e) => setDefaultCurrency(e.target.value as PlatformCurrency)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
            >
              <option value="USD">USD ($)</option>
              <option value="EGP">EGP (ج.م)</option>
              <option value="SAR">SAR (ر.س)</option>
              <option value="AED">AED (د.إ)</option>
            </select>
          </div>
        </div>

        {loadingGw ? (
          <div className="text-xs font-mono text-slate-500 py-4">
            {isAr ? 'جاري تحميل إعدادات بوابات الدفع...' : 'Loading gateway configuration...'}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Stripe */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span className="font-display font-semibold text-sm">Stripe Global Cards</span>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!isSuperAdmin}
                    checked={gw.stripeEnabled}
                    onChange={(e) => setGw((prev) => ({ ...prev, stripeEnabled: e.target.checked }))}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>{gw.stripeEnabled ? (isAr ? 'مفعّل' : 'Enabled') : isAr ? 'معطّل' : 'Disabled'}</span>
                </label>
              </div>
              <div className="grid sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Mode</label>
                  <select
                    disabled={!isSuperAdmin}
                    value={gw.stripeMode}
                    onChange={(e) => setGw((prev) => ({ ...prev, stripeMode: e.target.value as 'test' | 'live' }))}
                    className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  >
                    <option value="test">Test / Sandbox</option>
                    <option value="live">Live Production</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] text-slate-500 mb-1">Publishable Key</label>
                  <input
                    type="text"
                    disabled={!isSuperAdmin}
                    value={gw.stripePublishableKey}
                    onChange={(e) => setGw((prev) => ({ ...prev, stripePublishableKey: e.target.value }))}
                    className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  {isAr ? 'المفتاح السري (مرمّز / مرجعي)' : 'Secret Key Reference (Masked)'}
                </label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  value={gw.stripeSecretMasked}
                  onChange={(e) => setGw((prev) => ({ ...prev, stripeSecretMasked: e.target.value }))}
                  className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
              </div>
            </div>

            {/* Paymob (Egypt & MENA) */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span className="font-display font-semibold text-sm">
                    Paymob ({isAr ? 'مصر والشرق الأوسط' : 'Egypt & MENA'})
                  </span>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!isSuperAdmin}
                    checked={gw.paymobEnabled}
                    onChange={(e) => setGw((prev) => ({ ...prev, paymobEnabled: e.target.checked }))}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>{gw.paymobEnabled ? (isAr ? 'مفعّل' : 'Enabled') : isAr ? 'معطّل' : 'Disabled'}</span>
                </label>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Mode</label>
                  <select
                    disabled={!isSuperAdmin}
                    value={gw.paymobMode}
                    onChange={(e) => setGw((prev) => ({ ...prev, paymobMode: e.target.value as 'test' | 'live' }))}
                    className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  >
                    <option value="test">Test</option>
                    <option value="live">Live</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Integration ID</label>
                  <input
                    type="text"
                    disabled={!isSuperAdmin}
                    value={gw.paymobIntegrationId}
                    onChange={(e) => setGw((prev) => ({ ...prev, paymobIntegrationId: e.target.value }))}
                    className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">iFrame ID</label>
                  <input
                    type="text"
                    disabled={!isSuperAdmin}
                    value={gw.paymobIframeId}
                    onChange={(e) => setGw((prev) => ({ ...prev, paymobIframeId: e.target.value }))}
                    className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">API Key Reference</label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  value={gw.paymobApiKeyMasked}
                  onChange={(e) => setGw((prev) => ({ ...prev, paymobApiKeyMasked: e.target.value }))}
                  className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
              </div>
            </div>

            {/* Tap Payments (GCC) */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <span className="font-display font-semibold text-sm">
                    Tap Payments ({isAr ? 'الخليج - مدى / أبل باي' : 'GCC / Mada / Apple Pay'})
                  </span>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!isSuperAdmin}
                    checked={gw.tapEnabled}
                    onChange={(e) => setGw((prev) => ({ ...prev, tapEnabled: e.target.checked }))}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>{gw.tapEnabled ? (isAr ? 'مفعّل' : 'Enabled') : isAr ? 'معطّل' : 'Disabled'}</span>
                </label>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Tap Publishable Key</label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  value={gw.tapPublishableKey}
                  onChange={(e) => setGw((prev) => ({ ...prev, tapPublishableKey: e.target.value }))}
                  className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
              </div>
            </div>

            {/* Corporate Bank Transfer / Net-14 Invoice */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  <span className="font-display font-semibold text-sm">
                    {isAr ? 'التحويل البنكي والفاتورة الآجلة (Net-14)' : 'Corporate Invoice & Bank Wire (Net-14)'}
                  </span>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!isSuperAdmin}
                    checked={gw.bankTransferEnabled}
                    onChange={(e) => setGw((prev) => ({ ...prev, bankTransferEnabled: e.target.checked }))}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>{gw.bankTransferEnabled ? (isAr ? 'مفعّل' : 'Enabled') : isAr ? 'معطّل' : 'Disabled'}</span>
                </label>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  {isAr ? 'تعليمات التحويل البنكي / IBAN' : 'Settlement / IBAN Instructions'}
                </label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  value={gw.bankTransferInstructions}
                  onChange={(e) => setGw((prev) => ({ ...prev, bankTransferInstructions: e.target.value }))}
                  className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
            </div>
          </div>
        )}

        {/* Live Payment Gateway Health & Signed Webhook Tester */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-emerald-500" />
                Live Gateway Connectivity & Signed Webhook Tester
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Verify real key formats, live provider endpoint reachability, and dispatch an HMAC-SHA256 signed webhook test.
              </p>
            </div>
            <button
              type="button"
              disabled={gwTesting}
              onClick={() => void handleRunGatewayDiagnostics()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <Activity className="w-3.5 h-3.5" />
              {gwTesting ? 'Testing Gateways...' : 'Run Live Gateway Check'}
            </button>
          </div>

          {gwDiagnostics.length > 0 && (
            <div className="grid sm:grid-cols-3 gap-2.5">
              {gwDiagnostics.map((d) => (
                <div
                  key={d.provider}
                  className={`p-3 rounded-lg border text-xs ${
                    d.ok
                      ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                      : 'border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                  }`}
                >
                  <div className="flex items-center justify-between font-semibold">
                    <span>{d.provider}</span>
                    <span className="font-mono text-[11px]">{d.latencyMs}ms</span>
                  </div>
                  <p className="text-[11px] mt-1 opacity-90">{d.detail}</p>
                </div>
              ))}
            </div>
          )}

          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="grid sm:grid-cols-12 gap-2 items-center">
              <input
                type="url"
                value={webhookTestUrl}
                onChange={(e) => setWebhookTestUrl(e.target.value)}
                placeholder="https://your-billing-handler.example.com/webhooks/billing"
                className="sm:col-span-6 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
              />
              <input
                type="text"
                value={webhookTestSecret}
                onChange={(e) => setWebhookTestSecret(e.target.value)}
                placeholder="HMAC Signing Secret"
                className="sm:col-span-3 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
              />
              <button
                type="button"
                disabled={webhookTesting || !webhookTestUrl.trim()}
                onClick={() => void handleTestWebhookPing()}
                className="sm:col-span-3 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-40"
              >
                <Send className="w-3.5 h-3.5" />
                {webhookTesting ? 'Sending...' : 'Send Signed Webhook'}
              </button>
            </div>
            {webhookResult && (
              <div className="rounded-md bg-slate-900 text-slate-100 p-2.5 text-[11px] font-mono space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Status:{' '}
                    <strong className={webhookResult.delivered ? 'text-emerald-400' : 'text-rose-400'}>
                      {webhookResult.httpStatus ? `HTTP ${webhookResult.httpStatus}` : 'Network / CORS Error'}
                    </strong>{' '}
                    ({webhookResult.latencyMs}ms)
                  </span>
                  <span className="truncate max-w-xs text-slate-400">{webhookResult.signatureHeader}</span>
                </div>
                <div className="text-slate-300 truncate">{webhookResult.responsePreview}</div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 2. Custom Domains & Subdomain Routing */}
      <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <div className="flex items-center gap-2.5 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div className="w-8 h-8 rounded-md bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
            <Globe2 className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
              {isAr ? 'إعدادات الدومين والنطاقات المخصصة (Domains)' : 'Custom Domains & Subdomain Routing'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isAr
                ? 'عدّل نطاق صفحة الهبوط، بوابة العملاء، ولوحة المالك، مع البريد الرسمي للدعم.'
                : 'Configure primary domains for Landing, Client WMS, Owner Console, and support contact email.'}
            </p>
          </div>
          {isSuperAdmin && (
            <button
              type="button"
              onClick={() => {
                setLandingDomain('gadolyowms.runasp.net');
                setAppDomain('gadolyowms.runasp.net');
                setAdminDomain('gadolyowms.runasp.net/admin');
                if (!supportEmail || supportEmail.includes('gadolyo.com')) {
                  setSupportEmail('support@gadolyowms.runasp.net');
                }
              }}
              className="ml-auto px-3 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 text-xs font-semibold hover:bg-blue-100 dark:hover:bg-blue-900/50 cursor-pointer shrink-0"
            >
              Bind to gadolyowms.runasp.net
            </button>
          )}
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-medium mb-1">
              {isAr ? 'دومين صفحة الهبوط' : 'Landing Domain'}
            </label>
            <input
              type="text"
              required
              minLength={3}
              disabled={!isSuperAdmin}
              value={landingDomain}
              onChange={(e) => setLandingDomain(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">
              {isAr ? 'دومين بوابة العملاء (WMS)' : 'Client App Domain'}
            </label>
            <input
              type="text"
              required
              minLength={3}
              disabled={!isSuperAdmin}
              value={appDomain}
              onChange={(e) => setAppDomain(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">
              {isAr ? 'دومين لوحة المالك' : 'Owner Admin Route / Domain'}
            </label>
            <input
              type="text"
              required
              minLength={3}
              disabled={!isSuperAdmin}
              value={adminDomain}
              onChange={(e) => setAdminDomain(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">
              {isAr ? 'بريد الدعم والفوترة' : 'Support / Billing Email'}
            </label>
            <input
              type="email"
              required
              disabled={!isSuperAdmin}
              value={supportEmail}
              onChange={(e) => setSupportEmail(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
            />
          </div>
        </div>

        <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 grid sm:grid-cols-3 gap-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-slate-500 dark:text-slate-400">Landing Page URL:</div>
              <div className="font-mono text-slate-900 dark:text-white truncate">
                https://{landingDomain.split('/')[0]}/
              </div>
            </div>
            <button
              type="button"
              onClick={() => copyValue('landingUrl', `https://${landingDomain.split('/')[0]}/`)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium cursor-pointer shrink-0"
            >
              {copiedKey === 'landingUrl' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
              {copiedKey === 'landingUrl' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-slate-500 dark:text-slate-400">Owner Portal URL:</div>
              <div className="font-mono text-slate-900 dark:text-white truncate">
                https://{landingDomain.split('/')[0]}/admin
              </div>
            </div>
            <button
              type="button"
              onClick={() => copyValue('ownerUrl', `https://${landingDomain.split('/')[0]}/admin`)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium cursor-pointer shrink-0"
            >
              {copiedKey === 'ownerUrl' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
              {copiedKey === 'ownerUrl' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-slate-500 dark:text-slate-400">Live DNS & TLS Diagnostic:</div>
              <button
                type="button"
                disabled={dnsLoading}
                onClick={() => void handleVerifyDomainsLive()}
                className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
              >
                <Activity className="w-3.5 h-3.5" />
                {dnsLoading ? 'Querying DNS...' : 'Verify Live DNS & HTTPS'}
              </button>
            </div>
          </div>
        </div>

        {dnsResults.length > 0 && (
          <div className="space-y-2 pt-2">
            <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
              Live Google DNS-over-HTTPS Lookup Results
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {dnsResults.map((res) => (
                <div
                  key={res.hostname}
                  className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 font-mono font-semibold">
                    <span className="truncate text-slate-900 dark:text-white">{res.hostname}</span>
                    {res.dnsStatus === 'Resolved' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-rose-500 shrink-0" />
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                    DNS: <strong>{res.dnsStatus}</strong>
                    {res.aRecords.length > 0 ? ` · A: ${res.aRecords.join(', ')}` : ''}
                    {res.cnameRecords.length > 0 ? ` · CNAME: ${res.cnameRecords.join(', ')}` : ''}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    HTTPS: {res.httpReachable ? `Reachable (${res.httpLatencyMs}ms)` : res.httpNote}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 3. Plans Pricing, Quotas, Platform Controls & Custom Add-ons */}
      <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-5">
        <div className="flex items-center gap-2.5 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div className="w-8 h-8 rounded-md bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
            <Settings2 className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
              {isAr ? 'تعديل الباقات، الإضافات، والتحكم في المنصة' : 'Plan Pricing, Quotas, Add-ons & Platform Controls'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isAr
                ? 'عدّل أسعار الباقات الشهرية وحصص الطلبات، أضف مزايا أو إضافات جديدة، وتحكم بفتح التسجيل ووضع الصيانة.'
                : 'Edit monthly prices & order quotas, manage platform add-on perks, toggle self-signup, and post announcements.'}
            </p>
          </div>
        </div>

        {/* Plan Prices & Quotas */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-2.5">
            <div className="font-display font-semibold text-sm">Starter</div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                {isAr ? 'السعر الشهري (USD)' : 'Monthly Price (USD)'}
              </label>
              <input
                type="number"
                min={0}
                required
                disabled={!isSuperAdmin}
                value={starterPriceUsd}
                onChange={(e) => setStarterPriceUsd(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                {isAr ? 'حد الطلبات الشهري' : 'Monthly Order Quota'}
              </label>
              <input
                type="number"
                min={100}
                required
                disabled={!isSuperAdmin}
                value={starterQuota}
                onChange={(e) => setStarterQuota(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-2.5">
            <div className="font-display font-semibold text-sm">Growth</div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                {isAr ? 'السعر الشهري (USD)' : 'Monthly Price (USD)'}
              </label>
              <input
                type="number"
                min={0}
                required
                disabled={!isSuperAdmin}
                value={growthPriceUsd}
                onChange={(e) => setGrowthPriceUsd(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                {isAr ? 'حد الطلبات الشهري' : 'Monthly Order Quota'}
              </label>
              <input
                type="number"
                min={100}
                required
                disabled={!isSuperAdmin}
                value={growthQuota}
                onChange={(e) => setGrowthQuota(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-2.5">
            <div className="font-display font-semibold text-sm">Enterprise</div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                {isAr ? 'السعر الشهري (USD)' : 'Monthly Price (USD)'}
              </label>
              <input
                type="number"
                min={0}
                required
                disabled={!isSuperAdmin}
                value={enterprisePriceUsd}
                onChange={(e) => setEnterprisePriceUsd(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                {isAr ? 'حد الطلبات الشهري' : 'Monthly Order Quota'}
              </label>
              <input
                type="number"
                min={100}
                required
                disabled={!isSuperAdmin}
                value={enterpriseQuota}
                onChange={(e) => setEnterpriseQuota(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono tabular-nums"
              />
            </div>
          </div>
        </div>

        {/* Controls & Announcement */}
        <div className="grid sm:grid-cols-2 gap-4">
          <label className="flex items-start gap-2.5 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 cursor-pointer">
            <input
              type="checkbox"
              disabled={!isSuperAdmin}
              checked={allowSelfSignup}
              onChange={(e) => setAllowSelfSignup(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-blue-600"
            />
            <div className="text-xs">
              <div className="font-semibold text-slate-900 dark:text-white">
                {isAr ? 'السماح بالاشتراك الذاتي من صفحة الهبوط' : 'Allow Self-Service Subscription Checkout'}
              </div>
              <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                {isAr
                  ? 'عند الإيقاف، يتحول نموذج صفحة الهبوط إلى وضع الطلب اليدوي عبر الدعم.'
                  : 'When disabled, new tenant self-checkout on the Landing Page pauses.'}
              </div>
            </div>
          </label>

          <label className="flex items-start gap-2.5 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 cursor-pointer">
            <input
              type="checkbox"
              disabled={!isSuperAdmin}
              checked={maintenanceMode}
              onChange={(e) => setMaintenanceMode(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-amber-600"
            />
            <div className="text-xs">
              <div className="font-semibold text-slate-900 dark:text-white">
                {isAr ? 'تنبيه الصيانة العامة للمنصة' : 'Platform Maintenance Banner Mode'}
              </div>
              <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                {isAr
                  ? 'يعرض إشعار صيانة واضح أعلى صفحة الهبوط للعملاء الجدد.'
                  : 'Displays a live platform maintenance notice across public surfaces.'}
              </div>
            </div>
          </label>
        </div>

        <div>
          <label className="block text-xs font-medium mb-1">
            {isAr ? 'شريط الإعلان أعلى صفحة الهبوط (اختياري)' : 'Global Announcement Bar Text (Optional)'}
          </label>
          <input
            type="text"
            maxLength={240}
            disabled={!isSuperAdmin}
            value={announcementText}
            onChange={(e) => setAnnouncementText(e.target.value)}
            placeholder={
              isAr
                ? 'مثال: خصم 20% للاشتراكات السنوية أو ربط مجاني مع سلة وزد وShopify'
                : 'e.g., Free Salla, Zid & Shopify onboarding included with Growth plans'
            }
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
          />
        </div>

        {/* Custom Platform Add-ons / Features */}
        <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-slate-900 dark:text-white">
              {isAr ? 'إضافات ومزايا المنصة المخصصة (Custom Add-ons)' : 'Platform Plan Add-ons & Perks'}
            </label>
            <span className="text-[11px] font-mono text-slate-400">{customAddons.length} / 12</span>
          </div>

          {isSuperAdmin && (
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={newAddon}
                onChange={(e) => setNewAddon(e.target.value)}
                placeholder={isAr ? 'أضف ميزة أو باقة إضافية (مثل: ربط WhatsApp للإشعارات)...' : 'Add a new perk or module (e.g., Custom ERP EDI Bridge)...'}
                className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              <button
                type="button"
                onClick={handleAddAddon}
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                {isAr ? 'إضافة' : 'Add Item'}
              </button>
            </div>
          )}

          {customAddons.length > 0 && (
            <div className="grid sm:grid-cols-2 gap-2">
              {customAddons.map((addon, idx) => (
                <div
                  key={`${addon}-${idx}`}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs"
                >
                  <span className="truncate text-slate-800 dark:text-slate-200">{addon}</span>
                  {isSuperAdmin && (
                    <button
                      type="button"
                      onClick={() => handleRemoveAddon(idx)}
                      className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                      aria-label="Remove addon"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {isSuperAdmin && (
          <div className="flex justify-end pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              <Save className="w-4 h-4" />
              {saving
                ? isAr
                  ? 'جاري الحفظ والمزامنة...'
                  : 'Saving & Syncing...'
                : isAr
                  ? 'حفظ كل الإعدادات وبوابات الدفع'
                  : 'Save All Settings & Gateways'}
            </button>
          </div>
        )}
      </section>
    </form>
  );
}
