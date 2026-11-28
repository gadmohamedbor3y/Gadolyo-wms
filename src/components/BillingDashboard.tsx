import { useMemo, useState, type FormEvent } from 'react';
import {
  ArrowUpRight,
  Building2,
  CheckCircle2,
  CreditCard,
  DollarSign,
  Download,
  FilePlus2,
  Receipt,
  RefreshCw,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  DEFAULT_PUBLIC_CONFIG,
  generateBillingCycleInvoices,
  issuePlatformInvoice,
  updatePlatformInvoiceStatus,
  deletePlatformInvoice,
  updateTenantPlanAndQuota,
} from '../services/wmsService';
import {
  PLAN_MONTHLY_PRICE_USD,
  type InvoiceStatus,
  type Language,
  type PlatformAdminRole,
  type PlatformInvoice,
  type PlatformPublicConfig,
  type Tenant,
  type TenantPlan,
} from '../types/wms';
import { downloadCsv } from '../utils/exportCsv';
import { StatusIndicator } from './StatusIndicator';

interface BillingDashboardProps {
  lang: Language;
  actorUid: string;
  isSuperAdmin: boolean;
  adminRole: PlatformAdminRole;
  allTenants: Tenant[];
  platformInvoices: PlatformInvoice[];
  publicConfig?: PlatformPublicConfig;
  searchQuery: string;
  onInspectTenant: (tenantId: string) => void;
}

interface MrrTrendPoint {
  periodKey: string;
  label: string;
  fullLabel: string;
  mrr: number;
  arr: number;
  activeTenants: number;
  collected: number;
}

function currentBillingPeriod(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function defaultDueDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 14);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function extractDate(ts: { toDate?: () => Date } | null | undefined): Date | null {
  if (!ts || typeof ts.toDate !== 'function') return null;
  return ts.toDate();
}

export function BillingDashboard({
  lang,
  actorUid,
  isSuperAdmin,
  adminRole,
  allTenants,
  platformInvoices,
  publicConfig = DEFAULT_PUBLIC_CONFIG,
  searchQuery,
  onInspectTenant,
}: BillingDashboardProps) {
  const canManageBilling = adminRole === 'super_admin' || adminRole === 'operations_admin';
  const [trendMonths, setTrendMonths] = useState<6 | 12>(6);
  const [planFilter, setPlanFilter] = useState<'ALL' | TenantPlan>('ALL');
  const [invoiceFilter, setInvoiceFilter] = useState<'OPEN' | 'ALL' | 'Paid' | 'Void'>('OPEN');
  const [showIssueForm, setShowIssueForm] = useState(false);

  const [selectedTenantId, setSelectedTenantId] = useState<string>(allTenants[0]?.tenantId || '');
  const [billingPeriod, setBillingPeriod] = useState<string>(currentBillingPeriod);
  const [dueDate, setDueDate] = useState<string>(defaultDueDate);
  const [customAmount, setCustomAmount] = useState<string>('');
  const [initialStatus, setInitialStatus] = useState<InvoiceStatus>('Pending');

  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const planPrices = useMemo<Record<TenantPlan, number>>(
    () => ({
      Starter: Number.isFinite(publicConfig.starterPriceUsd)
        ? publicConfig.starterPriceUsd
        : PLAN_MONTHLY_PRICE_USD.Starter,
      Growth: Number.isFinite(publicConfig.growthPriceUsd)
        ? publicConfig.growthPriceUsd
        : PLAN_MONTHLY_PRICE_USD.Growth,
      Enterprise: Number.isFinite(publicConfig.enterprisePriceUsd)
        ? publicConfig.enterprisePriceUsd
        : PLAN_MONTHLY_PRICE_USD.Enterprise,
    }),
    [publicConfig.starterPriceUsd, publicConfig.growthPriceUsd, publicConfig.enterprisePriceUsd]
  );

  const planQuotas = useMemo<Record<TenantPlan, number>>(
    () => ({
      Starter: Number(publicConfig.starterQuota) || 2500,
      Growth: Number(publicConfig.growthQuota) || 25000,
      Enterprise: Number(publicConfig.enterpriseQuota) || 250000,
    }),
    [publicConfig.starterQuota, publicConfig.growthQuota, publicConfig.enterpriseQuota]
  );

  const activeTenants = useMemo(
    () => allTenants.filter((t) => t.status === 'Active'),
    [allTenants]
  );

  const activeMrr = useMemo(
    () => activeTenants.reduce((sum, t) => sum + planPrices[t.plan], 0),
    [activeTenants, planPrices]
  );
  const suspendedMrr = useMemo(
    () =>
      allTenants
        .filter((t) => t.status === 'Suspended')
        .reduce((sum, t) => sum + planPrices[t.plan], 0),
    [allTenants, planPrices]
  );
  const arr = activeMrr * 12;

  const openInvoices = useMemo(
    () => platformInvoices.filter((inv) => inv.status === 'Pending' || inv.status === 'Overdue'),
    [platformInvoices]
  );
  const overdueInvoices = useMemo(
    () => platformInvoices.filter((inv) => inv.status === 'Overdue'),
    [platformInvoices]
  );
  const paidInvoices = useMemo(
    () => platformInvoices.filter((inv) => inv.status === 'Paid'),
    [platformInvoices]
  );

  const pendingAmountUsd = useMemo(
    () => openInvoices.reduce((sum, inv) => sum + (Number(inv.amountUsd) || 0), 0),
    [openInvoices]
  );
  const collectedUsd = useMemo(
    () => paidInvoices.reduce((sum, inv) => sum + (Number(inv.amountUsd) || 0), 0),
    [paidInvoices]
  );
  const totalBillableUsd = collectedUsd + pendingAmountUsd;
  const collectionRatePct =
    totalBillableUsd > 0 ? Math.round((collectedUsd / totalBillableUsd) * 100) : 100;

  // Compute MRR & Collected trends across last 6 or 12 months from tenant creation & paid invoices
  const mrrSeries = useMemo(() => {
    const now = new Date();
    const locale = lang === 'ar' ? 'ar-EG' : 'en-US';
    const shortFmt = new Intl.DateTimeFormat(locale, { month: 'short' });
    const fullFmt = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long' });

    const points: MrrTrendPoint[] = [];
    for (let offset = trendMonths - 1; offset >= 0; offset -= 1) {
      const monthDate = new Date(now.getFullYear(), now.getMonth() - offset, 1);
      const monthEnd = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0, 23, 59, 59, 999);
      const periodKey = `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, '0')}`;

      const tenantsActiveAtMonth = allTenants.filter((t) => {
        if (t.status !== 'Active') return false;
        const created = extractDate(t.createdAt);
        if (!created) return offset === 0;
        return created.getTime() <= monthEnd.getTime();
      });

      const monthMrr = tenantsActiveAtMonth.reduce((sum, t) => sum + planPrices[t.plan], 0);
      const monthCollected = platformInvoices
        .filter((inv) => inv.status === 'Paid' && inv.billingPeriod === periodKey)
        .reduce((sum, inv) => sum + (Number(inv.amountUsd) || 0), 0);

      points.push({
        periodKey,
        label: shortFmt.format(monthDate),
        fullLabel: fullFmt.format(monthDate),
        mrr: monthMrr,
        arr: monthMrr * 12,
        activeTenants: tenantsActiveAtMonth.length,
        collected: monthCollected,
      });
    }

    return points;
  }, [allTenants, platformInvoices, trendMonths, lang, planPrices]);

  // Tier breakdown
  const tierStats = useMemo(() => {
    const plans: TenantPlan[] = ['Enterprise', 'Growth', 'Starter'];
    return plans.map((plan) => {
      const activeInPlan = activeTenants.filter((t) => t.plan === plan);
      const totalInPlan = allTenants.filter((t) => t.plan === plan).length;
      const mrr = activeInPlan.length * planPrices[plan];
      const sharePct = activeMrr > 0 ? Math.round((mrr / activeMrr) * 100) : 0;
      return {
        plan,
        price: planPrices[plan],
        activeCount: activeInPlan.length,
        totalCount: totalInPlan,
        mrr,
        sharePct,
      };
    });
  }, [activeTenants, allTenants, activeMrr, planPrices]);

  // Pending invoice summaries grouped by tenant
  const pendingByTenant = useMemo(() => {
    const map = new Map<string, { amount: number; count: number; overdueCount: number }>();
    for (const inv of openInvoices) {
      const prev = map.get(inv.tenantId) ?? { amount: 0, count: 0, overdueCount: 0 };
      map.set(inv.tenantId, {
        amount: prev.amount + (Number(inv.amountUsd) || 0),
        count: prev.count + 1,
        overdueCount: prev.overdueCount + (inv.status === 'Overdue' ? 1 : 0),
      });
    }
    return map;
  }, [openInvoices]);

  const q = searchQuery.trim().toLowerCase();

  const filteredSubscriptions = useMemo(() => {
    return allTenants.filter((t) => {
      const matchesPlan = planFilter === 'ALL' || t.plan === planFilter;
      const matchesQuery =
        !q ||
        t.name.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q) ||
        t.tenantId.toLowerCase().includes(q) ||
        t.plan.toLowerCase().includes(q);
      return matchesPlan && matchesQuery;
    });
  }, [allTenants, planFilter, q]);

  const filteredInvoices = useMemo(() => {
    return platformInvoices.filter((inv) => {
      const matchesTab =
        invoiceFilter === 'ALL'
          ? true
          : invoiceFilter === 'OPEN'
            ? inv.status === 'Pending' || inv.status === 'Overdue'
            : inv.status === invoiceFilter;
      const matchesQuery =
        !q ||
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.tenantName.toLowerCase().includes(q) ||
        inv.billingPeriod.toLowerCase().includes(q);
      return matchesTab && matchesQuery;
    });
  }, [platformInvoices, invoiceFilter, q]);

  const resolvedFormTenant =
    allTenants.find((t) => t.tenantId === selectedTenantId) || allTenants[0] || null;

  async function handleGenerateCycle() {
    if (!canManageBilling) return;
    setBusyId('generate_cycle');
    setErrorMsg('');
    setFeedbackMsg('');
    try {
      const period = currentBillingPeriod();
      const count = await generateBillingCycleInvoices({
        tenants: allTenants,
        existingInvoices: platformInvoices,
        billingPeriod: period,
        dueDate: defaultDueDate(),
        issuedByUid: actorUid,
        planPrices,
      });
      setFeedbackMsg(
        count > 0
          ? lang === 'ar'
            ? `تم إصدار ${count} فاتورة لدورة ${period}.`
            : `Issued ${count} subscription invoice${count === 1 ? '' : 's'} for ${period}.`
          : lang === 'ar'
            ? `جميع الشركات النشطة لديها فواتير لدورة ${period} بالفعل.`
            : `All active tenants already have an invoice for ${period}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate billing cycle invoices.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleIssueCustomInvoice(e: FormEvent) {
    e.preventDefault();
    if (!canManageBilling || !resolvedFormTenant) return;
    setBusyId('issue_custom');
    setErrorMsg('');
    setFeedbackMsg('');
    try {
      const parsedAmount = customAmount.trim()
        ? Number(customAmount)
        : planPrices[resolvedFormTenant.plan];
      await issuePlatformInvoice({
        tenant: resolvedFormTenant,
        billingPeriod: billingPeriod || currentBillingPeriod(),
        amountUsd: Number.isFinite(parsedAmount) ? parsedAmount : planPrices[resolvedFormTenant.plan],
        dueDate: dueDate || defaultDueDate(),
        issuedByUid: actorUid,
        status: initialStatus,
      });
      setShowIssueForm(false);
      setCustomAmount('');
      setFeedbackMsg(
        lang === 'ar'
          ? `تم إصدار فاتورة جديدة للشركة (${resolvedFormTenant.name}).`
          : `Issued invoice for ${resolvedFormTenant.name}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to issue invoice.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleQuickBillTenant(tenant: Tenant) {
    if (!canManageBilling) return;
    setBusyId(`bill_${tenant.tenantId}`);
    setErrorMsg('');
    setFeedbackMsg('');
    try {
      const period = currentBillingPeriod();
      const amount = planPrices[tenant.plan];
      await issuePlatformInvoice({
        tenant,
        billingPeriod: period,
        amountUsd: amount,
        dueDate: defaultDueDate(),
        issuedByUid: actorUid,
        status: 'Pending',
      });
      setFeedbackMsg(
        lang === 'ar'
          ? `تم إصدار فاتورة بقيمة $${amount} لشركة ${tenant.name}.`
          : `Created $${amount} pending invoice for ${tenant.name}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to issue invoice for tenant.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleUpdateInvoiceStatus(invoiceId: string, status: InvoiceStatus) {
    if (!canManageBilling) return;
    setBusyId(invoiceId);
    setErrorMsg('');
    setFeedbackMsg('');
    try {
      await updatePlatformInvoiceStatus({ invoiceId, status });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update invoice status.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteInvoice(invoiceId: string) {
    if (!isSuperAdmin) return;
    setBusyId(invoiceId);
    setErrorMsg('');
    try {
      await deletePlatformInvoice(invoiceId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete invoice.');
    } finally {
      setBusyId(null);
    }
  }

  async function handlePlanUpgrade(tenant: Tenant, nextPlan: TenantPlan) {
    if (!canManageBilling) return;
    setBusyId(`plan_${tenant.tenantId}`);
    setErrorMsg('');
    try {
      await updateTenantPlanAndQuota({
        tenantId: tenant.tenantId,
        plan: nextPlan,
        monthlyOrderQuota: planQuotas[nextPlan],
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update subscription plan.');
    } finally {
      setBusyId(null);
    }
  }

  function handleExportInvoicesCsv() {
    downloadCsv(
      `gadolyo-invoices-${currentBillingPeriod()}`,
      ['Invoice #', 'Organization', 'Tenant ID', 'Plan', 'Billing Email', 'Period', 'Due Date', 'Amount USD', 'Status', 'Payment Method'],
      filteredInvoices.map((inv) => [
        inv.invoiceNumber,
        inv.tenantName,
        inv.tenantId,
        inv.plan,
        inv.billingEmail || '',
        inv.billingPeriod,
        inv.dueDate,
        inv.amountUsd,
        inv.status,
        inv.paymentMethod || '',
      ])
    );
  }

  function handleExportSubscriptionsCsv() {
    downloadCsv(
      `gadolyo-subscriptions-${currentBillingPeriod()}`,
      ['Organization', 'Slug', 'Tenant ID', 'Region', 'Plan', 'Monthly MRR USD', 'Order Quota', 'Pending Balance USD', 'Status'],
      filteredSubscriptions.map((t) => {
        const pending = pendingByTenant.get(t.tenantId);
        return [
          t.name,
          t.slug,
          t.tenantId,
          t.defaultRegion,
          t.plan,
          t.status === 'Active' ? planPrices[t.plan] : 0,
          t.monthlyOrderQuota,
          pending?.amount ?? 0,
          t.status,
        ];
      })
    );
  }

  const kpis = [
    {
      label: lang === 'ar' ? 'الإيراد الشهري المتكرر (MRR)' : 'Monthly Recurring Revenue',
      value: `$${activeMrr.toLocaleString()}`,
      sub:
        lang === 'ar'
          ? `السنوي (ARR) $${arr.toLocaleString()} · متوقف $${suspendedMrr.toLocaleString()}`
          : `ARR $${arr.toLocaleString()} · $${suspendedMrr.toLocaleString()} paused`,
      icon: DollarSign,
    },
    {
      label: lang === 'ar' ? 'الاشتراكات النشطة' : 'Active Subscriptions',
      value: activeTenants.length.toLocaleString(),
      sub: `${allTenants.length} ${lang === 'ar' ? 'إجمالي الشركات' : 'total provisioned tenants'}`,
      icon: Building2,
    },
    {
      label: lang === 'ar' ? 'ملخص الفواتير المعلقة' : 'Pending Invoices Total',
      value: `$${pendingAmountUsd.toLocaleString()}`,
      sub:
        lang === 'ar'
          ? `${openInvoices.length} معلقة · ${overdueInvoices.length} متأخرة`
          : `${openInvoices.length} open · ${overdueInvoices.length} overdue`,
      icon: Receipt,
    },
    {
      label: lang === 'ar' ? 'الإيرادات المحصلة' : 'Collected Invoice Revenue',
      value: `$${collectedUsd.toLocaleString()}`,
      sub:
        lang === 'ar'
          ? `${paidInvoices.length} فاتورة مدفوعة · تحصيل ${collectionRatePct}%`
          : `${paidInvoices.length} paid · ${collectionRatePct}% collection rate`,
      icon: CheckCircle2,
    },
  ];

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{kpi.label}</span>
                <Icon className="w-4 h-4 text-slate-400 dark:text-slate-500" />
              </div>
              <div className="mt-2 font-display font-bold text-2xl tabular-nums text-slate-900 dark:text-white">
                {kpi.value}
              </div>
              <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {kpi.sub}
              </div>
            </div>
          );
        })}
      </div>

      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {feedbackMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
          {feedbackMsg}
        </div>
      )}

      {/* MRR Trends Chart + Tier Mix */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-md bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
                <TrendingUp className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                  {lang === 'ar' ? 'اتجاهات الإيراد الشهري المتكرر (MRR)' : 'Recurring Revenue (MRR) Trends'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {lang === 'ar'
                    ? `تطور الاشتراكات النشطة عبر ${trendMonths} أشهر`
                    : `Active subscription run-rate across last ${trendMonths} months`}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg w-fit shrink-0">
              {([6, 12] as const).map((months) => (
                <button
                  key={months}
                  type="button"
                  onClick={() => setTrendMonths(months)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    trendMonths === months
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {months}M
                </button>
              ))}
            </div>
          </div>

          <div dir="ltr" className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={mrrSeries} margin={{ top: 8, right: 12, left: -8, bottom: 0 }}>
                <defs>
                  <linearGradient id="gadolyoMrrFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2563eb" stopOpacity={0.22} />
                    <stop offset="95%" stopColor="#2563eb" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#94a3b8" strokeOpacity={0.22} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => (v >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${v}`)}
                />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const row = payload[0].payload as MrrTrendPoint;
                    return (
                      <div
                        dir={lang === 'ar' ? 'rtl' : 'ltr'}
                        className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs shadow-sm space-y-1"
                      >
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {row.fullLabel}
                        </div>
                        <div className="font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                          MRR: ${row.mrr.toLocaleString()}
                        </div>
                        <div className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                          {row.activeTenants} {lang === 'ar' ? 'اشتراك نشط' : 'active tenants'} ·{' '}
                          {lang === 'ar' ? 'المحصل:' : 'Collected:'} ${row.collected.toLocaleString()}
                        </div>
                      </div>
                    );
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="mrr"
                  stroke="#2563eb"
                  strokeWidth={2.25}
                  fill="url(#gadolyoMrrFill)"
                  activeDot={{ r: 4, fill: '#2563eb', strokeWidth: 0 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-4 p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                {lang === 'ar' ? 'توزيع الباقات النشطة' : 'Revenue by Plan Tier'}
              </h3>
              <CreditCard className="w-4 h-4 text-slate-400 dark:text-slate-500" />
            </div>

            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {tierStats.map((tier) => (
                <div key={tier.plan} className="py-3 first:pt-0 last:pb-0 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-semibold text-slate-900 dark:text-white">{tier.plan}</span>
                      <span className="ms-2 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        ${tier.price.toLocaleString()}/mo
                      </span>
                    </div>
                    <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                      ${tier.mrr.toLocaleString()}
                    </span>
                  </div>
                  <div className="h-1.5 rounded bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-blue-600"
                      style={{ width: `${tier.sharePct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>
                      {tier.activeCount} {lang === 'ar' ? 'نشط' : 'active'} / {tier.totalCount}{' '}
                      {lang === 'ar' ? 'إجمالي' : 'total'}
                    </span>
                    <span className="font-mono">{tier.sharePct}% MRR</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="text-slate-500 dark:text-slate-400">
              {lang === 'ar' ? 'متوسط العائد للشركة (ARPA)' : 'Avg Revenue per Active Tenant'}
            </span>
            <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
              ${activeTenants.length > 0 ? Math.round(activeMrr / activeTenants.length).toLocaleString() : 0}/mo
            </span>
          </div>
        </div>
      </div>

      {/* Pending & All Invoices Ledger */}
      <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
              {lang === 'ar' ? 'الفواتير المعلقة وسجل التحصيل' : 'Pending Invoice Summaries & Billing Ledger'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {lang === 'ar'
                ? `${openInvoices.length} فاتورة بانتظار السداد بقيمة $${pendingAmountUsd.toLocaleString()}`
                : `${openInvoices.length} open invoice${openInvoices.length === 1 ? '' : 's'} totaling $${pendingAmountUsd.toLocaleString()} across tenants`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
              {(
                [
                  { id: 'OPEN', label: lang === 'ar' ? 'المعلقة والمتأخرة' : 'Pending & Overdue', count: openInvoices.length },
                  { id: 'ALL', label: lang === 'ar' ? 'الكل' : 'All', count: platformInvoices.length },
                  { id: 'Paid', label: lang === 'ar' ? 'مدفوعة' : 'Paid', count: paidInvoices.length },
                  { id: 'Void', label: lang === 'ar' ? 'ملغاة' : 'Void', count: platformInvoices.filter((i) => i.status === 'Void').length },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setInvoiceFilter(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    invoiceFilter === tab.id
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className="font-mono text-[11px] tabular-nums opacity-75">({tab.count})</span>
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleExportInvoicesCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              {lang === 'ar' ? 'تصدير CSV' : 'Export CSV'}
            </button>

            {canManageBilling && allTenants.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={busyId === 'generate_cycle'}
                  onClick={() => void handleGenerateCycle()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  {busyId === 'generate_cycle'
                    ? lang === 'ar'
                      ? 'جاري الإصدار...'
                      : 'Generating...'
                    : lang === 'ar'
                      ? `إصدار فواتير ${currentBillingPeriod()}`
                      : `Generate ${currentBillingPeriod()} Cycle`}
                </button>
                <button
                  type="button"
                  onClick={() => setShowIssueForm((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  {lang === 'ar' ? 'إصدار فاتورة' : 'Issue Invoice'}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Issue Invoice Form Drawer */}
        {showIssueForm && canManageBilling && resolvedFormTenant && (
          <form
            onSubmit={handleIssueCustomInvoice}
            className="p-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 grid grid-cols-1 sm:grid-cols-12 gap-3"
          >
            <div className="sm:col-span-4">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {lang === 'ar' ? 'الشركة (Tenant)' : 'Organization'}
              </label>
              <select
                value={resolvedFormTenant.tenantId}
                onChange={(e) => setSelectedTenantId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              >
                {allTenants.map((tenant) => (
                  <option key={tenant.tenantId} value={tenant.tenantId}>
                    {tenant.name} ({tenant.plan} · ${planPrices[tenant.plan]})
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {lang === 'ar' ? 'فترة الفوترة' : 'Billing Period'}
              </label>
              <input
                type="text"
                required
                value={billingPeriod}
                onChange={(e) => setBillingPeriod(e.target.value)}
                placeholder="2026-11"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {lang === 'ar' ? 'المبلغ (USD)' : 'Amount (USD)'}
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={customAmount}
                onChange={(e) => setCustomAmount(e.target.value)}
                placeholder={String(planPrices[resolvedFormTenant.plan])}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {lang === 'ar' ? 'تاريخ الاستحقاق' : 'Due Date'}
              </label>
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div className="sm:col-span-2 flex items-end gap-2">
              <select
                value={initialStatus}
                onChange={(e) => setInitialStatus(e.target.value as InvoiceStatus)}
                aria-label="Initial Invoice Status"
                className="px-2 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              >
                <option value="Pending">Pending</option>
                <option value="Paid">Paid</option>
                <option value="Overdue">Overdue</option>
              </select>
              <button
                type="submit"
                disabled={busyId === 'issue_custom'}
                className="flex-1 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                {lang === 'ar' ? 'حفظ' : 'Create'}
              </button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 text-start">{lang === 'ar' ? 'رقم الفاتورة' : 'Invoice #'}</th>
                <th className="py-3 px-4 text-start">{lang === 'ar' ? 'المؤسسة' : 'Organization'}</th>
                <th className="py-3 px-4 text-start">{lang === 'ar' ? 'الفترة' : 'Period'}</th>
                <th className="py-3 px-4 text-start">{lang === 'ar' ? 'الاستحقاق' : 'Due Date'}</th>
                <th className="py-3 px-4 text-end">{lang === 'ar' ? 'المبلغ' : 'Amount'}</th>
                <th className="py-3 px-4 text-start">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
                <th className="py-3 px-4 text-end">{lang === 'ar' ? 'إجراءات' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {filteredInvoices.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 px-4 text-center space-y-3">
                    <div className="text-slate-500 dark:text-slate-400">
                      {platformInvoices.length === 0
                        ? lang === 'ar'
                          ? 'لم يتم إصدار فواتير اشتراك بعد. يمكنك إصدار فواتير الدورة الحالية لجميع الشركات النشطة بضغطة واحدة.'
                          : 'No subscription invoices have been issued yet. Generate invoices for the current cycle to track pending balances.'
                        : lang === 'ar'
                          ? 'لا توجد فواتير مطابقة للفلتر الحالي.'
                          : 'No invoices match the current filter.'}
                    </div>
                    {platformInvoices.length === 0 && canManageBilling && activeTenants.length > 0 && (
                      <button
                        type="button"
                        disabled={busyId === 'generate_cycle'}
                        onClick={() => void handleGenerateCycle()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        {lang === 'ar'
                          ? `إصدار فواتير دورة ${currentBillingPeriod()}`
                          : `Generate ${currentBillingPeriod()} Invoices`}
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                filteredInvoices.map((inv) => (
                  <tr key={inv.invoiceId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-mono font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                      <div>{inv.invoiceNumber}</div>
                      {inv.paymentMethod && (
                        <div className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                          {inv.paymentMethod}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 dark:text-white">{inv.tenantName}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {inv.plan}
                        {inv.billingEmail ? ` · ${inv.billingEmail}` : ` · ${inv.tenantId}`}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {inv.billingPeriod}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {inv.dueDate}
                    </td>
                    <td className="py-3 px-4 text-end font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                      ${Number(inv.amountUsd).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td className="py-3 px-4">
                      <StatusIndicator label={inv.status} />
                    </td>
                    <td className="py-3 px-4 text-end">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {canManageBilling && inv.status !== 'Paid' && inv.status !== 'Void' && (
                          <button
                            type="button"
                            disabled={busyId === inv.invoiceId}
                            onClick={() => void handleUpdateInvoiceStatus(inv.invoiceId, 'Paid')}
                            className="px-2.5 py-1 rounded-md border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-900/50 cursor-pointer whitespace-nowrap"
                          >
                            {lang === 'ar' ? 'تأكيد الدفع' : 'Mark Paid'}
                          </button>
                        )}
                        {canManageBilling && inv.status === 'Pending' && (
                          <button
                            type="button"
                            disabled={busyId === inv.invoiceId}
                            onClick={() => void handleUpdateInvoiceStatus(inv.invoiceId, 'Overdue')}
                            className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                          >
                            {lang === 'ar' ? 'متأخرة' : 'Overdue'}
                          </button>
                        )}
                        {canManageBilling && inv.status !== 'Void' && (
                          <button
                            type="button"
                            disabled={busyId === inv.invoiceId}
                            onClick={() => void handleUpdateInvoiceStatus(inv.invoiceId, 'Void')}
                            className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                          >
                            {lang === 'ar' ? 'إلغاء' : 'Void'}
                          </button>
                        )}
                        {isSuperAdmin && (
                          <button
                            type="button"
                            disabled={busyId === inv.invoiceId}
                            onClick={() => void handleDeleteInvoice(inv.invoiceId)}
                            aria-label="Delete invoice"
                            className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Active Tenant Subscriptions Table */}
      <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
              {lang === 'ar' ? 'الاشتراكات النشطة لكل الشركات' : 'Active Tenant Subscriptions'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {lang === 'ar'
                ? 'تفاصيل الباقة الشهرية، الرصيد المعلق، وحصص التشغيل لجميع المستأجرين.'
                : 'Plan tiers, monthly recurring rates, quota allowances, and pending balances per tenant.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportSubscriptionsCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              {lang === 'ar' ? 'تصدير الاشتراكات' : 'Export CSV'}
            </button>

            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg w-fit">
              {(['ALL', 'Enterprise', 'Growth', 'Starter'] as const).map((tier) => (
                <button
                  key={tier}
                  type="button"
                  onClick={() => setPlanFilter(tier)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    planFilter === tier
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tier === 'ALL' ? (lang === 'ar' ? 'الكل' : 'All Tiers') : tier}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 text-start">{lang === 'ar' ? 'الشركة' : 'Tenant'}</th>
                <th className="py-3 px-4 text-start">{lang === 'ar' ? 'الباقة' : 'Plan'}</th>
                <th className="py-3 px-4 text-end">{lang === 'ar' ? 'الاشتراك الشهري' : 'Monthly MRR'}</th>
                <th className="py-3 px-4 text-end">{lang === 'ar' ? 'الحصة الشهرية' : 'Order Quota'}</th>
                <th className="py-3 px-4 text-end">{lang === 'ar' ? 'المستحقات المعلقة' : 'Pending Balance'}</th>
                <th className="py-3 px-4 text-start">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
                <th className="py-3 px-4 text-end">{lang === 'ar' ? 'إجراء' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {filteredSubscriptions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 px-4 text-center text-slate-500 dark:text-slate-400">
                    {lang === 'ar'
                      ? 'لا توجد اشتراكات مطابقة للبحث.'
                      : 'No tenant subscriptions match the current filter.'}
                  </td>
                </tr>
              ) : (
                filteredSubscriptions.map((tenant) => {
                  const monthlyRate = tenant.status === 'Active' ? planPrices[tenant.plan] : 0;
                  const pending = pendingByTenant.get(tenant.tenantId);
                  return (
                    <tr key={tenant.tenantId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">{tenant.name}</div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {tenant.slug} · {tenant.defaultRegion}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        {canManageBilling ? (
                          <select
                            value={tenant.plan}
                            disabled={busyId === `plan_${tenant.tenantId}`}
                            onChange={(e) => void handlePlanUpgrade(tenant, e.target.value as TenantPlan)}
                            className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-800 dark:text-slate-200"
                          >
                            <option value="Starter">Starter (${planPrices.Starter.toLocaleString()})</option>
                            <option value="Growth">Growth (${planPrices.Growth.toLocaleString()})</option>
                            <option value="Enterprise">Enterprise (${planPrices.Enterprise.toLocaleString()})</option>
                          </select>
                        ) : (
                          <StatusIndicator label={tenant.plan} />
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-end font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                        ${monthlyRate.toLocaleString()}/mo
                      </td>
                      <td className="py-3.5 px-4 text-end font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {tenant.monthlyOrderQuota.toLocaleString()}
                      </td>
                      <td className="py-3.5 px-4 text-end">
                        {pending ? (
                          <div>
                            <div className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                              ${pending.amount.toLocaleString()}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              {pending.count} {lang === 'ar' ? 'فاتورة' : 'open'}
                              {pending.overdueCount > 0
                                ? ` · ${pending.overdueCount} ${lang === 'ar' ? 'متأخرة' : 'overdue'}`
                                : ''}
                            </div>
                          </div>
                        ) : (
                          <span className="font-mono tabular-nums text-slate-400">$0.00</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusIndicator label={tenant.status} />
                      </td>
                      <td className="py-3.5 px-4 text-end">
                        <div className="inline-flex items-center justify-end gap-2">
                          {canManageBilling && (
                            <button
                              type="button"
                              disabled={busyId === `bill_${tenant.tenantId}`}
                              onClick={() => void handleQuickBillTenant(tenant)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                            >
                              <Receipt className="w-3 h-3" />
                              {lang === 'ar' ? 'فاتورة' : 'Bill'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onInspectTenant(tenant.tenantId)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                          >
                            {lang === 'ar' ? 'معاينة' : 'Inspect'}
                            <ArrowUpRight className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
