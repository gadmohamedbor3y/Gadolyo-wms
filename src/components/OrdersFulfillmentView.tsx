import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Download,
  Headphones,
  Layers,
  Lock,
  MessageSquarePlus,
  PackageCheck,
  PackageSearch,
  Plus,
  Printer,
  RotateCcw,
  ScanBarcode,
  Sparkles,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { getCopy } from '../i18n';
import {
  addTrackingToHoldList,
  advanceOrderStage,
  createFulfillmentRule,
  createOrder,
  createSupportTicket,
  deleteFulfillmentRule,
  deleteOrder,
  evaluateFulfillmentRules,
  processOrderReturn,
  toggleFulfillmentRule,
} from '../services/wmsService';
import type {
  FulfillmentOrder,
  FulfillmentRule,
  InventoryItem,
  Language,
  OrderChannel,
  OrderLineItem,
  OrderPriority,
  OrderStage,
  ReturnCondition,
  ReturnRequest,
  RuleActionType,
  RuleConditionField,
  ShipmentHoldEntry,
  ShipmentManifest,
  SupportTicket,
  TenantRole,
  Warehouse,
} from '../types/wms';
import { downloadCsv } from '../utils/exportCsv';
import { CustomerSupportPanel } from './CustomerSupportPanel';
import { PrintDocumentModal } from './PrintDocumentModal';
import { ShipmentsDispatchPanel } from './ShipmentsDispatchPanel';
import { StatusIndicator, type StatusTone } from './StatusIndicator';

export type FulfillmentSubView = 'orders' | 'shipments' | 'waves' | 'returns' | 'support' | 'rules';

interface OrdersFulfillmentViewProps {
  lang: Language;
  tenantId: string;
  tenantName?: string;
  actorUid: string;
  actorName: string;
  role: TenantRole;
  canOperate: boolean;
  canDelete: boolean;
  orders: FulfillmentOrder[];
  inventory: InventoryItem[];
  returnsList: ReturnRequest[];
  warehouses: Warehouse[];
  manifests: ShipmentManifest[];
  holdItems: ShipmentHoldEntry[];
  supportTickets: SupportTicket[];
  automationRules: FulfillmentRule[];
  searchQuery: string;
  initialSubView?: FulfillmentSubView;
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

function computeCarrierRates(units: number, priority: OrderPriority, country: string) {
  const baseWeight = Math.max(1, units * 1.4);
  const intlFactor = country.trim() && !/egypt|eg/i.test(country) ? 1.85 : 1.0;
  const speedMult = priority === 'SLA Critical' ? 1.45 : priority === 'Express' ? 1.2 : 1.0;

  return [
    { carrier: 'Bosta', eta: priority === 'Standard' ? '2-3 days' : 'Next day', price: Number((3.9 * intlFactor * speedMult + baseWeight * 0.45).toFixed(2)) },
    { carrier: 'Aramex', eta: priority === 'Standard' ? '2-4 days' : '1-2 days', price: Number((4.8 * intlFactor * speedMult + baseWeight * 0.55).toFixed(2)) },
    { carrier: 'DHL Express', eta: '1-2 days Air', price: Number((11.5 * intlFactor * speedMult + baseWeight * 1.15).toFixed(2)) },
    { carrier: 'FedEx Priority', eta: '1-2 days Global', price: Number((12.2 * intlFactor * speedMult + baseWeight * 1.25).toFixed(2)) },
  ].sort((a, b) => a.price - b.price);
}

export function OrdersFulfillmentView({
  lang,
  tenantId,
  tenantName = 'Gadolyo Tenant',
  actorUid,
  actorName,
  role,
  canOperate,
  canDelete,
  orders,
  inventory,
  returnsList,
  warehouses,
  manifests,
  holdItems,
  supportTickets,
  automationRules,
  searchQuery,
  initialSubView = 'orders',
}: OrdersFulfillmentViewProps) {
  const t = getCopy(lang);
  const isAr = lang === 'ar';

  const [subView, setSubView] = useState<FulfillmentSubView>(initialSubView);
  useEffect(() => {
    setSubView(initialSubView);
  }, [initialSubView]);

  const [stageFilter, setStageFilter] = useState<'ALL' | OrderStage>('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [bannerMsg, setBannerMsg] = useState('');

  // Print shipping label / packing slip modal
  const [printOrder, setPrintOrder] = useState<FulfillmentOrder | null>(null);

  // Create order form + real SKU line-item picker
  const [customerName, setCustomerName] = useState('');
  const [shippingCity, setShippingCity] = useState('');
  const [shippingCountry, setShippingCountry] = useState('');
  const [channel, setChannel] = useState<OrderChannel>('Shopify');
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id || '');
  const [priority, setPriority] = useState<OrderPriority>('Standard');
  const [carrier, setCarrier] = useState('Aramex');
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

  // Wave Pick & Scan-to-Pack state
  const [waveSelectedIds, setWaveSelectedIds] = useState<string[]>([]);
  const [packScanCode, setPackScanCode] = useState('');
  const [showWavePrint, setShowWavePrint] = useState(false);

  // Automation Rule state
  const [ruleName, setRuleName] = useState('');
  const [ruleField, setRuleField] = useState<RuleConditionField>('country');
  const [ruleCondVal, setRuleCondVal] = useState('');
  const [ruleAction, setRuleAction] = useState<RuleActionType>('assign_carrier');
  const [ruleActionVal, setRuleActionVal] = useState('');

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

  const activeHoldSet = useMemo(() => {
    const set = new Set<string>();
    for (const h of holdItems) {
      if (h.status !== 'Active') continue;
      if (h.trackingNumber) set.add(h.trackingNumber.toUpperCase());
      if (h.orderNumber) set.add(h.orderNumber.toUpperCase());
    }
    return set;
  }, [holdItems]);

  const carrierQuotes = useMemo(
    () => computeCarrierRates(totalUnits, priority, shippingCountry),
    [totalUnits, priority, shippingCountry]
  );

  const selectedWhObj = warehouses.find((w) => w.id === (warehouseId || warehouses[0]?.id)) || warehouses[0];
  const ruleEvaluation = useMemo(() => {
    if (!selectedWhObj) return null;
    return evaluateFulfillmentRules({
      rules: automationRules,
      warehouses,
      shippingCountry,
      channel,
      priority,
      totalValue,
      totalUnits,
      defaultCarrier: carrier,
      defaultWarehouse: selectedWhObj,
    });
  }, [automationRules, warehouses, shippingCountry, channel, priority, totalValue, totalUnits, carrier, selectedWhObj]);

  // Wave picking items consolidated by SKU + Bin
  const waveOrders = useMemo(
    () => orders.filter((o) => o.stage === 'Unallocated' || o.stage === 'Picking'),
    [orders]
  );
  const selectedWaveOrders = useMemo(
    () => waveOrders.filter((o) => waveSelectedIds.includes(o.id)),
    [waveOrders, waveSelectedIds]
  );
  const consolidatedWaveSkus = useMemo(() => {
    const map = new Map<string, { sku: string; title: string; bin: string; qty: number; orderNumbers: string[] }>();
    for (const ord of selectedWaveOrders) {
      if (ord.lineItems && ord.lineItems.length > 0) {
        for (const li of ord.lineItems) {
          const inv = inventory.find((i) => i.sku.toUpperCase() === li.sku.toUpperCase());
          const prev = map.get(li.sku) ?? {
            sku: li.sku,
            title: li.title,
            bin: inv?.primaryBin || 'UNASSIGNED',
            qty: 0,
            orderNumbers: [],
          };
          prev.qty += li.quantity;
          if (!prev.orderNumbers.includes(ord.orderNumber)) prev.orderNumbers.push(ord.orderNumber);
          map.set(li.sku, prev);
        }
      } else {
        const key = ord.itemsSummary;
        const prev = map.get(key) ?? {
          sku: 'CUSTOM',
          title: ord.itemsSummary,
          bin: ord.warehouseCode,
          qty: 0,
          orderNumbers: [],
        };
        prev.qty += ord.totalUnits;
        prev.orderNumbers.push(ord.orderNumber);
        map.set(key, prev);
      }
    }
    return Array.from(map.values()).sort((a, b) => a.bin.localeCompare(b.bin));
  }, [selectedWaveOrders, inventory]);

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
    const wh = ruleEvaluation?.warehouse || warehouses.find((w) => w.id === (warehouseId || warehouses[0]?.id));
    if (!wh) {
      setErrorMsg(isAr ? 'أنشئ مستودعاً أولاً قبل إضافة الطلبات.' : 'Create a warehouse facility first.');
      return;
    }
    const finalCarrier = ruleEvaluation?.carrier || carrier;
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
        carrier: finalCarrier,
        itemsSummary,
        lineItems: draftLines,
        inventory,
        totalUnits,
        totalValue,
        actorUid,
        actorName,
      });
      if (ruleEvaluation?.autoHoldReason) {
        await addTrackingToHoldList({
          tenantId,
          trackingNumber: `${customerName.slice(0, 12).toUpperCase().replace(/\s+/g, '')}-${Date.now().toString().slice(-4)}`,
          orderNumber: '',
          category: 'CS Request',
          reason: ruleEvaluation.autoHoldReason,
          actorUid,
          actorName,
        });
      }
      setModalOpen(false);
      setCustomerName('');
      setShippingCity('');
      setShippingCountry('');
      setItemsSummary('');
      setDraftLines([]);
      if (ruleEvaluation && ruleEvaluation.matchedRuleNames.length > 0) {
        setBannerMsg(`Order created · Automation rules applied: ${ruleEvaluation.matchedRuleNames.join(', ')}`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create order.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleAdvance(order: FulfillmentOrder) {
    const nextStage = NEXT_STAGE_MAP[order.stage];
    if (!nextStage) return;
    if (
      nextStage === 'Shipped' &&
      (activeHoldSet.has(order.orderNumber.toUpperCase()) ||
        (order.trackingNumber && activeHoldSet.has(order.trackingNumber.toUpperCase())))
    ) {
      setErrorMsg(`BLOCKED: ${order.orderNumber} is currently on the Dispatch Hold List. Release the hold before shipping.`);
      return;
    }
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

  async function handleQuickHoldOrder(order: FulfillmentOrder) {
    const code = order.trackingNumber || order.orderNumber;
    setBusyId(`hold_${order.id}`);
    try {
      await addTrackingToHoldList({
        tenantId,
        trackingNumber: code,
        orderId: order.id,
        orderNumber: order.orderNumber,
        category: 'CS Request',
        reason: `Placed on Hold from Fulfillment table (${order.customerName})`,
        actorUid,
        actorName,
      });
      setBannerMsg(`${code} added to Hold List. Dispatch scanners will strictly block it.`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleQuickSupportTicket(order: FulfillmentOrder) {
    setBusyId(`tkt_${order.id}`);
    try {
      await createSupportTicket({
        tenantId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        trackingNumber: order.trackingNumber,
        customerName: order.customerName,
        category: 'Late Delivery',
        priority: 'High',
        subject: `Support follow-up on ${order.orderNumber}`,
        initialNote: `Opened directly from Fulfillment Pipeline (${order.stage} · ${order.carrier}).`,
        actorUid,
        actorName,
      });
      setSubView('support');
    } finally {
      setBusyId(null);
    }
  }

  function openRmaModal(order: FulfillmentOrder) {
    const defaultSku = order.lineItems?.[0]?.sku || inventory[0]?.sku || '';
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
      const matchedInv = inventory.find((i) => i.sku.toUpperCase() === rmaSku.trim().toUpperCase());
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

  async function handleStartWavePicking() {
    if (!canOperate || selectedWaveOrders.length === 0) return;
    setBusyId('wave_start');
    try {
      for (const ord of selectedWaveOrders) {
        if (ord.stage === 'Unallocated') {
          await advanceOrderStage({
            tenantId,
            orderId: ord.id,
            orderNumber: ord.orderNumber,
            nextStage: 'Picking',
            carrier: ord.carrier,
            trackingNumber: ord.trackingNumber || `GDY-${Math.floor(10000000 + Math.random() * 89999999)}`,
            lineItems: ord.lineItems,
            inventory,
            actorUid,
            actorName,
          });
        }
      }
      setBannerMsg(`Wave started across ${selectedWaveOrders.length} orders · tracking barcodes assigned.`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleScanToPack(e: FormEvent) {
    e.preventDefault();
    const clean = packScanCode.trim().toUpperCase();
    if (!clean || !canOperate) return;
    const match = orders.find(
      (o) =>
        o.orderNumber.toUpperCase() === clean ||
        (o.trackingNumber && o.trackingNumber.toUpperCase() === clean)
    );
    if (!match) {
      setErrorMsg(`No order found matching "${clean}".`);
      return;
    }
    if (match.stage === 'Packed' || match.stage === 'Shipped') {
      setBannerMsg(`${match.orderNumber} is already ${match.stage}.`);
      setPackScanCode('');
      return;
    }
    setBusyId(`pack_${match.id}`);
    try {
      await advanceOrderStage({
        tenantId,
        orderId: match.id,
        orderNumber: match.orderNumber,
        nextStage: 'Packed',
        carrier: match.carrier,
        trackingNumber: match.trackingNumber || `GDY-${Math.floor(10000000 + Math.random() * 89999999)}`,
        lineItems: match.lineItems,
        inventory,
        actorUid,
        actorName,
      });
      setBannerMsg(`Verified & Packed ${match.orderNumber} (${match.customerName}). Ready for Dispatch Scan.`);
      setPackScanCode('');
    } finally {
      setBusyId(null);
    }
  }

  async function handleAddRule(e: FormEvent) {
    e.preventDefault();
    if (!canOperate || !ruleName.trim() || !ruleCondVal.trim() || !ruleActionVal.trim()) return;
    setBusyId('rule_add');
    try {
      await createFulfillmentRule({
        tenantId,
        name: ruleName,
        conditionField: ruleField,
        conditionValue: ruleCondVal,
        actionType: ruleAction,
        actionValue: ruleActionVal,
        actorUid,
        actorName,
      });
      setRuleName('');
      setRuleCondVal('');
      setRuleActionVal('');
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
    { id: 'ALL', label: isAr ? 'الكل' : 'All', count: orders.length },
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

  const activeHoldCount = holdItems.filter((h) => h.status === 'Active').length;
  const openTicketsCount = supportTickets.filter((tk) => tk.status !== 'Resolved' && tk.status !== 'Closed').length;

  return (
    <div className="space-y-4">
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setSubView('orders')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              subView === 'orders'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            Fulfillment Orders ({orders.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('shipments')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              subView === 'shipments'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <ScanBarcode className="w-3.5 h-3.5 text-indigo-500" />
            Shipments & Hold List ({activeHoldCount})
          </button>
          <button
            type="button"
            onClick={() => setSubView('waves')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              subView === 'waves'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Layers className="w-3.5 h-3.5 text-blue-500" />
            Wave Pick & Scan-Pack ({waveOrders.length})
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
            <RotateCcw className="w-3.5 h-3.5" />
            Returns & RMA ({returnsList.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('support')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              subView === 'support'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Headphones className="w-3.5 h-3.5 text-emerald-500" />
            Customer Support ({openTicketsCount})
          </button>
          <button
            type="button"
            onClick={() => setSubView('rules')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              subView === 'rules'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            Automation Rules ({automationRules.length})
          </button>
        </div>

        {(subView === 'orders' || subView === 'returns') && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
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
        )}
      </div>

      {!canOperate && (
        <div className="p-3 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
          {t.viewerReadOnlyNote}
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg('')}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {bannerMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between">
          <span>{bannerMsg}</span>
          <button type="button" onClick={() => setBannerMsg('')}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {subView === 'shipments' && (
        <ShipmentsDispatchPanel
          tenantId={tenantId}
          tenantName={tenantName}
          userUid={actorUid}
          userName={actorName}
          role={role}
          orders={orders}
          inventory={inventory}
          manifests={manifests}
          holdItems={holdItems}
          searchQuery={searchQuery}
        />
      )}

      {subView === 'support' && (
        <CustomerSupportPanel
          tenantId={tenantId}
          userUid={actorUid}
          userName={actorName}
          role={role}
          orders={orders}
          inventory={inventory}
          tickets={supportTickets}
          holdItems={holdItems}
          searchQuery={searchQuery}
        />
      )}

      {subView === 'waves' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Select Orders for Batch/Wave Pick */}
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Wave / Batch Picking Queue ({waveOrders.length})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Select multiple Unallocated or Picking orders to generate a consolidated Bin/SKU pick list.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setWaveSelectedIds(
                      waveSelectedIds.length === waveOrders.length ? [] : waveOrders.map((o) => o.id)
                    )
                  }
                  className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium"
                >
                  {waveSelectedIds.length === waveOrders.length ? 'Deselect All' : 'Select All'}
                </button>
                {canOperate && (
                  <button
                    type="button"
                    disabled={selectedWaveOrders.length === 0 || busyId === 'wave_start'}
                    onClick={handleStartWavePicking}
                    className="px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-40"
                  >
                    Start Wave ({selectedWaveOrders.length})
                  </button>
                )}
              </div>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[420px] overflow-y-auto">
              {waveOrders.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  All active orders are already Packed or Shipped.
                </div>
              ) : (
                waveOrders.map((ord) => {
                  const checked = waveSelectedIds.includes(ord.id);
                  return (
                    <label
                      key={ord.id}
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer text-xs"
                    >
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setWaveSelectedIds((prev) =>
                              prev.includes(ord.id) ? prev.filter((id) => id !== ord.id) : [...prev, ord.id]
                            )
                          }
                          className="rounded border-slate-300 text-blue-600"
                        />
                        <div>
                          <div className="font-mono font-semibold text-slate-900 dark:text-white">
                            {ord.orderNumber}{' '}
                            <span className="text-slate-400 font-normal">
                              · {ord.trackingNumber || 'No Tracking Yet'}
                            </span>
                          </div>
                          <div className="text-slate-500">
                            {ord.customerName} · {ord.itemsSummary}
                          </div>
                        </div>
                      </div>
                      <div className="text-right font-mono">
                        <div className="font-semibold">{ord.totalUnits} u</div>
                        <div className="text-[11px] text-slate-400">{ord.stage}</div>
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Consolidated Pick Sheet + Scan-to-Pack */}
          <div className="lg:col-span-5 space-y-5">
            <form
              onSubmit={handleScanToPack}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
            >
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                Scan-to-Pack Station
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Scan an Order # or Tracking # after picking to mark the package <strong>Packed</strong>.
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  disabled={!canOperate}
                  value={packScanCode}
                  onChange={(e) => setPackScanCode(e.target.value)}
                  placeholder="Scan ORD-1001 or GDY-..."
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs"
                />
                <button
                  type="submit"
                  disabled={!canOperate || !packScanCode.trim()}
                  className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-40"
                >
                  Verify & Pack
                </button>
              </div>
            </form>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Consolidated Wave Pick Sheet ({consolidatedWaveSkus.length} SKUs)
                </h3>
                {consolidatedWaveSkus.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowWavePrint(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Print Pick List
                  </button>
                )}
              </div>
              {consolidatedWaveSkus.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">
                  Select orders on the left to compute grouped Bin pick quantities.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {consolidatedWaveSkus.map((row) => (
                    <div key={`${row.sku}-${row.bin}`} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-mono font-semibold text-slate-900 dark:text-white">
                          {row.bin} · {row.sku}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {row.title} ({row.orderNumbers.join(', ')})
                        </div>
                      </div>
                      <span className="font-mono font-bold text-sm text-indigo-600 dark:text-indigo-400">
                        x{row.qty}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {subView === 'rules' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={handleAddRule}
            className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 h-fit"
          >
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-500" />
              Create Fulfillment Automation Rule
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Auto-route orders to carriers/warehouses or flag high-risk shipments onto the Hold List on creation.
            </p>
            <div>
              <label className="block text-xs font-medium mb-1">Rule Name *</label>
              <input
                type="text"
                required
                disabled={!canOperate}
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                placeholder="e.g. Route KSA Express via DHL"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">IF Field</label>
                <select
                  value={ruleField}
                  onChange={(e) => setRuleField(e.target.value as RuleConditionField)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="country">Shipping Country contains</option>
                  <option value="channel">Sales Channel equals</option>
                  <option value="priority">Order Priority equals</option>
                  <option value="minValue">Order Value &gt;= ($)</option>
                  <option value="minUnits">Total Units &gt;=</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Matches Value *</label>
                <input
                  type="text"
                  required
                  value={ruleCondVal}
                  onChange={(e) => setRuleCondVal(e.target.value)}
                  placeholder="Saudi Arabia / Shopify / 500"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">THEN Action</label>
                <select
                  value={ruleAction}
                  onChange={(e) => setRuleAction(e.target.value as RuleActionType)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="assign_carrier">Assign Carrier</option>
                  <option value="assign_warehouse">Route to Warehouse Code</option>
                  <option value="require_signature">Require Signature on Delivery</option>
                  <option value="auto_hold">Auto-Place on Hold List</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Action Value *</label>
                <input
                  type="text"
                  required
                  value={ruleActionVal}
                  onChange={(e) => setRuleActionVal(e.target.value)}
                  placeholder="DHL Express / CAI-01 / High-Value Review"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={!canOperate || busyId === 'rule_add'}
              className="w-full py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-40"
            >
              Save Automation Rule
            </button>
          </form>

          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Active Routing & Hold Rules ({automationRules.length})
              </h3>
            </div>
            {automationRules.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No automation rules configured yet. Create your first ShipStation-style rule on the left.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {automationRules.map((rule) => (
                  <div key={rule.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">{rule.name}</div>
                      <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                        IF <span className="text-indigo-600 dark:text-indigo-400">{rule.conditionField}</span> ≈ "{rule.conditionValue}" →{' '}
                        <span className="text-emerald-600 dark:text-emerald-400">{rule.actionType}</span> ("{rule.actionValue}")
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleFulfillmentRule({ tenantId, rule })}
                        className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold ${
                          rule.enabled
                            ? 'border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                            : 'border-slate-300 text-slate-500'
                        }`}
                      >
                        {rule.enabled ? 'Enabled' : 'Paused'}
                      </button>
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => deleteFulfillmentRule({ tenantId, rule })}
                          className="p-1.5 text-slate-400 hover:text-rose-500"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {subView === 'orders' && (
        <>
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

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4 text-start">Order</th>
                    <th className="py-3 px-4 text-start">Customer / Route</th>
                    <th className="py-3 px-4 text-start">Node / Tracking</th>
                    <th className="py-3 px-4 text-start">Priority</th>
                    <th className="py-3 px-4 text-start">Stage</th>
                    <th className="py-3 px-4 text-end">Units / Value</th>
                    <th className="py-3 px-4 text-end">Workflow</th>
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
                      const isHeld =
                        activeHoldSet.has(order.orderNumber.toUpperCase()) ||
                        (order.trackingNumber && activeHoldSet.has(order.trackingNumber.toUpperCase()));
                      return (
                        <tr key={order.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-3.5 px-4">
                            <div className="font-mono font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                              <span>{order.orderNumber}</span>
                              {isHeld && (
                                <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400">HOLD</span>
                              )}
                            </div>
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
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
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
                                title="Print Label & Packing Slip"
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                <Printer className="w-3.5 h-3.5" />
                              </button>
                              {canOperate && !isHeld && (
                                <button
                                  type="button"
                                  disabled={busyId === `hold_${order.id}`}
                                  onClick={() => void handleQuickHoldOrder(order)}
                                  title="Put Tracking on Hold List"
                                  className="p-1.5 rounded-md border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                                >
                                  <Lock className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {canOperate && (
                                <button
                                  type="button"
                                  disabled={busyId === `tkt_${order.id}`}
                                  onClick={() => void handleQuickSupportTicket(order)}
                                  title="Open Customer Support Ticket"
                                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  <MessageSquarePlus className="w-3.5 h-3.5" />
                                </button>
                              )}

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
                                  Return / RMA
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
        </>
      )}

      {subView === 'returns' && (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4 text-start">RMA #</th>
                  <th className="py-3 px-4 text-start">Order / Customer</th>
                  <th className="py-3 px-4 text-start">SKU</th>
                  <th className="py-3 px-4 text-end">Qty</th>
                  <th className="py-3 px-4 text-start">Condition</th>
                  <th className="py-3 px-4 text-start">Restocked</th>
                  <th className="py-3 px-4 text-start">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {filteredReturns.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 px-4 text-center text-slate-500 dark:text-slate-400">
                      No RMAs recorded yet. Click "Return / RMA" on any Shipped order to process a return.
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
                          label={rma.restocked ? 'Restocked' : 'Logged'}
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

      {/* Create Order Modal with SKU Line-Item Allocation + Carrier Rate Shopping + Rules Preview */}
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
                    Customer Name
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
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Channel</label>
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
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">City</label>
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
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Country</label>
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
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Warehouse</label>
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
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Priority</label>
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
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Carrier</label>
                  <input
                    type="text"
                    required
                    value={carrier}
                    onChange={(e) => setCarrier(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
              </div>

              {/* Rate Shopping Comparison Strip */}
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
                  Live Carrier Rate Shopping Estimator (Click to Assign)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {carrierQuotes.map((qItem) => (
                    <button
                      key={qItem.carrier}
                      type="button"
                      onClick={() => setCarrier(qItem.carrier)}
                      className={`text-left p-2 rounded-md border text-[11px] transition-colors ${
                        carrier.toLowerCase() === qItem.carrier.toLowerCase()
                          ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                      }`}
                    >
                      <div className="font-semibold">{qItem.carrier}</div>
                      <div className="font-mono text-emerald-600 dark:text-emerald-400 font-bold">${qItem.price}</div>
                      <div className="text-[10px] text-slate-400">{qItem.eta}</div>
                    </button>
                  ))}
                </div>
              </div>

              {ruleEvaluation && ruleEvaluation.matchedRuleNames.length > 0 && (
                <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-200">
                  <strong>Automation Rules Matched:</strong> {ruleEvaluation.matchedRuleNames.join(', ')} → Carrier{' '}
                  <strong>{ruleEvaluation.carrier}</strong> · Node <strong>{ruleEvaluation.warehouse.code}</strong>
                  {ruleEvaluation.autoHoldReason ? ` · AUTO-HOLD (${ruleEvaluation.autoHoldReason})` : ''}
                </div>
              )}

              {/* Real SKU Line-Item Picker */}
              {inventory.length > 0 && (
                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2.5">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
                    Allocate Inventory SKUs (Auto-Reserves Stock)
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
                      Add SKU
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
                  Items Summary (SKU x Qty)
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
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Total Units</label>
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
                    Order Value ($)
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
                Process Return (RMA) · {rmaOrder.orderNumber}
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
                  <label className="block text-xs font-medium mb-1">Returned Qty</label>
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
                  <label className="block text-xs font-medium mb-1">Inspection Condition</label>
                  <select
                    value={rmaCondition}
                    onChange={(e) => {
                      const cond = e.target.value as ReturnCondition;
                      setRmaCondition(cond);
                      setRmaRestockable(cond === 'Restockable');
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="Restockable">Restockable</option>
                    <option value="Damaged">Damaged</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Return Reason</label>
                <input
                  type="text"
                  required
                  value={rmaReason}
                  onChange={(e) => setRmaReason(e.target.value)}
                  placeholder="Customer changed mind / unopened box"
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
                  <span>Automatically restock units back into inventory On Hand</span>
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
                  Confirm RMA
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable Wave Pick List Modal */}
      {showWavePrint && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4 overflow-y-auto print:bg-white print:p-0">
          <div className="bg-white text-slate-900 rounded-xl max-w-2xl w-full p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-lg font-bold">Consolidated Wave Pick Sheet · {tenantName}</h3>
                <p className="text-xs text-slate-500 font-mono">
                  Orders: {selectedWaveOrders.map((o) => o.orderNumber).join(', ')}
                </p>
              </div>
              <div className="flex items-center gap-2 print:hidden">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold"
                >
                  Print Wave Sheet
                </button>
                <button type="button" onClick={() => setShowWavePrint(false)} className="p-1 text-slate-500">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <table className="w-full text-left text-xs border border-slate-200">
              <thead className="bg-slate-100 uppercase text-[10px]">
                <tr>
                  <th className="px-3 py-2 border-b">Bin Location</th>
                  <th className="px-3 py-2 border-b">SKU</th>
                  <th className="px-3 py-2 border-b">Item</th>
                  <th className="px-3 py-2 border-b">Orders</th>
                  <th className="px-3 py-2 border-b text-right">Pick Qty</th>
                </tr>
              </thead>
              <tbody>
                {consolidatedWaveSkus.map((r) => (
                  <tr key={`${r.sku}-${r.bin}`} className="border-b border-slate-200">
                    <td className="px-3 py-2 font-mono font-bold">{r.bin}</td>
                    <td className="px-3 py-2 font-mono">{r.sku}</td>
                    <td className="px-3 py-2">{r.title}</td>
                    <td className="px-3 py-2 font-mono">{r.orderNumbers.join(', ')}</td>
                    <td className="px-3 py-2 text-right font-mono font-bold">{r.qty}</td>
                  </tr>
                ))}
              </tbody>
            </table>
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
