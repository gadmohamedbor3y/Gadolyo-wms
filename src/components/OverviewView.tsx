import { useMemo } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowDownToLine,
  ArrowRight,
  BarChart3,
  Box,
  CheckSquare,
  Clock,
  DollarSign,
  Gauge,
  Package,
  RefreshCw,
  ShoppingCart,
  Timer,
  TrendingUp,
  Warehouse as WarehouseIcon,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { getCopy } from '../i18n';
import type {
  AuditLog,
  FulfillmentOrder,
  InboundPO,
  InventoryItem,
  Language,
  NavSection,
  OrderStage,
  Tenant,
  Warehouse,
} from '../types/wms';
import { StatusIndicator } from './StatusIndicator';

interface OverviewViewProps {
  lang: Language;
  tenant: Tenant;
  warehouses: Warehouse[];
  inventory: InventoryItem[];
  orders: FulfillmentOrder[];
  inboundPos: InboundPO[];
  auditLogs: AuditLog[];
  onNavigate: (nav: NavSection) => void;
  onInspectLowStock?: (sku?: string) => void;
}

interface DailyAnalyticsPoint {
  dateKey: string;
  label: string;
  fullDate: string;
  orders: number;
  orderValue: number;
  inventoryValue: number;
}

function toDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function extractDate(ts: { toDate?: () => Date } | null | undefined): Date | null {
  if (!ts || typeof ts.toDate !== 'function') return null;
  return ts.toDate();
}

export function OverviewView({
  lang,
  tenant,
  warehouses,
  inventory,
  orders,
  inboundPos,
  auditLogs,
  onNavigate,
  onInspectLowStock,
}: OverviewViewProps) {
  const t = getCopy(lang);

  const activeOrders = orders.filter((o) => o.stage !== 'Shipped').length;
  const unallocatedOrders = orders.filter((o) => o.stage === 'Unallocated').length;
  const totalOnHand = inventory.reduce((sum, item) => sum + item.onHand, 0);
  const totalReserved = inventory.reduce((sum, item) => sum + item.reserved, 0);
  const inventoryCostValue = inventory.reduce((sum, item) => sum + item.onHand * item.unitCost, 0);
  const inventoryRetailValue = inventory.reduce((sum, item) => sum + item.onHand * item.unitPrice, 0);
  const totalCapacity = warehouses.reduce((sum, w) => sum + w.totalCapacity, 0);
  const totalOccupied = warehouses.reduce((sum, w) => sum + w.occupiedUnits, 0);
  const utilizationPct = totalCapacity > 0 ? Math.round((totalOccupied / totalCapacity) * 100) : 0;
  const openInboundPos = inboundPos.filter((po) => po.status !== 'Completed');
  const expectedInboundCount = openInboundPos.filter((po) => po.status === 'Expected').length;
  const receivingInboundCount = openInboundPos.filter((po) => po.status === 'Receiving').length;
  const inboundRemaining = openInboundPos.reduce((sum, po) => sum + Math.max(0, po.totalUnits - po.receivedUnits), 0);

  const stageCounts: Record<OrderStage, number> = {
    Unallocated: unallocatedOrders,
    Picking: orders.filter((o) => o.stage === 'Picking').length,
    Packed: orders.filter((o) => o.stage === 'Packed').length,
    Shipped: orders.filter((o) => o.stage === 'Shipped').length,
  };

  const thresholdMode =
    localStorage.getItem(`gadolyo_threshold_mode_${tenant.tenantId}`) === 'global' ? 'global' : 'sku';
  const savedGlobalMin = Number(localStorage.getItem(`gadolyo_threshold_min_${tenant.tenantId}`));
  const globalMinLevel =
    Number.isFinite(savedGlobalMin) &&
    savedGlobalMin >= 0 &&
    localStorage.getItem(`gadolyo_threshold_min_${tenant.tenantId}`) !== null
      ? Math.round(savedGlobalMin)
      : 30;

  const lowStockAlerts = useMemo(() => {
    return inventory
      .map((item) => {
        const available = Math.max(0, item.onHand - item.reserved);
        const minLevel = thresholdMode === 'global' ? Math.max(0, globalMinLevel) : Math.max(0, item.reorderPoint);
        const deficit = Math.max(0, minLevel - available);
        const isOut = available === 0 && minLevel > 0;
        return { item, available, minLevel, deficit, isOut };
      })
      .filter((entry) => entry.available < entry.minLevel)
      .sort((a, b) => {
        if (a.isOut !== b.isOut) return a.isOut ? -1 : 1;
        if (b.deficit !== a.deficit) return b.deficit - a.deficit;
        return a.item.sku.localeCompare(b.item.sku);
      });
  }, [inventory, thresholdMode, globalMinLevel]);

  const outOfStockAlertsCount = lowStockAlerts.filter((a) => a.isOut).length;
  const totalUnitsShort = lowStockAlerts.reduce((sum, a) => sum + a.deficit, 0);

  const { dailySeries, total30DayOrders, peakDailyOrders } = useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const locale = lang === 'ar' ? 'ar-EG' : 'en-US';
    const shortFormatter = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' });
    const fullFormatter = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric' });

    const orderBuckets = new Map<string, { count: number; value: number }>();
    for (const order of orders) {
      const created = extractDate(order.createdAt) ?? extractDate(order.updatedAt) ?? now;
      const key = toDayKey(created);
      const prev = orderBuckets.get(key) ?? { count: 0, value: 0 };
      orderBuckets.set(key, {
        count: prev.count + 1,
        value: prev.value + (Number(order.totalValue) || 0),
      });
    }

    const costRatio = inventoryRetailValue > 0 ? inventoryCostValue / inventoryRetailValue : 0.45;
    const points: DailyAnalyticsPoint[] = [];

    for (let offset = 29; offset >= 0; offset -= 1) {
      const day = new Date(todayStart);
      day.setDate(todayStart.getDate() - offset);
      const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59, 999);
      const key = toDayKey(day);
      const bucket = orderBuckets.get(key) ?? { count: 0, value: 0 };

      let dayInventoryCost = 0;
      if (offset === 0) {
        dayInventoryCost = inventoryCostValue;
      } else {
        const baselineAtDay = inventory.reduce((sum, item) => {
          const itemCreated = extractDate(item.createdAt);
          if (itemCreated && itemCreated.getTime() > dayEnd.getTime()) {
            return sum;
          }
          return sum + item.onHand * item.unitCost;
        }, 0);

        const shippedValueAfterDay = orders.reduce((sum, order) => {
          const orderDate = extractDate(order.createdAt) ?? extractDate(order.updatedAt);
          if (!orderDate || orderDate.getTime() <= dayEnd.getTime()) return sum;
          return sum + (Number(order.totalValue) || 0) * costRatio;
        }, 0);

        dayInventoryCost = baselineAtDay > 0 ? baselineAtDay + shippedValueAfterDay : 0;
      }

      points.push({
        dateKey: key,
        label: shortFormatter.format(day),
        fullDate: fullFormatter.format(day),
        orders: bucket.count,
        orderValue: Math.round(bucket.value * 100) / 100,
        inventoryValue: Math.round(dayInventoryCost * 100) / 100,
      });
    }

    const totalOrders30 = points.reduce((sum, p) => sum + p.orders, 0);
    const peakOrders = points.reduce((max, p) => Math.max(max, p.orders), 0);

    return {
      dailySeries: points,
      total30DayOrders: totalOrders30,
      peakDailyOrders: peakOrders,
    };
  }, [orders, inventory, inventoryCostValue, inventoryRetailValue, lang]);

  const performanceMetrics = useMemo(() => {
    const shippedOrders = orders.filter((o) => o.stage === 'Shipped');
    const progressedOrders =
      shippedOrders.length > 0 ? shippedOrders : orders.filter((o) => o.stage !== 'Unallocated');

    const processingDurationsMs = progressedOrders
      .map((o) => {
        const created = extractDate(o.createdAt);
        const updated = extractDate(o.updatedAt);
        if (!created || !updated) return null;
        return Math.max(0, updated.getTime() - created.getTime());
      })
      .filter((v): v is number => v !== null);

    let avgProcessingLabel = '—';
    if (processingDurationsMs.length > 0) {
      const avgMs =
        processingDurationsMs.reduce((sum, ms) => sum + ms, 0) / processingDurationsMs.length;
      const avgMins = avgMs / 60000;
      if (avgMins < 1) {
        avgProcessingLabel = lang === 'ar' ? '< 1 دقيقة' : '< 1 min';
      } else if (avgMins < 60) {
        avgProcessingLabel = lang === 'ar' ? `${Math.round(avgMins)} دقيقة` : `${Math.round(avgMins)} min`;
      } else if (avgMins < 2880) {
        avgProcessingLabel =
          lang === 'ar' ? `${(avgMins / 60).toFixed(1)} ساعة` : `${(avgMins / 60).toFixed(1)} hrs`;
      } else {
        avgProcessingLabel =
          lang === 'ar' ? `${(avgMins / 1440).toFixed(1)} يوم` : `${(avgMins / 1440).toFixed(1)} days`;
      }
    }

    const avgProcessingSub =
      shippedOrders.length > 0
        ? lang === 'ar'
          ? `عبر ${shippedOrders.length} طلب تم شحنه`
          : `Across ${shippedOrders.length} shipped orders`
        : progressedOrders.length > 0
          ? lang === 'ar'
            ? `عبر ${progressedOrders.length} طلب قيد التجهيز`
            : `Across ${progressedOrders.length} in-flight orders`
          : lang === 'ar'
            ? 'لا توجد طلبات معالجة بعد'
            : 'No processed orders yet';

    const costRatio = inventoryRetailValue > 0 ? inventoryCostValue / inventoryRetailValue : 0.5;
    const shippedRetailTotal = shippedOrders.reduce((sum, o) => sum + (Number(o.totalValue) || 0), 0);
    const shippedCogs = shippedRetailTotal * costRatio;
    const turnoverRatio = inventoryCostValue > 0 ? shippedCogs / inventoryCostValue : 0;
    const annualizedTurnover = turnoverRatio * 12;

    const fulfillmentRatePct = orders.length > 0 ? Math.round((shippedOrders.length / orders.length) * 100) : 0;

    const totalPoUnits = inboundPos.reduce((sum, po) => sum + Math.max(0, Number(po.totalUnits) || 0), 0);
    const totalPoReceived = inboundPos.reduce((sum, po) => sum + Math.max(0, Number(po.receivedUnits) || 0), 0);
    const dockReceiptPct = totalPoUnits > 0 ? Math.round((totalPoReceived / totalPoUnits) * 100) : 0;

    return {
      avgProcessingLabel,
      avgProcessingSub,
      turnoverRatio,
      annualizedTurnover,
      shippedCogs,
      fulfillmentRatePct,
      shippedCount: shippedOrders.length,
      dockReceiptPct,
      totalPoReceived,
      totalPoUnits,
    };
  }, [orders, inboundPos, inventoryCostValue, inventoryRetailValue, lang]);

  const summaryCards = [
    {
      label: lang === 'ar' ? 'قيمة المخزون الحالية' : 'Current Inventory Value',
      value: `$${inventoryCostValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      meta: `${lang === 'ar' ? 'سعر البيع:' : 'Retail:'} $${inventoryRetailValue.toLocaleString(undefined, { maximumFractionDigits: 0 })}`,
      icon: DollarSign,
      nav: 'inventory' as NavSection,
    },
    {
      label: lang === 'ar' ? 'الطلبات المعلقة' : 'Pending Orders',
      value: activeOrders.toLocaleString(),
      meta: `${unallocatedOrders.toLocaleString()} ${lang === 'ar' ? 'بانتظار التخصيص' : 'unallocated'}`,
      icon: Clock,
      nav: 'orders' as NavSection,
    },
    {
      label: lang === 'ar' ? 'أوامر التوريد بانتظار الاستلام' : 'Inbound POs Awaiting Reception',
      value: openInboundPos.length.toLocaleString(),
      meta: `${expectedInboundCount} ${lang === 'ar' ? 'متوقع' : 'expected'} · ${receivingInboundCount} ${lang === 'ar' ? 'قيد الاستلام' : 'at dock'}`,
      icon: ArrowDownToLine,
      nav: 'inbound' as NavSection,
    },
  ];

  const kpis = [
    {
      label: t.kpiTotalOrders,
      value: activeOrders.toLocaleString(),
      sub: `${orders.length} ${lang === 'ar' ? 'إجمالي الطلبات' : 'total orders'}`,
      icon: ShoppingCart,
      nav: 'orders' as NavSection,
    },
    {
      label: t.kpiUnitsInStock,
      value: totalOnHand.toLocaleString(),
      sub: `${totalReserved.toLocaleString()} ${lang === 'ar' ? 'وحدة محجوزة' : 'units reserved'}`,
      icon: Package,
      nav: 'inventory' as NavSection,
    },
    {
      label: t.kpiBinUtilization,
      value: `${utilizationPct}%`,
      sub: `${warehouses.length} ${lang === 'ar' ? 'مستودعات نشطة' : 'active facilities'}`,
      icon: WarehouseIcon,
      nav: 'warehouses' as NavSection,
    },
    {
      label: t.kpiInboundUnits,
      value: inboundRemaining.toLocaleString(),
      sub: `${openInboundPos.length} ${lang === 'ar' ? 'شحنات واردة' : 'open ASNs'}`,
      icon: Box,
      nav: 'inbound' as NavSection,
    },
  ];

  const stages: { key: OrderStage; label: string; colorClass: string }[] = [
    { key: 'Unallocated', label: t.stageUnallocated, colorClass: 'bg-amber-500' },
    { key: 'Picking', label: t.stagePicking, colorClass: 'bg-blue-600' },
    { key: 'Packed', label: t.stagePacked, colorClass: 'bg-indigo-500' },
    { key: 'Shipped', label: t.stageShipped, colorClass: 'bg-emerald-500' },
  ];

  return (
    <div className="space-y-6">
      {/* Compact Top Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {summaryCards.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.label}
              type="button"
              onClick={() => onNavigate(card.nav)}
              className="text-start px-4 py-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-300 dark:hover:border-blue-700 transition-colors flex items-center justify-between gap-3 cursor-pointer"
            >
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                  {card.label}
                </div>
                <div className="mt-0.5 font-display font-bold text-lg tabular-nums text-slate-900 dark:text-white">
                  {card.value}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 truncate">
                  {card.meta}
                </div>
              </div>
              <div className="w-8 h-8 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
                <Icon className="w-4 h-4" />
              </div>
            </button>
          );
        })}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <button
              key={kpi.label}
              type="button"
              onClick={() => onNavigate(kpi.nav)}
              className="text-start p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-300 dark:hover:border-blue-700 transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{kpi.label}</span>
                <Icon className="w-4 h-4 text-slate-400 dark:text-slate-500" />
              </div>
              <div className="mt-2 font-display font-bold text-2xl tabular-nums text-slate-900 dark:text-white">
                {kpi.value}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">{kpi.sub}</div>
            </button>
          );
        })}
      </div>

      {/* 30-Day Analytics Charts: Orders per Day & Inventory Value Trends */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-md bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
                <BarChart3 className="w-4 h-4" />
              </div>
              <div>
                <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                  {lang === 'ar' ? 'الطلبات اليومية (آخر 30 يوماً)' : 'Orders per Day (Last 30 Days)'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {lang === 'ar'
                    ? `${total30DayOrders} طلب خلال 30 يوماً · الذروة ${peakDailyOrders}/يوم`
                    : `${total30DayOrders.toLocaleString()} orders in 30d · Peak ${peakDailyOrders}/day`}
                </p>
              </div>
            </div>
          </div>

          <div dir="ltr" className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dailySeries} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#94a3b8" strokeOpacity={0.22} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 10, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                  interval={4}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 10, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(148, 163, 184, 0.12)' }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const row = payload[0].payload as DailyAnalyticsPoint;
                    return (
                      <div
                        dir={lang === 'ar' ? 'rtl' : 'ltr'}
                        className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs shadow-sm space-y-1"
                      >
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{row.fullDate}</div>
                        <div className="font-semibold tabular-nums text-slate-900 dark:text-white">
                          {row.orders.toLocaleString()} {lang === 'ar' ? 'طلب' : 'orders'}
                        </div>
                        <div className="font-mono text-[11px] tabular-nums text-blue-600 dark:text-blue-400">
                          ${row.orderValue.toLocaleString()}
                        </div>
                      </div>
                    );
                  }}
                />
                <Bar dataKey="orders" fill="#2563eb" radius={[4, 4, 0, 0]} maxBarSize={18} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-md bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-900 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
                <TrendingUp className="w-4 h-4" />
              </div>
              <div>
                <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                  {lang === 'ar' ? 'اتجاه قيمة المخزون (آخر 30 يوماً)' : 'Inventory Value Trends (Last 30 Days)'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {lang === 'ar'
                    ? `التقييم الحالي بالتكلفة: $${inventoryCostValue.toLocaleString(undefined, { maximumFractionDigits: 0 })}`
                    : `Live cost valuation: $${inventoryCostValue.toLocaleString(undefined, { maximumFractionDigits: 0 })}`}
                </p>
              </div>
            </div>
          </div>

          <div dir="ltr" className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={dailySeries} margin={{ top: 8, right: 8, left: -4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#94a3b8" strokeOpacity={0.22} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 10, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                  interval={4}
                />
                <YAxis
                  tick={{ fontSize: 10, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => (v >= 1000 ? `$${Math.round(v / 1000)}k` : `$${v}`)}
                />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const row = payload[0].payload as DailyAnalyticsPoint;
                    return (
                      <div
                        dir={lang === 'ar' ? 'rtl' : 'ltr'}
                        className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs shadow-sm space-y-1"
                      >
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{row.fullDate}</div>
                        <div className="font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                          ${row.inventoryValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {lang === 'ar' ? 'قيمة المخزون بالتكلفة' : 'Cost-basis valuation'}
                        </div>
                      </div>
                    );
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="inventoryValue"
                  stroke="#10b981"
                  strokeWidth={2.25}
                  dot={false}
                  activeDot={{ r: 4, fill: '#10b981', strokeWidth: 0 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Operational Metrics */}
      <section className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-md bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-900 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
              <Gauge className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                {lang === 'ar' ? 'المؤشرات التشغيلية' : 'Operational Metrics'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {lang === 'ar'
                  ? `كفاءة المعالجة ودوران المخزون للمؤسسة (${tenant.name})`
                  : `Order processing speed and inventory turnover derived from live ${tenant.name} data`}
              </p>
            </div>
          </div>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            {lang === 'ar' ? 'بيانات مباشرة' : 'Live calculation'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {lang === 'ar' ? 'متوسط وقت معالجة الطلب' : 'Average Order Processing Time'}
              </span>
              <Timer className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="font-display font-bold text-xl tabular-nums text-slate-900 dark:text-white">
                {performanceMetrics.avgProcessingLabel}
              </div>
              <StatusIndicator
                label={
                  performanceMetrics.avgProcessingLabel === '—'
                    ? lang === 'ar'
                      ? 'بانتظار البيانات'
                      : 'Pending'
                    : lang === 'ar'
                      ? 'ضمن الهدف'
                      : 'On Target'
                }
                tone={performanceMetrics.avgProcessingLabel === '—' ? 'slate' : 'emerald'}
              />
            </div>
            <div className="h-1.5 rounded bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-blue-600"
                style={{ width: performanceMetrics.avgProcessingLabel === '—' ? '0%' : '82%' }}
              />
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {performanceMetrics.avgProcessingSub}
            </div>
          </div>

          <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {lang === 'ar' ? 'معدل دوران المخزون' : 'Inventory Turnover Ratio'}
              </span>
              <RefreshCw className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="font-display font-bold text-xl tabular-nums text-slate-900 dark:text-white">
                {performanceMetrics.turnoverRatio.toFixed(2)}x
              </div>
              <StatusIndicator
                label={
                  performanceMetrics.turnoverRatio >= 0.25
                    ? lang === 'ar'
                      ? 'نشط'
                      : 'Healthy'
                    : lang === 'ar'
                      ? 'منخفض'
                      : 'Low'
                }
                tone={performanceMetrics.turnoverRatio >= 0.25 ? 'emerald' : 'amber'}
              />
            </div>
            <div className="h-1.5 rounded bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-emerald-500"
                style={{
                  width: `${Math.min(100, Math.max(4, Math.round(performanceMetrics.turnoverRatio * 100)))}%`,
                }}
              />
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {lang === 'ar'
                ? `سنوي: ${performanceMetrics.annualizedTurnover.toFixed(1)}x · تكلفة المبيعات $${Math.round(performanceMetrics.shippedCogs).toLocaleString()}`
                : `Annualized: ${performanceMetrics.annualizedTurnover.toFixed(1)}x · COGS $${Math.round(performanceMetrics.shippedCogs).toLocaleString()}`}
            </div>
          </div>

          <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {lang === 'ar' ? 'نسبة إتمام الشحن' : 'Order Fulfillment Rate'}
              </span>
              <CheckSquare className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
            </div>
            <div className="font-display font-bold text-xl tabular-nums text-slate-900 dark:text-white">
              {performanceMetrics.fulfillmentRatePct}%
            </div>
            <div className="h-1.5 rounded bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-indigo-600"
                style={{ width: `${performanceMetrics.fulfillmentRatePct}%` }}
              />
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {performanceMetrics.shippedCount} / {orders.length}{' '}
              {lang === 'ar' ? 'طلب مشحون' : 'orders shipped'}
            </div>
          </div>

          <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {lang === 'ar' ? 'كفاءة الاستلام الوارد' : 'Inbound Dock Receipt Rate'}
              </span>
              <ArrowDownToLine className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            </div>
            <div className="font-display font-bold text-xl tabular-nums text-slate-900 dark:text-white">
              {performanceMetrics.dockReceiptPct}%
            </div>
            <div className="h-1.5 rounded bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-amber-500"
                style={{ width: `${performanceMetrics.dockReceiptPct}%` }}
              />
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {performanceMetrics.totalPoReceived.toLocaleString()} /{' '}
              {performanceMetrics.totalPoUnits.toLocaleString()}{' '}
              {lang === 'ar' ? 'وحدة مستلمة' : 'units received'}
            </div>
          </div>
        </div>
      </section>

      {/* Fulfillment Pipeline + Tenant Quota */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                {t.pipelineTitle}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {lang === 'ar' ? 'توزيع الطلبات المباشر في السحابة' : 'Live stage breakdown across tenant fulfillment nodes'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('orders')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              {lang === 'ar' ? 'فتح الطلبات' : 'Open queue'}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="h-3 rounded-md bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
            {orders.length > 0 &&
              stages.map((s) => {
                const pct = (stageCounts[s.key] / orders.length) * 100;
                if (pct <= 0) return null;
                return <div key={s.key} style={{ width: `${pct}%` }} className={`${s.colorClass} h-full`} />;
              })}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
            {stages.map((s) => (
              <div
                key={s.key}
                className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              >
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                  <span className={`w-2 h-2 rounded-sm ${s.colorClass}`} />
                  <span>{s.label}</span>
                </div>
                <div className="mt-1 font-display font-bold text-xl tabular-nums text-slate-900 dark:text-white">
                  {stageCounts[s.key]}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-4 p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                {lang === 'ar' ? 'ملخص اشتراك المؤسسة' : 'Tenant Cloud Quota'}
              </h2>
              <StatusIndicator label={tenant.plan} />
            </div>
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400">
                  {lang === 'ar' ? 'استهلاك الطلبات الشهري' : 'Monthly Order Volume'}
                </span>
                <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                  {orders.length} / {tenant.monthlyOrderQuota.toLocaleString()}
                </span>
              </div>
              <div className="h-2 rounded bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-blue-600"
                  style={{
                    width: `${Math.min(100, Math.max(2, (orders.length / Math.max(1, tenant.monthlyOrderQuota)) * 100))}%`,
                  }}
                />
              </div>
            </div>
          </div>
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 text-xs space-y-1.5">
            <div className="flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">{lang === 'ar' ? 'النطاق' : 'Region'}</span>
              <span className="font-medium text-slate-800 dark:text-slate-200">{tenant.defaultRegion}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">{lang === 'ar' ? 'الحالة' : 'Status'}</span>
              <StatusIndicator label={tenant.status} />
            </div>
          </div>
        </div>
      </div>

      {/* Alerts Panel + Recent Cloud Audit Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section
          aria-label={lang === 'ar' ? 'لوحة تنبيهات المخزون' : 'Inventory Alerts Panel'}
          className="lg:col-span-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col"
        >
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`w-8 h-8 rounded-md border flex items-center justify-center shrink-0 ${
                  outOfStockAlertsCount > 0
                    ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400'
                    : lowStockAlerts.length > 0
                      ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-900 text-amber-600 dark:text-amber-400'
                      : 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-900 text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {outOfStockAlertsCount > 0 ? (
                  <AlertOctagon className="w-4 h-4" />
                ) : (
                  <AlertTriangle className="w-4 h-4" />
                )}
              </div>
              <div className="min-w-0">
                <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                  {lang === 'ar' ? 'التنبيهات (Alerts)' : 'Alerts'}
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {thresholdMode === 'global'
                    ? lang === 'ar'
                      ? `حد موحد: ${globalMinLevel.toLocaleString()} وحدة`
                      : `Threshold: global floor ${globalMinLevel.toLocaleString()} units`
                    : lang === 'ar'
                      ? 'وفق حد إعادة الطلب المسجل لكل صنف'
                      : 'Active per-SKU minimum stock warnings'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => (onInspectLowStock ? onInspectLowStock() : onNavigate('inventory'))}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline shrink-0 whitespace-nowrap cursor-pointer"
            >
              {lang === 'ar' ? 'عرض في المخزون' : 'Open Inventory'}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Compact Alert Summary Strip */}
          {lowStockAlerts.length > 0 && (
            <div className="px-5 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 grid grid-cols-3 gap-3 text-xs">
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {lang === 'ar' ? 'أصناف منخفضة' : 'Triggered SKUs'}
                </div>
                <div className="font-mono font-bold tabular-nums text-amber-700 dark:text-amber-400">
                  {lowStockAlerts.length.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {lang === 'ar' ? 'نفد المخزون' : 'Out of Stock'}
                </div>
                <div className="font-mono font-bold tabular-nums text-rose-700 dark:text-rose-400">
                  {outOfStockAlertsCount.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {lang === 'ar' ? 'إجمالي العجز' : 'Total Shortfall'}
                </div>
                <div className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                  -{totalUnitsShort.toLocaleString()} {lang === 'ar' ? 'وحدة' : 'units'}
                </div>
              </div>
            </div>
          )}

          <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-80 overflow-y-auto">
            {lowStockAlerts.length === 0 ? (
              <div className="p-6 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                <CheckSquare className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>
                  {lang === 'ar'
                    ? 'لا توجد تنبيهات حالياً — جميع الأصناف أعلى من الحد الأدنى المحدد.'
                    : 'No active warnings — all SKUs are at or above their minimum stock threshold.'}
                </span>
              </div>
            ) : (
              lowStockAlerts.map(({ item, available, minLevel, deficit, isOut }) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => (onInspectLowStock ? onInspectLowStock(item.sku) : onNavigate('inventory'))}
                  className="w-full text-start px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer group"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white truncate group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                        {item.title}
                      </span>
                      <StatusIndicator
                        label={
                          isOut
                            ? lang === 'ar'
                              ? 'نفد المخزون'
                              : 'Out of Stock'
                            : lang === 'ar'
                              ? 'تحت الحد'
                              : 'Below Min'
                        }
                        tone={isOut ? 'rose' : 'amber'}
                      />
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                      {item.sku} · {item.warehouseCode} · {item.primaryBin}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <div className="text-end">
                      <div
                        className={`text-xs font-mono font-semibold tabular-nums ${
                          isOut ? 'text-rose-600 dark:text-rose-400' : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {available.toLocaleString()} / {minLevel.toLocaleString()}{' '}
                        <span className="text-[10px] font-normal">
                          ({lang === 'ar' ? `عجز ${deficit}` : `-${deficit}`})
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 dark:text-slate-500">
                        {lang === 'ar' ? 'متاح / الحد الأدنى' : 'avail / min level'}
                      </div>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors shrink-0" />
                  </div>
                </button>
              ))
            )}
          </div>
        </section>

        <div className="lg:col-span-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="font-display font-semibold text-sm text-slate-900 dark:text-white">{t.recentAuditFeed}</h2>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              {lang === 'ar' ? 'السجل الكامل' : 'View all'}
            </button>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {auditLogs.slice(0, 5).map((log) => (
              <div key={log.id} className="px-5 py-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {log.entityLabel}
                  </span>
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                    {log.actionType}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">{log.details}</p>
                <div className="text-[11px] text-slate-400 dark:text-slate-500">{log.actorName}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
