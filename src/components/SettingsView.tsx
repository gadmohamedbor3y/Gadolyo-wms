import { useState, type FormEvent } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  History,
  KeyRound,
  Link2,
  Pause,
  Play,
  Plus,
  Save,
  Send,
  ShieldAlert,
  Terminal,
  Trash2,
  Webhook,
} from 'lucide-react';
import { getCopy } from '../i18n';
import {
  createOrder,
  createTenantApiKey,
  deleteTenantApiKey,
  deleteTenantIntegration,
  dispatchSignedWebhookTest,
  executeBrandApiRequest,
  saveTenantIntegration,
  toggleTenantApiKeyStatus,
  toggleTenantIntegration,
  updateTenantSettings,
  type BrandApiEndpoint,
} from '../services/wmsService';
import type {
  ApiKeyScope,
  AuditLog,
  IntegrationProvider,
  InventoryItem,
  Language,
  PlatformPublicConfig,
  Tenant,
  TenantApiKey,
  TenantIntegration,
  TenantPlan,
  Warehouse,
  WebhookDispatchDiagnostic,
} from '../types/wms';
import { downloadCsv } from '../utils/exportCsv';
import { StatusIndicator } from './StatusIndicator';

interface SettingsViewProps {
  lang: Language;
  tenant: Tenant;
  actorUid: string;
  actorName: string;
  canOwn: boolean;
  canManage: boolean;
  auditLogs: AuditLog[];
  integrations: TenantIntegration[];
  apiKeys: TenantApiKey[];
  warehouses: Warehouse[];
  inventory: InventoryItem[];
  publicConfig?: PlatformPublicConfig;
}

const ALL_API_SCOPES: Array<{ scope: ApiKeyScope; label: string }> = [
  { scope: 'inventory:read', label: 'inventory:read' },
  { scope: 'inventory:write', label: 'inventory:write' },
  { scope: 'orders:read', label: 'orders:read' },
  { scope: 'orders:write', label: 'orders:write' },
  { scope: 'inbound:write', label: 'inbound:write' },
  { scope: 'webhooks:receive', label: 'webhooks:receive' },
];

function defaultApiPayloadForEndpoint(endpoint: BrandApiEndpoint, whCode: string, sampleSku: string): string {
  switch (endpoint) {
    case 'GET /v1/inventory':
      return '';
    case 'POST /v1/inventory/bulk':
      return JSON.stringify(
        {
          warehouseCode: whCode,
          items: [
            {
              sku: sampleSku || 'GAD-API-101',
              title: 'Brand Synced Item',
              primaryBin: 'A-01-R01',
              location: 'Zone A · Shelf 1',
              onHand: 75,
              reorderPoint: 15,
              unitPrice: 59.0,
            },
          ],
        },
        null,
        2
      );
    case 'POST /v1/orders':
      return JSON.stringify(
        {
          customerName: 'Partner Storefront Order',
          shippingCity: 'Cairo',
          shippingCountry: 'Egypt',
          warehouseCode: whCode,
          sku: sampleSku || 'GAD-AUD-101',
          quantity: 1,
          carrier: 'Aramex',
        },
        null,
        2
      );
    case 'POST /v1/inbound':
      return JSON.stringify(
        {
          fromParty: 'Brand Supplier Co.',
          toParty: 'Cairo Main Hub',
          warehouseCode: whCode,
          expectedDate: new Date().toISOString().slice(0, 10),
          lineItems: [
            {
              sku: sampleSku || 'GAD-AUD-101',
              title: 'Restock Shipment',
              quantity: 40,
              receivedQty: 0,
              targetBin: 'A-01-R01',
            },
          ],
        },
        null,
        2
      );
  }
}

export function SettingsView({
  lang,
  tenant,
  actorUid,
  actorName,
  canOwn,
  canManage,
  auditLogs,
  integrations,
  apiKeys,
  warehouses,
  inventory,
  publicConfig,
}: SettingsViewProps) {
  const t = getCopy(lang);
  const isAr = lang === 'ar';
  const baseDomain = (publicConfig?.landingDomain || 'gadolyowms.runasp.net').split('/')[0];
  const [name, setName] = useState(tenant.name);
  const [plan, setPlan] = useState<TenantPlan>(tenant.plan);
  const [region, setRegion] = useState(tenant.defaultRegion);
  const [quota, setQuota] = useState(tenant.monthlyOrderQuota);
  const [saving, setSaving] = useState(false);
  const [savedNote, setSavedNote] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Storefront integration state
  const [provider, setProvider] = useState<IntegrationProvider>('Shopify');
  const [storeName, setStoreName] = useState('');
  const [storeUrl, setStoreUrl] = useState('');
  const [webhookUrl, setWebhookUrl] = useState(`https://${baseDomain}/webhooks/${tenant.slug}`);
  const [webhookSecret, setWebhookSecret] = useState('');
  const [autoSyncOrders, setAutoSyncOrders] = useState(true);
  const [autoDeductStock, setAutoDeductStock] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [intBusy, setIntBusy] = useState(false);

  // Brand APIs & Access Keys state
  const [apiKeyBrand, setApiKeyBrand] = useState('');
  const [apiKeyName, setApiKeyName] = useState('');
  const [apiKeyCallback, setApiKeyCallback] = useState('');
  const [apiKeyScopes, setApiKeyScopes] = useState<ApiKeyScope[]>([
    'inventory:read',
    'inventory:write',
    'orders:write',
    'inbound:write',
  ]);
  const [issuedRawKey, setIssuedRawKey] = useState<string | null>(null);
  const [apiBusy, setApiBusy] = useState(false);

  // Interactive Brand API Runner state
  const [runnerEndpoint, setRunnerEndpoint] = useState<BrandApiEndpoint>('GET /v1/inventory');
  const [runnerKey, setRunnerKey] = useState('');
  const [runnerBody, setRunnerBody] = useState('');
  const [runnerBusy, setRunnerBusy] = useState(false);
  const [runnerResult, setRunnerResult] = useState<{ status: number; body: Record<string, unknown> } | null>(null);
  const [webhookPingResult, setWebhookPingResult] = useState<WebhookDispatchDiagnostic | null>(null);

  async function handlePingWebhookEndpoint(url: string, secret: string, event: string) {
    setIntBusy(true);
    setErrorMsg('');
    setSavedNote('');
    try {
      const res = await dispatchSignedWebhookTest({
        url,
        secret,
        payload: {
          event,
          tenantId: tenant.tenantId,
          tenantSlug: tenant.slug,
          source: 'gadolyo-wms',
        },
      });
      setWebhookPingResult(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to ping webhook endpoint.');
    } finally {
      setIntBusy(false);
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!canOwn) return;
    setSaving(true);
    setSavedNote('');
    setErrorMsg('');
    try {
      await updateTenantSettings({
        tenantId: tenant.tenantId,
        name,
        plan,
        defaultRegion: region,
        monthlyOrderQuota: quota,
        actorUid,
        actorName,
      });
      setSavedNote(isAr ? 'تم حفظ إعدادات المؤسسة في السحابة.' : 'Workspace settings persisted to Firestore.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddIntegration(e: FormEvent) {
    e.preventDefault();
    if (!canManage || !storeName.trim()) return;
    setIntBusy(true);
    setErrorMsg('');
    setSavedNote('');
    try {
      await saveTenantIntegration({
        tenantId: tenant.tenantId,
        provider,
        storeName: storeName.trim(),
        storeUrl: storeUrl.trim() || `https://${tenant.slug}.myshopify.com`,
        webhookUrl: webhookUrl.trim() || `https://${baseDomain}/webhooks/${tenant.slug}`,
        webhookSecret,
        autoSyncOrders,
        autoDeductStock,
        actorUid,
        actorName,
      });
      setStoreName('');
      setStoreUrl('');
      setWebhookSecret('');
      setSavedNote(isAr ? 'تم ربط المتجر الإلكتروني وتفعيل الـ Webhook.' : 'Storefront integration connected.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save integration.');
    } finally {
      setIntBusy(false);
    }
  }

  async function handleSimulateWebhookOrder(integ: TenantIntegration) {
    const wh = warehouses[0];
    if (!wh) {
      setErrorMsg(isAr ? 'أضف مستودعاً أولاً لاستقبال الطلبات.' : 'Create a warehouse first before syncing orders.');
      return;
    }
    setIntBusy(true);
    setErrorMsg('');
    setSavedNote('');
    try {
      const sampleSku = inventory.find((item) => item.onHand - item.reserved >= 1);
      const lineItems = sampleSku
        ? [
            {
              inventoryItemId: sampleSku.id,
              sku: sampleSku.sku,
              title: sampleSku.title,
              quantity: 1,
              unitPrice: sampleSku.unitPrice,
            },
          ]
        : undefined;
      await createOrder({
        tenantId: tenant.tenantId,
        customerName: `${integ.storeName} Customer`,
        shippingCity: 'Riyadh',
        shippingCountry: 'Saudi Arabia',
        channel: integ.provider === 'Shopify' ? 'Shopify' : 'API Webhook',
        warehouseId: wh.id,
        warehouseCode: wh.code,
        priority: 'Express',
        carrier: 'Aramex',
        itemsSummary: sampleSku ? `1x ${sampleSku.sku}` : `${integ.provider} Sync Order`,
        lineItems,
        inventory,
        totalUnits: 1,
        totalValue: sampleSku ? sampleSku.unitPrice : 149,
        actorUid,
        actorName,
      });
      setSavedNote(
        isAr
          ? `تمت محاكاة مزامنة طلب حقيقي من ${integ.storeName} في قائمة الطلبات.`
          : `Synced live order from ${integ.storeName} into Orders & Fulfillment.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not simulate webhook order.');
    } finally {
      setIntBusy(false);
    }
  }

  function handleCopySecret(id: string, secret: string) {
    void navigator.clipboard?.writeText(secret).then(() => {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
    });
  }

  function handleExportAuditCsv() {
    downloadCsv(
      `gadolyo-audit-log-${tenant.slug}.csv`,
      ['Event', 'Entity Type', 'Entity', 'Actor', 'Details'],
      auditLogs.map((log) => [log.actionType, log.entityType, log.entityLabel, log.actorName, log.details])
    );
  }

  function toggleScopeSelection(scope: ApiKeyScope) {
    setApiKeyScopes((prev) =>
      prev.includes(scope) ? (prev.length > 1 ? prev.filter((s) => s !== scope) : prev) : [...prev, scope]
    );
  }

  async function handleCreateApiKey(e: FormEvent) {
    e.preventDefault();
    if (!canManage || !apiKeyBrand.trim() || !apiKeyName.trim()) return;
    setApiBusy(true);
    setErrorMsg('');
    setSavedNote('');
    try {
      const { rawKey } = await createTenantApiKey({
        tenantId: tenant.tenantId,
        brandName: apiKeyBrand.trim(),
        name: apiKeyName.trim(),
        scopes: apiKeyScopes,
        webhookCallbackUrl: apiKeyCallback.trim() || undefined,
        actorUid,
        actorName,
      });
      setIssuedRawKey(rawKey);
      setRunnerKey(rawKey);
      setApiKeyBrand('');
      setApiKeyName('');
      setApiKeyCallback('');
      setSavedNote('Brand API key created. Copy the secret key now — only its SHA-256 hash is stored.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create Brand API key.');
    } finally {
      setApiBusy(false);
    }
  }

  async function handleRunBrandApi(e: FormEvent) {
    e.preventDefault();
    setRunnerBusy(true);
    setErrorMsg('');
    try {
      const res = await executeBrandApiRequest({
        tenantId: tenant.tenantId,
        rawApiKey: runnerKey,
        endpoint: runnerEndpoint,
        bodyJson: runnerBody,
        apiKeys,
        inventory,
        warehouses,
        actorUid,
        actorName,
      });
      setRunnerResult(res);
    } catch (err) {
      setRunnerResult({
        status: 500,
        body: { error: 'Execution Error', message: err instanceof Error ? err.message : 'Request failed' },
      });
    } finally {
      setRunnerBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
        <div>
          <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
            {isAr ? 'إعدادات المستأجر والاشتراك السحابي' : 'Tenant Workspace Configuration'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Tenant ID: <span className="font-mono">{tenant.tenantId}</span> · Slug:{' '}
            <span className="font-mono">{tenant.slug}</span>
          </p>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
            {errorMsg}
          </div>
        )}
        {savedNote && (
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
            {savedNote}
          </div>
        )}

        <form onSubmit={handleSave} className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium mb-1">{isAr ? 'اسم المؤسسة' : 'Organization Name'}</label>
            <input
              type="text"
              disabled={!canOwn}
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">{isAr ? 'باقة الاشتراك' : 'Subscription Tier'}</label>
            <select
              disabled={!canOwn}
              value={plan}
              onChange={(e) => setPlan(e.target.value as TenantPlan)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs disabled:opacity-60"
            >
              <option value="Starter">Starter</option>
              <option value="Growth">Growth</option>
              <option value="Enterprise">Enterprise</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">{isAr ? 'النطاق الإقليمي الأساسي' : 'Primary Region'}</label>
            <input
              type="text"
              disabled={!canOwn}
              required
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">{isAr ? 'حصة الطلبات الشهرية' : 'Monthly Order Quota'}</label>
            <input
              type="number"
              disabled={!canOwn}
              min={100}
              required
              value={quota}
              onChange={(e) => setQuota(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums disabled:opacity-60"
            />
          </div>
          {canOwn && (
            <div className="sm:col-span-2 flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                {t.saveChanges}
              </button>
            </div>
          )}
        </form>
      </div>

      {/* Storefront Integrations & Webhooks */}
      {canManage && (
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Webhook className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <div>
                <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                  {isAr ? 'ربط المتاجر الإلكترونية و الـ Webhooks' : 'Storefront Integrations & Webhooks'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isAr
                    ? 'اربط Shopify أو Salla أو Zid أو WooCommerce لمزامنة الطلبات وخصم المخزون تلقائياً.'
                    : 'Connect Shopify, Salla, Zid, WooCommerce, or custom API webhooks for live order sync.'}
                </p>
              </div>
            </div>
            <span className="font-mono text-xs tabular-nums text-slate-500">{integrations.length} connected</span>
          </div>

          <form
            onSubmit={handleAddIntegration}
            className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 grid sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end"
          >
            <div>
              <label className="block text-[11px] font-medium mb-1">{isAr ? 'المنصة' : 'Provider'}</label>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as IntegrationProvider)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              >
                <option value="Shopify">Shopify</option>
                <option value="Salla">Salla (سلة)</option>
                <option value="Zid">Zid (زد)</option>
                <option value="WooCommerce">WooCommerce</option>
                <option value="Custom Webhook">Custom Webhook</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium mb-1">{isAr ? 'اسم المتجر' : 'Store Name'}</label>
              <input
                type="text"
                required
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                placeholder="Gadolyo Store MENA"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium mb-1">{isAr ? 'رابط المتجر' : 'Store URL'}</label>
              <input
                type="text"
                value={storeUrl}
                onChange={(e) => setStoreUrl(e.target.value)}
                placeholder="https://store.example.com"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium mb-1">
                {isAr ? 'مفتاح Webhook السري' : 'Webhook Secret (optional)'}
              </label>
              <input
                type="text"
                value={webhookSecret}
                onChange={(e) => setWebhookSecret(e.target.value)}
                placeholder="Auto-generated if blank"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap items-center gap-4 text-xs">
              <div className="flex-1 min-w-[200px]">
                <label className="block text-[11px] font-medium mb-1">Webhook Endpoint</label>
                <input
                  type="text"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                />
              </div>
              <label className="inline-flex items-center gap-1.5 pt-4 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoSyncOrders}
                  onChange={(e) => setAutoSyncOrders(e.target.checked)}
                />
                <span>{isAr ? 'مزامنة الطلبات تلقائياً' : 'Auto-sync Orders'}</span>
              </label>
              <label className="inline-flex items-center gap-1.5 pt-4 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoDeductStock}
                  onChange={(e) => setAutoDeductStock(e.target.checked)}
                />
                <span>{isAr ? 'حجز/خصم المخزون' : 'Auto-reserve Stock'}</span>
              </label>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={intBusy}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <Plus className="w-3.5 h-3.5" />
                {isAr ? 'ربط المتجر' : 'Connect Store'}
              </button>
            </div>
          </form>

          {integrations.length > 0 && (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              {integrations.map((integ) => (
                <div
                  key={integ.id}
                  className="p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs bg-white dark:bg-slate-900"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                      <span className="font-semibold text-slate-900 dark:text-white">{integ.storeName}</span>
                      <span className="font-mono text-[11px] text-slate-500">· {integ.provider}</span>
                      <StatusIndicator
                        label={integ.status}
                        tone={integ.status === 'Connected' ? 'emerald' : 'amber'}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      <span className="truncate">{integ.webhookUrl}</span>
                      <button
                        type="button"
                        onClick={() => handleCopySecret(integ.id, integ.webhookSecret)}
                        className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        {copiedId === integ.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedId === integ.id ? (isAr ? 'تم النسخ' : 'Copied') : 'Secret'}</span>
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={intBusy || !integ.webhookUrl.startsWith('http')}
                      onClick={() => void handlePingWebhookEndpoint(integ.webhookUrl, integ.webhookSecret, 'wms.storefront.ping')}
                      className="px-2.5 py-1.5 rounded-md border border-indigo-200 dark:border-indigo-900 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                    >
                      Ping Live URL
                    </button>
                    <button
                      type="button"
                      disabled={intBusy || integ.status !== 'Connected'}
                      onClick={() => void handleSimulateWebhookOrder(integ)}
                      className="px-2.5 py-1.5 rounded-md border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {isAr ? 'محاكاة طلب Webhook' : 'Ingest Test Order'}
                    </button>
                    <button
                      type="button"
                      disabled={intBusy}
                      onClick={() =>
                        void toggleTenantIntegration({
                          tenantId: tenant.tenantId,
                          integration: integ,
                          actorUid,
                          actorName,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {integ.status === 'Connected' ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                      {integ.status === 'Connected' ? (isAr ? 'إيقاف' : 'Pause') : isAr ? 'تشغيل' : 'Resume'}
                    </button>
                    <button
                      type="button"
                      disabled={intBusy}
                      onClick={() =>
                        void deleteTenantIntegration({
                          tenantId: tenant.tenantId,
                          integration: integ,
                          actorUid,
                          actorName,
                        })
                      }
                      aria-label="Delete integration"
                      className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {webhookPingResult && (
            <div className="rounded-lg bg-slate-950 text-slate-100 p-3 text-[11px] font-mono space-y-1 border border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  POST {webhookPingResult.url} →{' '}
                  <strong className={webhookPingResult.delivered ? 'text-emerald-400' : 'text-rose-400'}>
                    {webhookPingResult.httpStatus ? `HTTP ${webhookPingResult.httpStatus}` : 'Network / CORS Error'}
                  </strong>{' '}
                  ({webhookPingResult.latencyMs}ms)
                </span>
                <span className="text-slate-400 truncate max-w-xs">{webhookPingResult.signatureHeader}</span>
              </div>
              <div className="text-slate-300 truncate">{webhookPingResult.responsePreview}</div>
            </div>
          )}
        </div>
      )}

      {/* Brand APIs & Access Keys */}
      {canManage && (
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <div>
                <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                  Brand APIs & Access Keys
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Issue scoped API keys so external brands, ERPs, and storefronts can integrate directly with your WMS.
                </p>
              </div>
            </div>
            <span className="font-mono text-xs tabular-nums text-slate-500">{apiKeys.length} keys issued</span>
          </div>

          {issuedRawKey && (
            <div className="p-4 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>Copy this Brand API secret now — it will never be displayed again</span>
                </div>
                <button
                  type="button"
                  onClick={() => setIssuedRawKey(null)}
                  className="text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <code className="flex-1 min-w-[220px] px-3 py-2 rounded bg-white dark:bg-slate-950 border border-amber-200 dark:border-amber-900 text-xs font-mono text-slate-900 dark:text-white break-all">
                  {issuedRawKey}
                </code>
                <button
                  type="button"
                  onClick={() => handleCopySecret('issued-raw-key', issuedRawKey)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
                >
                  {copiedId === 'issued-raw-key' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedId === 'issued-raw-key' ? 'Copied' : 'Copy Secret'}
                </button>
              </div>
            </div>
          )}

          {/* Issue New Brand API Key Form */}
          <form
            onSubmit={handleCreateApiKey}
            className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-3"
          >
            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium mb-1">Brand / Partner Name</label>
                <input
                  type="text"
                  required
                  value={apiKeyBrand}
                  onChange={(e) => setApiKeyBrand(e.target.value)}
                  placeholder="e.g. Nike MENA / Noon Brand"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium mb-1">Key Label</label>
                <input
                  type="text"
                  required
                  value={apiKeyName}
                  onChange={(e) => setApiKeyName(e.target.value)}
                  placeholder="e.g. ERP Production Connector"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium mb-1">Brand Webhook Callback (Optional)</label>
                <input
                  type="url"
                  value={apiKeyCallback}
                  onChange={(e) => setApiKeyCallback(e.target.value)}
                  placeholder="https://brand-erp.com/wms-events"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Scopes:</span>
                {ALL_API_SCOPES.map(({ scope, label }) => {
                  const checked = apiKeyScopes.includes(scope);
                  return (
                    <label
                      key={scope}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-mono cursor-pointer ${
                        checked
                          ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-300 dark:border-blue-800 text-blue-800 dark:text-blue-200'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleScopeSelection(scope)}
                        className="sr-only"
                      />
                      <span>{label}</span>
                    </label>
                  );
                })}
              </div>

              <button
                type="submit"
                disabled={apiBusy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <Plus className="w-3.5 h-3.5" />
                Issue Brand API Key
              </button>
            </div>
          </form>

          {/* Existing Issued Brand API Keys List */}
          {apiKeys.length > 0 && (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              {apiKeys.map((k) => (
                <div
                  key={k.id}
                  className="p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs bg-white dark:bg-slate-900"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">{k.brandName}</span>
                      <span className="text-slate-500 dark:text-slate-400">· {k.name}</span>
                      <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                        {k.keyPrefix}••••••••
                      </code>
                      <StatusIndicator
                        label={k.status}
                        tone={k.status === 'Active' ? 'emerald' : 'rose'}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {k.scopes.map((sc) => (
                        <span
                          key={sc}
                          className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[10px] text-slate-600 dark:text-slate-300"
                        >
                          {sc}
                        </span>
                      ))}
                      {k.webhookCallbackUrl && (
                        <span className="text-[11px] font-mono text-blue-600 dark:text-blue-400 ms-1 truncate">
                          ↳ {k.webhookCallbackUrl}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={apiBusy}
                      onClick={() =>
                        void toggleTenantApiKeyStatus({
                          tenantId: tenant.tenantId,
                          apiKey: k,
                          actorUid,
                          actorName,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {k.status === 'Active' ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                      {k.status === 'Active' ? 'Revoke' : 'Reactivate'}
                    </button>
                    <button
                      type="button"
                      disabled={apiBusy}
                      onClick={() =>
                        void deleteTenantApiKey({
                          tenantId: tenant.tenantId,
                          apiKey: k,
                          actorUid,
                          actorName,
                        })
                      }
                      aria-label="Delete API key"
                      className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Brand API Docs & Live Sandbox Runner */}
          <div className="grid lg:grid-cols-2 gap-4">
            {/* Copyable Integration Snippets */}
            <div className="p-4 rounded-lg bg-slate-950 text-slate-100 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Code2 className="w-4 h-4 text-blue-400" />
                  <span>REST API Quickstart ({baseDomain})</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    handleCopySecret(
                      'curl-snippet',
                      `curl -X POST "https://${baseDomain}/api/v1/orders" \\\n  -H "Authorization: Bearer YOUR_GDL_LIVE_KEY" \\\n  -H "X-Tenant-ID: ${tenant.tenantId}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"customerName":"Brand Order","warehouseCode":"${warehouses[0]?.code || 'US-EAST-1'}","sku":"${inventory[0]?.sku || 'GAD-AUD-101'}","quantity":1}'`
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-mono text-slate-200 cursor-pointer"
                >
                  {copiedId === 'curl-snippet' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  {copiedId === 'curl-snippet' ? 'Copied' : 'Copy cURL'}
                </button>
              </div>
              <pre className="text-[11px] font-mono text-slate-300 overflow-x-auto leading-relaxed">
{`Base URL: https://${baseDomain}/api/v1
Headers:
  Authorization: Bearer <gdl_live_...>
  X-Tenant-ID: ${tenant.tenantId}

Endpoints:
  GET  /v1/inventory       (inventory:read)
  POST /v1/inventory/bulk  (inventory:write)
  POST /v1/orders          (orders:write)
  POST /v1/inbound         (inbound:write)`}
              </pre>
            </div>

            {/* Interactive Live Brand API Runner */}
            <form
              onSubmit={handleRunBrandApi}
              className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                  <Terminal className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>Live Brand API Sandbox Runner</span>
                </div>
                <button
                  type="submit"
                  disabled={runnerBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-3 h-3" />
                  Run Request
                </button>
              </div>

              <div className="grid sm:grid-cols-2 gap-2">
                <select
                  value={runnerEndpoint}
                  onChange={(e) => {
                    const ep = e.target.value as BrandApiEndpoint;
                    setRunnerEndpoint(ep);
                    setRunnerBody(
                      defaultApiPayloadForEndpoint(
                        ep,
                        warehouses[0]?.code || 'US-EAST-1',
                        inventory[0]?.sku || 'GAD-AUD-101'
                      )
                    );
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                >
                  <option value="GET /v1/inventory">GET /v1/inventory</option>
                  <option value="POST /v1/inventory/bulk">POST /v1/inventory/bulk</option>
                  <option value="POST /v1/orders">POST /v1/orders</option>
                  <option value="POST /v1/inbound">POST /v1/inbound</option>
                </select>
                <input
                  type="text"
                  required
                  value={runnerKey}
                  onChange={(e) => setRunnerKey(e.target.value)}
                  placeholder="Paste gdl_live_... secret key"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
              </div>

              {runnerEndpoint !== 'GET /v1/inventory' && (
                <textarea
                  rows={4}
                  value={runnerBody}
                  onChange={(e) => setRunnerBody(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-mono"
                />
              )}

              {runnerResult && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 p-2.5 space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-mono">
                    <span>Response Status</span>
                    <span
                      className={`px-1.5 py-0.5 rounded font-semibold ${
                        runnerResult.status >= 200 && runnerResult.status < 300
                          ? 'bg-emerald-900/70 text-emerald-300'
                          : 'bg-rose-900/70 text-rose-300'
                      }`}
                    >
                      HTTP {runnerResult.status}
                    </span>
                  </div>
                  <pre className="text-[11px] font-mono text-slate-300 max-h-36 overflow-auto">
                    {JSON.stringify(runnerResult.body, null, 2)}
                  </pre>
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* Immutable Audit Trail */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-slate-400" />
            <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
              {isAr ? 'سجل التدقيق غير القابل للتعديل (Audit Log)' : 'Immutable Tenant Audit Ledger'}
            </h3>
          </div>
          <div className="flex items-center gap-3">
            <span className="font-mono text-xs tabular-nums text-slate-500">{auditLogs.length} events</span>
            <button
              type="button"
              onClick={handleExportAuditCsv}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {isAr ? 'تصدير CSV' : 'Export CSV'}
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 text-start">Event</th>
                <th className="py-3 px-4 text-start">Entity</th>
                <th className="py-3 px-4 text-start">Actor</th>
                <th className="py-3 px-4 text-start">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="py-3 px-4 font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {log.actionType}
                  </td>
                  <td className="py-3 px-4">
                    <span className="font-mono text-[11px] text-slate-500">{log.entityType}:</span>{' '}
                    <span className="font-medium text-slate-900 dark:text-white">{log.entityLabel}</span>
                  </td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{log.actorName}</td>
                  <td className="py-3 px-4 text-slate-500 dark:text-slate-400">{log.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

