import { useState, type FormEvent, type ReactNode } from 'react';
import {
  ArrowRight,
  Clock,
  Download,
  PackageCheck,
  PackageSearch,
  Plus,
  Printer,
  RotateCcw,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { getCopy } from '../i18n';
import { advanceOrderStage, createOrder, deleteOrder, processOrderReturn } from '../services/wmsService';
import type {
  FulfillmentOrder,
  InventoryItem,
  Language,
  OrderChannel,
  OrderLineItem,
  OrderPriority,
  OrderStage,
  ReturnCondition,
  ReturnRequest,
  Warehouse,
} from '../types/wms';
import { downloadCsv } from '../utils/exportCsv';
import { PrintDocumentModal } from './PrintDocumentModal';
import { StatusIndicator, type StatusTone } from './StatusIndicator';

interface OrdersFulfillmentViewProps {
  lang: Language;
  tenantId: string;
  tenantName?: string;
  actorUid: string;
  actorName: string;
  canOperate: boolean;
  canDelete: boolean;
  orders: FulfillmentOrder[];
  inventory: InventoryItem[];
  returnsList: ReturnRequest[];
  warehouses: Warehouse[];
  searchQuery: string;
}

const NEXT_STAGE_MAP: Partial<Record<OrderStage, OrderStage>> = {
  Unallocated: 'Picking',
  Picking: 'Packed',
  Packed: 'Shipped',
};

interface StageVisual {
  tone: StatusTone;
  dotClass: string;
  label: string;
  title: string;
  icon: ReactNode;
}

function getStageVisual(stage: OrderStage, lang: Language, t: ReturnType<typeof getCopy>): StageVisual {
  switch (stage) {
    case 'Unallocated':
      return {
        tone: 'amber',
        dotClass: 'bg-amber-500',
        label: lang === 'ar' ? t.stageUnallocated : 'Pending',
        title: lang === 'ar' ? t.stageUnallocated : 'Pending allocation (Unallocated)',
        icon: <Clock className="w-3 h-3 shrink-0" />,
      };
    case 'Picking':
      return {
        tone: 'blue',
        dotClass: 'bg-blue-500',
        label: t.stagePicking,
        title: t.stagePicking,
        icon: <PackageSearch className="w-3 h-3 shrink-0" />,
      };
    case 'Packed':
      return {
        tone: 'indigo',
        dotClass: 'bg-indigo-500',
        label: t.stagePacked,
        title: t.stagePacked,
        icon: <PackageCheck className="w-3 h-3 shrink-0" />,
      };
    case 'Shipped':
      return {
        tone: 'emerald',
        dotClass: 'bg-emerald-500',
        label: t.stageShipped,
        title: t.stageShipped,
        icon: <Truck className="w-3 h-3 shrink-0" />,
      };
  }
}

export function OrdersFulfillmentView({
  lang,
  tenantId,
  tenantName,
  actorUid,
  actorName,
  canOperate,
  canDelete,
  orders,
  inventory,
  returnsList,
  warehouses,
  searchQuery,
}: OrdersFulfillmentViewProps) {
  const t = getCopy(lang);
  const isAr = lang === 'ar';

  const [subView, setSubView] = useState<'orders' | 'returns'>('orders');
  const [stageFilter, setStageFilter] = useState<'ALL' | OrderStage>('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  // Print shipping label / packing slip modal
  const [printOrder, setPrintOrder] = useState<FulfillmentOrder | null>(null);

  // Create order form + real SKU line-item picker
  const [customerName, setCustomerName] = useState('');
  const [shippingCity, setShippingCity] = useState('');
  const [shippingCountry, setShippingCountry] = useState('');
  const [channel, setChannel] = useState<OrderChannel>('Shopify');
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id || '');
  const [priority, setPriority] = useState<OrderPriority>('Standard');
  const [carrier, setCarrier] = useState('DHL Express');
  const [itemsSummary, setItemsSummary] = useState('');
  const [totalUnits, setTotalUnits] = useState(1);
  const [totalValue, setTotalValue] = useState(149);
  const [draftLines, setDraftLines] = useState<OrderLineItem[]>([]);
  const [pickerSkuId, setPickerSkuId] = useState(inventory[0]?.id || '');
  const [pickerQty, setPickerQty] = useState(1);

  // RMA / Return modal state
  const [rmaOrder, setRmaOrder] = useState<FulfillmentOrder | null>(null);
  const [rmaSku, setRmaSku] = useState('');
  const [rmaQty, setRmaQty] = useState(1);
  const [rmaCondition, setRmaCondition] = useState<ReturnCondition>('Restockable');
  const [rmaRestockable, setRmaRestockable] = useState(true);
  const [rmaReason, setRmaReason] = useState('');

  const q = searchQuery.trim().toLowerCase();
  const filtered = orders.filter((order) => {
    const matchesStage = stageFilter === 'ALL' || order.stage === stageFilter;
    const matchesQuery =
      !q ||
      order.orderNumber.toLowerCase().includes(q) ||
      order.customerName.toLowerCase().includes(q) ||
      order.trackingNumber.toLowerCase().includes(q) ||
      order.warehouseCode.toLowerCase().includes(q);
    return matchesStage && matchesQuery;
  });

  const filteredReturns = returnsList.filter(
    (r) =>
      !q ||
      r.rmaNumber.toLowerCase().includes(q) ||
      r.orderNumber.toLowerCase().includes(q) ||
      r.customerName.toLowerCase().includes(q) ||
      r.sku.toLowerCase().includes(q)
  );

  function syncDraftTotals(nextLines: OrderLineItem[]) {
    setDraftLines(nextLines);
    if (nextLines.length > 0) {
      setItemsSummary(nextLines.map((l) => `${l.quantity}x ${l.sku}`).join(', '));
      setTotalUnits(nextLines.reduce((sum, l) => sum + l.quantity, 0));
      setTotalValue(
        Number(nextLines.reduce((sum, l) => sum + l.quantity * l.unitPrice, 0).toFixed(2))
      );
    }
  }

  function handleAddLineItem() {
    const item = inventory.find((i) => i.id === (pickerSkuId || inventory[0]?.id));
    if (!item) return;
    const qty = Math.max(1, Math.round(Number(pickerQty) || 1));
    const existing = draftLines.find((l) => l.inventoryItemId === item.id);
    const nextLines = existing
      ? draftLines.map((l) =>
          l.inventoryItemId === item.id ? { ...l, quantity: l.quantity + qty } : l
        )
      : [
          ...draftLines,
          {
            inventoryItemId: item.id,
            sku: item.sku,
            title: item.title,
            quantity: qty,
            unitPrice: item.unitPrice,
          },
        ];
    syncDraftTotals(nextLines);
    setPickerQty(1);
  }

  function handleRemoveLineItem(sku: string) {
    const nextLines = draftLines.filter((l) => l.sku !== sku);
    syncDraftTotals(nextLines);
  }

  async function handleCreateOrder(e: FormEvent) {
    e.preventDefault();
    const wh = warehouses.find((w) => w.id === (warehouseId || warehouses[0]?.id));
    if (!wh) {
      setErrorMsg(isAr ? 'أنشئ مستودعاً أولاً قبل إضافة الطلبات.' : 'Create a warehouse facility first.');
      return;
    }
    setErrorMsg('');
    setBusyId('create');
    try {
      await createOrder({
        tenantId,
        customerName,
        shippingCity,
        shippingCountry,
        channel,
        warehouseId: wh.id,
        warehouseCode: wh.code,
        priority,
        carrier,
        itemsSummary,
        lineItems: draftLines,
        inventory,
        totalUnits,
        totalValue,
        actorUid,
        actorName,
      });
      setModalOpen(false);
      setCustomerName('');
      setShippingCity('');
      setShippingCountry('');
      setItemsSummary('');
      setDraftLines([]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create order.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleAdvance(order: FulfillmentOrder) {
    const nextStage = NEXT_STAGE_MAP[order.stage];
    if (!nextStage) return;
    setBusyId(order.id);
    setErrorMsg('');
    try {
      await advanceOrderStage({
        tenantId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        nextStage,
        carrier: order.carrier,
        trackingNumber: order.trackingNumber,
        lineItems: order.lineItems,
        inventory,
        actorUid,
        actorName,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update order stage.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(order: FulfillmentOrder) {
    setBusyId(order.id);
    try {
      await deleteOrder({
        tenantId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        actorUid,
        actorName,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not delete order.');
    } finally {
      setBusyId(null);
    }
  }

  function openRmaModal(order: FulfillmentOrder) {
    const defaultSku =
      order.lineItems?.[0]?.sku ||
      inventory[0]?.sku ||
      '';
    setRmaOrder(order);
    setRmaSku(defaultSku);
    setRmaQty(1);
    setRmaCondition('Restockable');
    setRmaRestockable(true);
    setRmaReason('');
    setErrorMsg('');
  }

  async function handleProcessReturn(e: FormEvent) {
    e.preventDefault();
    if (!rmaOrder) return;
    setBusyId(`rma_${rmaOrder.id}`);
    setErrorMsg('');
    try {
      const matchedInv = inventory.find(
        (i) => i.sku.toUpperCase() === rmaSku.trim().toUpperCase()
      );
      await processOrderReturn({
        tenantId,
        orderId: rmaOrder.id,
        orderNumber: rmaOrder.orderNumber,
        customerName: rmaOrder.customerName,
        warehouseId: rmaOrder.warehouseId,
        sku: rmaSku || 'GENERAL',
        quantity: rmaQty,
        reason: rmaReason || 'Customer return',
        condition: rmaCondition,
        restockable: rmaRestockable && rmaCondition === 'Restockable',
        returnStatus: rmaQty >= rmaOrder.totalUnits ? 'Returned' : 'Partial',
        matchedInventory: matchedInv,
        actorUid,
        actorName,
      });
      setRmaOrder(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to process return.');
    } finally {
      setBusyId(null);
    }
  }

  function handleExportCsv() {
    if (subView === 'returns') {
      downloadCsv(
        `gadolyo-returns-${tenantId}`,
        ['RMA #', 'Order #', 'Customer', 'SKU', 'Qty', 'Condition', 'Restocked', 'Reason', 'Status'],
        filteredReturns.map((r) => [
          r.rmaNumber,
          r.orderNumber,
          r.customerName,
          r.sku,
          r.quantity,
          r.condition,
          r.restocked ? 'Yes' : 'No',
          r.reason,
          r.status,
        ])
      );
      return;
    }
    downloadCsv(
      `gadolyo-orders-${tenantId}`,
      ['Order #', 'Customer', 'City', 'Country', 'Channel', 'Warehouse', 'Priority', 'Stage', 'Carrier', 'Tracking', 'Items', 'Units', 'Value USD'],
      filtered.map((o) => [
        o.orderNumber,
        o.customerName,
        o.shippingCity,
        o.shippingCountry,
        o.channel,
        o.warehouseCode,
        o.priority,
        o.stage,
        o.carrier,
        o.trackingNumber,
        o.itemsSummary,
        o.totalUnits,
        o.totalValue,
      ])
    );
  }

  const filterTabs: { id: 'ALL' | OrderStage; label: string; count: number; dotClass?: string }[] = [
    {
      id: 'ALL',
      label: isAr ? 'الكل' : 'All',
      count: orders.length,
    },
    ...(['Unallocated', 'Picking', 'Packed', 'Shipped'] as OrderStage[]).map((stage) => {
      const visual = getStageVisual(stage, lang, t);
      return {
        id: stage,
        label: visual.label,
        count: orders.filter((o) => o.stage === stage).length,
        dotClass: visual.dotClass,
      };
    }),
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {/* Sub-view Switcher: Fulfillment Orders vs Returns & RMA */}
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setSubView('orders')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                subView === 'orders'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {isAr ? 'الطلبات والتجهيز' : 'Fulfillment Orders'} ({orders.length})
            </button>
            <button
              type="button"
              onClick={() => setSubView('returns')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                subView === 'returns'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <RotateCcw className="w-3 h-3" />
              <span>{isAr ? 'المرتجعات (RMA)' : 'Returns & RMA'}</span>
              <span className="font-mono text-[11px] opacity-75">({returnsList.length})</span>
            </button>
          </div>

          {subView === 'orders' && (
            <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 overflow-x-auto">
              {filterTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStageFilter(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium whitespace-nowrap border-b-2 transition-colors cursor-pointer ${
                    stageFilter === tab.id
                      ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.dotClass && <span className={`w-2 h-2 rounded-sm shrink-0 ${tab.dotClass}`} />}
                  <span>{tab.label}</span>
                  <span className="font-mono text-[11px] tabular-nums opacity-75">({tab.count})</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            {isAr ? 'تصدير CSV' : 'Export CSV'}
          </button>
          {canOperate && subView === 'orders' && (
            <button
              type="button"
              onClick={() => {
                setWarehouseId(warehouses[0]?.id || '');
                setPickerSkuId(inventory[0]?.id || '');
                setDraftLines([]);
                setModalOpen(true);
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              {t.createOrder}
            </button>
          )}
        </div>
      </div>

      {!canOperate && (
        <div className="p-3 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
          {t.viewerReadOnlyNote}
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {subView === 'orders' ? (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4 text-start">{isAr ? 'الطلب' : 'Order'}</th>
                  <th className="py-3 px-4 text-start">{isAr ? 'العميل والوجهة' : 'Customer / Route'}</th>
                  <th className="py-3 px-4 text-start">{isAr ? 'المستودع' : 'Node'}</th>
                  <th className="py-3 px-4 text-start">{isAr ? 'الأولوية' : 'Priority'}</th>
                  <th className="py-3 px-4 text-start">{isAr ? 'المرحلة' : 'Stage'}</th>
                  <th className="py-3 px-4 text-end">{isAr ? 'الوحدات / القيمة' : 'Units / Value'}</th>
                  <th className="py-3 px-4 text-end">{isAr ? 'إجراءات' : 'Workflow'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 px-4 text-center text-slate-500 dark:text-slate-400">
                      {t.noResults}
                    </td>
                  </tr>
                ) : (
                  filtered.map((order) => {
                    const nextStage = NEXT_STAGE_MAP[order.stage];
                    const stageVisual = getStageVisual(order.stage, lang, t);
                    const nextVisual = nextStage ? getStageVisual(nextStage, lang, t) : null;
                    return (
                      <tr key={order.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-3.5 px-4">
                          <div className="font-mono font-semibold text-slate-900 dark:text-white">{order.orderNumber}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">{order.channel}</div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{order.customerName}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {order.shippingCity}, {order.shippingCountry} · {order.itemsSummary}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-mono text-slate-800 dark:text-slate-200">{order.warehouseCode}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {order.trackingNumber || order.carrier}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <StatusIndicator label={order.priority} />
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex flex-col gap-1 items-start">
                            <StatusIndicator
                              label={stageVisual.label}
                              tone={stageVisual.tone}
                              icon={stageVisual.icon}
                              title={stageVisual.title}
                            />
                            {order.returnStatus && order.returnStatus !== 'None' && (
                              <StatusIndicator label={`RMA ${order.returnStatus}`} tone="amber" />
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-end font-mono tabular-nums">
                          <div className="font-semibold text-slate-900 dark:text-white">{order.totalUnits} u</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            ${order.totalValue.toLocaleString()}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-end">
                          <div className="inline-flex items-center gap-1.5 justify-end">
                            <button
                              type="button"
                              onClick={() => setPrintOrder(order)}
                              title={isAr ? 'طباعة البوليصة وبيان التعبئة' : 'Print Label & Packing Slip'}
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>

                            {canOperate && nextStage && nextVisual ? (
                              <button
                                type="button"
                                disabled={busyId === order.id}
                                onClick={() => void handleAdvance(order)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-[11px] font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                              >
                                {nextVisual.label}
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            ) : canOperate && order.stage === 'Shipped' ? (
                              <button
                                type="button"
                                onClick={() => openRmaModal(order)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                              >
                                <RotateCcw className="w-3 h-3" />
                                {isAr ? 'مرتجع' : 'Return / RMA'}
                              </button>
                            ) : (
                              <span className="text-[11px] font-mono text-slate-400">
                                {order.stage === 'Shipped' ? 'Locked' : 'View'}
                              </span>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                disabled={busyId === order.id}
                                onClick={() => void handleDelete(order)}
                                aria-label="Delete order"
                                className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4 text-start">RMA #</th>
                  <th className="py-3 px-4 text-start">{isAr ? 'الطلب / العميل' : 'Order / Customer'}</th>
                  <th className="py-3 px-4 text-start">SKU</th>
                  <th className="py-3 px-4 text-end">{isAr ? 'الكمية' : 'Qty'}</th>
                  <th className="py-3 px-4 text-start">{isAr ? 'الحالة الفيزيائية' : 'Condition'}</th>
                  <th className="py-3 px-4 text-start">{isAr ? 'إعادة للمخزون' : 'Restocked'}</th>
                  <th className="py-3 px-4 text-start">{isAr ? 'السبب' : 'Reason'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {filteredReturns.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 px-4 text-center text-slate-500 dark:text-slate-400">
                      {isAr
                        ? 'لا توجد طلبات مرتجعات مسجلة بعد. استخدم زر "مرتجع" على أي طلب تم شحنه.'
                        : 'No RMAs recorded yet. Click "Return / RMA" on any Shipped order to process a return.'}
                    </td>
                  </tr>
                ) : (
                  filteredReturns.map((rma) => (
                    <tr key={rma.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3.5 px-4 font-mono font-semibold text-slate-900 dark:text-white">
                        {rma.rmaNumber}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-mono font-semibold text-slate-800 dark:text-slate-200">{rma.orderNumber}</div>
                        <div className="text-[11px] text-slate-500">{rma.customerName}</div>
                      </td>
                      <td className="py-3.5 px-4 font-mono">{rma.sku}</td>
                      <td className="py-3.5 px-4 text-end font-mono font-bold tabular-nums">{rma.quantity}</td>
                      <td className="py-3.5 px-4">
                        <StatusIndicator
                          label={rma.condition}
                          tone={rma.condition === 'Restockable' ? 'emerald' : 'rose'}
                        />
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusIndicator
                          label={rma.restocked ? (isAr ? 'تمت الإضافة للمخزون' : 'Restocked') : isAr ? 'تالف / غير معاد' : 'Logged'}
                          tone={rma.restocked ? 'blue' : 'slate'}
                        />
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300">{rma.reason}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create Order Modal with SKU Line-Item Allocation */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="max-w-xl w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-white">{t.createOrder}</h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateOrder} className="space-y-3">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {isAr ? 'اسم العميل' : 'Customer Name'}
                  </label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Cairo Electronics LLC"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {isAr ? 'القناة' : 'Channel'}
                  </label>
                  <select
                    value={channel}
                    onChange={(e) => setChannel(e.target.value as OrderChannel)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="Shopify">Shopify</option>
                    <option value="Amazon">Amazon</option>
                    <option value="B2B EDI">B2B EDI</option>
                    <option value="API Webhook">API Webhook</option>
                    <option value="Manual">Manual</option>
                  </select>
                </div>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {isAr ? 'المدينة' : 'City'}
                  </label>
                  <input
                    type="text"
                    required
                    value={shippingCity}
                    onChange={(e) => setShippingCity(e.target.value)}
                    placeholder="Riyadh"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {isAr ? 'الدولة' : 'Country'}
                  </label>
                  <input
                    type="text"
                    required
                    value={shippingCountry}
                    onChange={(e) => setShippingCountry(e.target.value)}
                    placeholder="Saudi Arabia"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
              </div>
              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {isAr ? 'المستودع' : 'Warehouse'}
                  </label>
                  <select
                    value={warehouseId}
                    onChange={(e) => setWarehouseId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {isAr ? 'الأولوية' : 'Priority'}
                  </label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as OrderPriority)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="Standard">Standard</option>
                    <option value="Express">Express</option>
                    <option value="SLA Critical">SLA Critical</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {isAr ? 'شركة الشحن' : 'Carrier'}
                  </label>
                  <input
                    type="text"
                    required
                    value={carrier}
                    onChange={(e) => setCarrier(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
              </div>

              {/* Real SKU Line-Item Picker (Reserves & Deducts Real Inventory) */}
              {inventory.length > 0 && (
                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2.5">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
                    {isAr ? 'اختيار أصناف من المخزون (حجز تلقائي)' : 'Allocate Inventory SKUs (Auto-Reserves Stock)'}
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={pickerSkuId}
                      onChange={(e) => setPickerSkuId(e.target.value)}
                      className="flex-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    >
                      {inventory.map((item) => {
                        const avail = Math.max(0, item.onHand - item.reserved);
                        return (
                          <option key={item.id} value={item.id}>
                            {item.sku} — {item.title} ({avail} avail · ${item.unitPrice})
                          </option>
                        );
                      })}
                    </select>
                    <input
                      type="number"
                      min={1}
                      value={pickerQty}
                      onChange={(e) => setPickerQty(Math.max(1, Number(e.target.value) || 1))}
                      className="w-20 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={handleAddLineItem}
                      className="px-3 py-1.5 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer shrink-0"
                    >
                      {isAr ? 'إضافة' : 'Add SKU'}
                    </button>
                  </div>

                  {draftLines.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      {draftLines.map((line) => (
                        <div
                          key={line.sku}
                          className="flex items-center justify-between px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
                        >
                          <span className="font-mono">
                            <strong>{line.quantity}x</strong> {line.sku} · {line.title}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveLineItem(line.sku)}
                            className="text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {isAr ? 'ملخص الأصناف (SKU x Qty)' : 'Items Summary (SKU x Qty)'}
                </label>
                <input
                  type="text"
                  required
                  value={itemsSummary}
                  onChange={(e) => setItemsSummary(e.target.value)}
                  placeholder="4x GAD-AUD-101, 2x GAD-PER-204"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {isAr ? 'إجمالي الوحدات' : 'Total Units'}
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={totalUnits}
                    onChange={(e) => setTotalUnits(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {isAr ? 'القيمة ($)' : 'Order Value ($)'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={totalValue}
                    onChange={(e) => setTotalValue(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busyId === 'create'}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                >
                  {t.createOrder}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RMA / Return Processing Modal */}
      {rmaOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-white">
                {isAr ? 'تسجيل مرتجع (RMA)' : 'Process Return (RMA)'} · {rmaOrder.orderNumber}
              </h3>
              <button
                type="button"
                onClick={() => setRmaOrder(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleProcessReturn} className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">SKU</label>
                {inventory.length > 0 ? (
                  <select
                    value={rmaSku}
                    onChange={(e) => setRmaSku(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                  >
                    {inventory.map((i) => (
                      <option key={i.id} value={i.sku}>
                        {i.sku} — {i.title}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    required
                    value={rmaSku}
                    onChange={(e) => setRmaSku(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                  />
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">{isAr ? 'الكمية المرتجعة' : 'Returned Qty'}</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={rmaQty}
                    onChange={(e) => setRmaQty(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{isAr ? 'حالة القطع' : 'Inspection Condition'}</label>
                  <select
                    value={rmaCondition}
                    onChange={(e) => {
                      const cond = e.target.value as ReturnCondition;
                      setRmaCondition(cond);
                      setRmaRestockable(cond === 'Restockable');
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="Restockable">{isAr ? 'سليم (قابل لإعادة التخزين)' : 'Restockable'}</option>
                    <option value="Damaged">{isAr ? 'تالف (Damaged)' : 'Damaged'}</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">{isAr ? 'سبب الإرجاع' : 'Return Reason'}</label>
                <input
                  type="text"
                  required
                  value={rmaReason}
                  onChange={(e) => setRmaReason(e.target.value)}
                  placeholder={isAr ? 'مثال: مقاس غير مناسب أو طلب ملغى' : 'Customer changed mind / unopened box'}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              {rmaCondition === 'Restockable' && (
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rmaRestockable}
                    onChange={(e) => setRmaRestockable(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>
                    {isAr
                      ? 'إضافة الكمية تلقائياً إلى رصيد المخزون المتاح (On Hand)'
                      : 'Automatically restock units back into inventory On Hand'}
                  </span>
                </label>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRmaOrder(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busyId === `rma_${rmaOrder.id}`}
                  className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
                >
                  {isAr ? 'تأكيد المرتجع' : 'Confirm RMA'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Shipping Label & Packing Slip Print Modal */}
      <PrintDocumentModal
        payload={printOrder ? { kind: 'order', order: printOrder, tenantName } : null}
        lang={lang}
        onClose={() => setPrintOrder(null)}
      />
    </div>
  );
}
