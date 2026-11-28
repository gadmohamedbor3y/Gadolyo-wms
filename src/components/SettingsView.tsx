import { useState, type FormEvent } from 'react';
import { Check, Copy, Download, History, Link2, Pause, Play, Plus, Save, Trash2, Webhook } from 'lucide-react';
import { getCopy } from '../i18n';
import {
  createOrder,
  deleteTenantIntegration,
  saveTenantIntegration,
  toggleTenantIntegration,
  updateTenantSettings,
} from '../services/wmsService';
import type {
  AuditLog,
  IntegrationProvider,
  InventoryItem,
  Language,
  PlatformPublicConfig,
  Tenant,
  TenantIntegration,
  TenantPlan,
  Warehouse,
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
  warehouses: Warehouse[];
  inventory: InventoryItem[];
  publicConfig?: PlatformPublicConfig;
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
                      disabled={intBusy || integ.status !== 'Connected'}
                      onClick={() => void handleSimulateWebhookOrder(integ)}
                      className="px-2.5 py-1.5 rounded-md border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {isAr ? 'محاكاة طلب Webhook' : 'Simulate Webhook Order'}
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

