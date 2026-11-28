import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Barcode,
  Camera,
  Check,
  Clock,
  Copy,
  Download,
  History,
  Package,
  Plus,
  Printer,
  Search,
  SlidersHorizontal,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import { getCopy } from '../i18n';
import {
  adjustInventoryStock,
  applyGlobalInventoryThreshold,
  createInventoryItem,
  deleteInventoryItem,
  fetchSkuAuditLogs,
} from '../services/wmsService';
import type { AuditLog, InventoryItem, Language, Warehouse } from '../types/wms';
import { downloadCsv } from '../utils/exportCsv';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import { PrintDocumentModal } from './PrintDocumentModal';
import { StatusIndicator } from './StatusIndicator';

type ThresholdMode = 'sku' | 'global';
type StockFilter = 'all' | 'warnings';

export interface InventoryAlertIntent {
  filter: 'all' | 'warnings';
  sku?: string;
  nonce: number;
}

interface InventoryCatalogViewProps {
  lang: Language;
  tenantId: string;
  tenantName?: string;
  actorUid: string;
  actorName: string;
  canOperate: boolean;
  canManage: boolean;
  inventory: InventoryItem[];
  warehouses: Warehouse[];
  auditLogs: AuditLog[];
  searchQuery: string;
  alertIntent?: InventoryAlertIntent | null;
}

export function InventoryCatalogView({
  lang,
  tenantId,
  tenantName,
  actorUid,
  actorName,
  canOperate,
  canManage,
  inventory,
  warehouses,
  auditLogs,
  searchQuery,
  alertIntent,
}: InventoryCatalogViewProps) {
  const t = getCopy(lang);
  const isAr = lang === 'ar';

  const [addModal, setAddModal] = useState(false);
  const [adjustTarget, setAdjustTarget] = useState<InventoryItem | null>(null);
  const [historyTarget, setHistoryTarget] = useState<InventoryItem | null>(null);
  const [printItem, setPrintItem] = useState<InventoryItem | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [fetchedHistoryLogs, setFetchedHistoryLogs] = useState<AuditLog[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [appliedNotice, setAppliedNotice] = useState('');
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  // Configurable stock threshold warning state (persisted per tenant)
  const [thresholdMode, setThresholdMode] = useState<ThresholdMode>(() => {
    const saved = localStorage.getItem(`gadolyo_threshold_mode_${tenantId}`);
    return saved === 'global' ? 'global' : 'sku';
  });
  const [globalMinLevel, setGlobalMinLevel] = useState<number>(() => {
    const saved = Number(localStorage.getItem(`gadolyo_threshold_min_${tenantId}`));
    return Number.isFinite(saved) && saved >= 0 && localStorage.getItem(`gadolyo_threshold_min_${tenantId}`) !== null
      ? Math.round(saved)
      : 30;
  });
  const [stockFilter, setStockFilter] = useState<StockFilter>(() => alertIntent?.filter ?? 'all');
  const [highlightedSku, setHighlightedSku] = useState<string | null>(() => alertIntent?.sku ?? null);
  const [barcodeQuery, setBarcodeQuery] = useState('');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  useEffect(() => {
    if (!alertIntent) return;
    setStockFilter(alertIntent.filter);
    setHighlightedSku(alertIntent.sku ?? null);
    if (alertIntent.sku) {
      const targetSku = alertIntent.sku;
      const timer = window.setTimeout(() => {
        const row = document.querySelector(`[data-sku-row="${CSS.escape(targetSku)}"]`);
        row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 60);
      return () => window.clearTimeout(timer);
    }
  }, [alertIntent]);

  useEffect(() => {
    localStorage.setItem(`gadolyo_threshold_mode_${tenantId}`, thresholdMode);
  }, [tenantId, thresholdMode]);

  useEffect(() => {
    localStorage.setItem(`gadolyo_threshold_min_${tenantId}`, String(Math.max(0, globalMinLevel)));
  }, [tenantId, globalMinLevel]);

  useEffect(() => {
    if (!historyTarget) {
      setFetchedHistoryLogs([]);
      setHistoryLoading(false);
      return;
    }
    let active = true;
    setHistoryLoading(true);
    void fetchSkuAuditLogs(tenantId, historyTarget.sku)
      .then((logs) => {
        if (!active) return;
        setFetchedHistoryLogs(logs);
      })
      .catch(() => {
        if (!active) return;
        setFetchedHistoryLogs([]);
      })
      .finally(() => {
        if (active) setHistoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tenantId, historyTarget]);

  const skuAuditHistory = useMemo(() => {
    if (!historyTarget) return [];
    const targetSku = historyTarget.sku.trim().toUpperCase();
    const liveMatches = auditLogs.filter(
      (log) =>
        log.entityType === 'Inventory' &&
        (log.entityLabel.trim().toUpperCase() === targetSku ||
          log.actionType === 'THRESHOLD_POLICY_APPLIED')
    );
    const byId = new Map<string, AuditLog>();
    for (const log of fetchedHistoryLogs) byId.set(log.id, log);
    for (const log of liveMatches) byId.set(log.id, log);

    return Array.from(byId.values()).sort(
      (a, b) => (b.createdAt?.toMillis?.() ?? Date.now()) - (a.createdAt?.toMillis?.() ?? Date.now())
    );
  }, [historyTarget, auditLogs, fetchedHistoryLogs]);

  function formatAuditTimestamp(log: AuditLog): string {
    const dt = typeof log.createdAt?.toDate === 'function' ? log.createdAt.toDate() : null;
    if (!dt) return isAr ? 'الآن' : 'Just now';
    return new Intl.DateTimeFormat(isAr ? 'ar-EG' : 'en-US', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(dt);
  }

  function formatAuditActionLabel(actionType: string): string {
    switch (actionType) {
      case 'CYCLE_COUNT':
        return isAr ? 'تعديل مخزون / جرد' : 'Stock Adjustment';
      case 'SKU_CREATED':
        return isAr ? 'تسجيل الصنف' : 'SKU Registered';
      case 'THRESHOLD_POLICY_APPLIED':
        return isAr ? 'تحديث الحد الأدنى' : 'Threshold Policy';
      case 'SKU_DELETED':
        return isAr ? 'حذف الصنف' : 'SKU Removed';
      default:
        return actionType;
    }
  }

  // Add SKU form state
  const [sku, setSku] = useState('');
  const [title, setTitle] = useState('');
  const [barcode, setBarcode] = useState('');
  const [category, setCategory] = useState('Electronics');
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id || '');
  const [primaryBin, setPrimaryBin] = useState('A-01-R01');
  const [unitCost, setUnitCost] = useState(25);
  const [unitPrice, setUnitPrice] = useState(79);
  const [weightLbs, setWeightLbs] = useState(1.2);
  const [onHand, setOnHand] = useState(100);
  const [reorderPoint, setReorderPoint] = useState(30);

  // Inventory details & cycle count modal state
  const [adjBarcode, setAdjBarcode] = useState('');
  const [adjOnHand, setAdjOnHand] = useState(0);
  const [adjReserved, setAdjReserved] = useState(0);
  const [adjBin, setAdjBin] = useState('');
  const [adjReorderPoint, setAdjReorderPoint] = useState(0);

  function openDetailsModal(item: InventoryItem) {
    setErrorMsg('');
    setAdjustTarget(item);
    setAdjBarcode(item.barcode);
    setAdjOnHand(item.onHand);
    setAdjReserved(item.reserved);
    setAdjBin(item.primaryBin);
    setAdjReorderPoint(item.reorderPoint);
  }

  function copyCode(value: string) {
    void navigator.clipboard?.writeText(value).then(() => {
      setCopiedCode(value);
      window.setTimeout(() => {
        setCopiedCode((prev) => (prev === value ? null : prev));
      }, 1600);
    });
  }

  function getEffectiveMin(item: InventoryItem): number {
    return thresholdMode === 'global' ? Math.max(0, globalMinLevel) : Math.max(0, item.reorderPoint);
  }

  function isBelowThreshold(item: InventoryItem): boolean {
    const available = Math.max(0, item.onHand - item.reserved);
    const minLevel = getEffectiveMin(item);
    return available < minLevel;
  }

  const q = searchQuery.trim().toLowerCase();
  const bq = barcodeQuery.trim().toLowerCase();
  const searched = inventory.filter((item) => {
    const matchesHeaderSearch =
      !q ||
      item.sku.toLowerCase().includes(q) ||
      item.title.toLowerCase().includes(q) ||
      item.barcode.toLowerCase().includes(q) ||
      item.primaryBin.toLowerCase().includes(q);
    const matchesBarcodeLookup =
      !bq ||
      item.barcode.toLowerCase().includes(bq) ||
      item.sku.toLowerCase().includes(bq);
    return matchesHeaderSearch && matchesBarcodeLookup;
  });

  const exactBarcodeMatch = useMemo(() => {
    if (!bq) return null;
    return (
      inventory.find(
        (item) => item.barcode.toLowerCase() === bq || item.sku.toLowerCase() === bq
      ) ?? null
    );
  }, [inventory, bq]);

  const warningItems = searched.filter(isBelowThreshold);
  const outOfStockCount = warningItems.filter((item) => Math.max(0, item.onHand - item.reserved) === 0).length;
  const filtered = stockFilter === 'warnings' ? warningItems : searched;

  function handleBarcodeLookupSubmit(e: FormEvent) {
    e.preventDefault();
    const target = exactBarcodeMatch ?? (filtered.length === 1 ? filtered[0] : null);
    if (!target) return;
    setHighlightedSku(target.sku);
    const row = document.querySelector(`[data-sku-row="${CSS.escape(target.sku)}"]`);
    row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function handleCameraBarcodeDetected(code: string) {
    const clean = code.trim();
    setBarcodeQuery(clean);
    const qLower = clean.toLowerCase();
    const matched = inventory.find(
      (item) => item.barcode.toLowerCase() === qLower || item.sku.toLowerCase() === qLower
    );
    if (matched) {
      setHighlightedSku(matched.sku);
      window.setTimeout(() => {
        const row = document.querySelector(`[data-sku-row="${CSS.escape(matched.sku)}"]`);
        row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 60);
    }
  }

  function handleExportCsv() {
    downloadCsv(
      `gadolyo-inventory-${tenantId}.csv`,
      [
        'SKU',
        'Title',
        'Barcode',
        'Category',
        'Warehouse',
        'Bin',
        'Unit Cost',
        'Unit Price',
        'On Hand',
        'Reserved',
        'Available',
        'Min Level',
      ],
      filtered.map((item) => [
        item.sku,
        item.title,
        item.barcode,
        item.category,
        item.warehouseCode,
        item.primaryBin,
        item.unitCost,
        item.unitPrice,
        item.onHand,
        item.reserved,
        Math.max(0, item.onHand - item.reserved),
        getEffectiveMin(item),
      ])
    );
  }

  async function handleAddSku(e: FormEvent) {
    e.preventDefault();
    const wh = warehouses.find((w) => w.id === (warehouseId || warehouses[0]?.id));
    if (!wh) {
      setErrorMsg(isAr ? 'أضف مستودعاً أولاً.' : 'Create a warehouse first.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    try {
      await createInventoryItem({
        tenantId,
        sku,
        title,
        barcode: barcode || `890${Math.floor(100000000 + Math.random() * 899999999)}`,
        category,
        imageUrl: '/src/assets/images/product_wireless_headphones_1795631243329.jpg',
        warehouseId: wh.id,
        warehouseCode: wh.code,
        primaryBin,
        unitCost,
        unitPrice,
        weightLbs,
        onHand,
        reorderPoint,
        actorUid,
        actorName,
      });
      setAddModal(false);
      setSku('');
      setTitle('');
      setBarcode('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to register SKU.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAdjustSubmit(e: FormEvent) {
    e.preventDefault();
    if (!adjustTarget) return;
    const trimmedBarcode = adjBarcode.trim();
    if (canManage && trimmedBarcode.length < 2) {
      setErrorMsg(isAr ? 'يجب أن يكون الباركود مكوناً من حرفين على الأقل.' : 'Barcode must be at least 2 characters.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    try {
      await adjustInventoryStock({
        tenantId,
        itemId: adjustTarget.id,
        sku: adjustTarget.sku,
        onHand: adjOnHand,
        reserved: adjReserved,
        primaryBin: adjBin,
        barcode: canManage && trimmedBarcode !== adjustTarget.barcode ? trimmedBarcode : undefined,
        reorderPoint: canManage ? adjReorderPoint : undefined,
        actorUid,
        actorName,
      });
      setAdjustTarget(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to adjust stock.');
    } finally {
      setBusy(false);
    }
  }

  async function handleApplyGlobalToCatalog() {
    if (!canManage || inventory.length === 0) return;
    setBusy(true);
    setErrorMsg('');
    setAppliedNotice('');
    try {
      const targetLevel = Math.max(0, Math.round(globalMinLevel));
      await applyGlobalInventoryThreshold({
        tenantId,
        itemIds: inventory.map((item) => item.id),
        reorderPoint: targetLevel,
        actorUid,
        actorName,
      });
      setAppliedNotice(
        isAr
          ? `تم حفظ الحد الأدنى (${targetLevel}) لجميع الأصناف.`
          : `Saved minimum threshold (${targetLevel}) to all ${inventory.length} SKUs.`
      );
      setTimeout(() => setAppliedNotice(''), 3000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to apply threshold across catalog.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(item: InventoryItem) {
    setBusy(true);
    try {
      await deleteInventoryItem({
        tenantId,
        itemId: item.id,
        sku: item.sku,
        actorUid,
        actorName,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not delete SKU.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Top Summary & Actions Row */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {searched.length} SKUs · {searched.reduce((sum, item) => sum + item.onHand, 0).toLocaleString()}{' '}
            {isAr ? 'وحدة متاحة فعلياً' : 'units on hand'}
          </div>

          {/* Segmented Filter: All vs Warnings */}
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setStockFilter('all')}
              className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                stockFilter === 'all'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {isAr ? 'كل الأصناف' : 'All SKUs'} ({searched.length})
            </button>
            <button
              type="button"
              onClick={() => setStockFilter('warnings')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                stockFilter === 'warnings'
                  ? 'bg-amber-600 text-white border border-amber-600'
                  : warningItems.length > 0
                    ? 'text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <AlertTriangle className="w-3 h-3" />
              <span>{isAr ? 'تنبيهات النقص' : 'Low Stock Alerts'}</span>
              <span className="font-mono tabular-nums">({warningItems.length})</span>
            </button>
          </div>
        </div>

        {/* Configurable Minimum Stock Threshold Policy Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setThresholdMode('sku')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                thresholdMode === 'sku'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {isAr ? 'حد كل صنف' : 'Per-SKU Min'}
            </button>
            <button
              type="button"
              onClick={() => setThresholdMode('global')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                thresholdMode === 'global'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {isAr ? 'حد أدنى موحّد' : 'Custom Global Min'}
            </button>
          </div>

          {thresholdMode === 'global' && (
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <label
                htmlFor="global-min-threshold"
                className="text-[11px] font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap"
              >
                {isAr ? 'الحد الأدنى:' : 'Min Level:'}
              </label>
              <input
                id="global-min-threshold"
                type="number"
                min={0}
                max={10000000}
                value={globalMinLevel}
                onChange={(e) => setGlobalMinLevel(Math.max(0, Number(e.target.value) || 0))}
                className="w-20 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono font-semibold tabular-nums text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              {canManage && inventory.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleApplyGlobalToCatalog()}
                  className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  {isAr ? 'تطبيق على الكل' : 'Save to All SKUs'}
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            {isAr ? 'تصدير CSV' : 'Export CSV'}
          </button>

          {canManage && (
            <button
              type="button"
              onClick={() => {
                setWarehouseId(warehouses[0]?.id || '');
                setAddModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              {t.addSku}
            </button>
          )}
        </div>
      </div>

      {/* Quick Barcode / SKU Lookup Bar */}
      <form
        onSubmit={handleBarcodeLookupSubmit}
        className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
      >
        <div className="relative flex-1 min-w-0">
          <Barcode className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={barcodeQuery}
            onChange={(e) => {
              setBarcodeQuery(e.target.value);
              if (!e.target.value.trim()) setHighlightedSku(null);
            }}
            aria-label={isAr ? 'بحث سريع بالباركود أو SKU' : 'Quick lookup by Barcode or SKU'}
            placeholder={
              isAr
                ? 'بحث سريع بالباركود أو رمز الصنف (امسح أو اكتب الباركود / SKU)...'
                : 'Quick lookup by Barcode or SKU (scan barcode or type SKU)...'
            }
            className="w-full ps-9 pe-8 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          {barcodeQuery && (
            <button
              type="button"
              onClick={() => {
                setBarcodeQuery('');
                setHighlightedSku(null);
              }}
              aria-label={isAr ? 'مسح البحث بالباركود' : 'Clear barcode lookup'}
              className="absolute end-2.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" />
            {isAr ? 'كاميرا الباركود' : 'Camera Scan'}
          </button>
          {bq ? (
            exactBarcodeMatch ? (
              <div className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200">
                <Search className="w-3.5 h-3.5 shrink-0" />
                <span className="font-mono font-semibold">{exactBarcodeMatch.barcode}</span>
                <span className="text-emerald-700 dark:text-emerald-300">
                  · {exactBarcodeMatch.title} ({exactBarcodeMatch.primaryBin})
                </span>
                {canOperate && (
                  <button
                    type="button"
                    onClick={() => openDetailsModal(exactBarcodeMatch)}
                    className="ms-1 px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer"
                  >
                    {isAr ? 'التفاصيل' : 'Inspect'}
                  </button>
                )}
              </div>
            ) : (
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {filtered.length} {isAr ? 'نتيجة مطابقة' : filtered.length === 1 ? 'match' : 'matches'}
              </span>
            )
          ) : (
            <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
              {isAr ? 'اضغط Enter لتحديد الصنف المطابق' : 'Press Enter to highlight exact scan'}
            </span>
          )}
        </div>
      </form>

      {/* Active Threshold Warning Banner */}
      {warningItems.length > 0 && (
        <div
          role="status"
          className={`p-3.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            outOfStockCount > 0
              ? 'border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/25 text-rose-900 dark:text-rose-200'
              : 'border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/25 text-amber-900 dark:text-amber-200'
          }`}
        >
          <div className="flex items-start sm:items-center gap-2.5 text-xs">
            {outOfStockCount > 0 ? (
              <AlertOctagon className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5 sm:mt-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
            )}
            <div className="space-y-0.5">
              <div className="font-semibold tabular-nums">
                {isAr
                  ? `تنبيه مخزون: ${warningItems.length} صنف أقل من الحد الأدنى المحدد`
                  : `Threshold Warning: ${warningItems.length} ${warningItems.length === 1 ? 'SKU is' : 'SKUs are'} below minimum stock level`}
                {outOfStockCount > 0 && (
                  <span className="ms-2 font-mono text-rose-700 dark:text-rose-300">
                    ({outOfStockCount} {isAr ? 'نفد كلياً' : 'out of stock'})
                  </span>
                )}
              </div>
              <div className="text-[11px] opacity-85">
                {thresholdMode === 'global'
                  ? isAr
                    ? `يتم الفحص بناءً على الحد الأدنى الموحد (${globalMinLevel.toLocaleString()} وحدة متاحة).`
                    : `Evaluating available units against configurable global floor (${globalMinLevel.toLocaleString()} units).`
                  : isAr
                    ? 'يتم الفحص بناءً على حد إعادة الطلب المسجل لكل صنف.'
                    : 'Evaluating available units against each SKU’s configured minimum reorder point.'}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setStockFilter((prev) => (prev === 'warnings' ? 'all' : 'warnings'))}
            className="px-3 py-1.5 rounded-lg border border-current/20 bg-white/80 dark:bg-slate-900/80 text-xs font-semibold hover:bg-white dark:hover:bg-slate-900 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          >
            {stockFilter === 'warnings'
              ? isAr
                ? 'عرض كل الأصناف'
                : 'Show All SKUs'
              : isAr
                ? 'تصفية الأصناف المنخفضة'
                : 'Isolate Flagged SKUs'}
          </button>
        </div>
      )}

      {appliedNotice && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <Check className="w-3.5 h-3.5 shrink-0" />
          <span>{appliedNotice}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Inventory Ledger Table */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 text-start">{isAr ? 'الصنف' : 'Product'}</th>
                <th className="py-3 px-4 text-start">{isAr ? 'الباركود / SKU' : 'Barcode / SKU'}</th>
                <th className="py-3 px-4 text-start">{isAr ? 'الموقع' : 'Location'}</th>
                <th className="py-3 px-4 text-end">{isAr ? 'بالمستودع' : 'On Hand'}</th>
                <th className="py-3 px-4 text-end">{isAr ? 'محجوز' : 'Reserved'}</th>
                <th className="py-3 px-4 text-end">{isAr ? 'المتاح' : 'Available'}</th>
                <th className="py-3 px-4 text-end">{isAr ? 'الحد الأدنى' : 'Min Level'}</th>
                <th className="py-3 px-4 text-start">{isAr ? 'الحالة' : 'Stock Status'}</th>
                <th className="py-3 px-4 text-end">{isAr ? 'إجراءات' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 px-4 text-center space-y-2 text-slate-500 dark:text-slate-400">
                    <div>
                      {stockFilter === 'warnings'
                        ? isAr
                          ? 'جميع الأصناف أعلى من الحد الأدنى المحدد حالياً.'
                          : 'All SKUs are currently at or above the configured minimum stock threshold.'
                        : t.noResults}
                    </div>
                    {stockFilter === 'warnings' && searched.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setStockFilter('all')}
                        className="inline-flex items-center px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {isAr ? 'عرض جميع الأصناف' : 'View All SKUs'}
                      </button>
                    )}
                    {bq && (
                      <button
                        type="button"
                        onClick={() => setBarcodeQuery('')}
                        className="ms-2 inline-flex items-center px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {isAr ? 'مسح بحث الباركود' : 'Clear Barcode Filter'}
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                filtered.map((item) => {
                  const available = Math.max(0, item.onHand - item.reserved);
                  const minLevel = getEffectiveMin(item);
                  const isLow = available < minLevel;
                  const isOut = available === 0 && minLevel > 0;
                  const deficit = Math.max(0, minLevel - available);

                  const rowHighlight = isOut
                    ? 'bg-rose-50/75 dark:bg-rose-950/25 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                    : isLow
                      ? 'bg-amber-50/70 dark:bg-amber-950/20 hover:bg-amber-50 dark:hover:bg-amber-950/35'
                      : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40';
                  const isFocusedRow = highlightedSku === item.sku;

                  return (
                    <tr
                      key={item.id}
                      data-sku-row={item.sku}
                      onClick={() => {
                        if (isFocusedRow) setHighlightedSku(null);
                      }}
                      className={`${rowHighlight} ${isFocusedRow ? 'ring-2 ring-inset ring-blue-500 dark:ring-blue-400' : ''}`}
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          {item.imageUrl && !brokenImages[item.id] ? (
                            <img
                              src={item.imageUrl}
                              alt={item.title}
                              referrerPolicy="no-referrer"
                              onError={() => setBrokenImages((prev) => ({ ...prev, [item.id]: true }))}
                              className="w-10 h-10 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0">
                              <Package className="w-4 h-4 text-slate-400" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-white truncate">{item.title}</div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {item.category}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                            {item.barcode}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              copyCode(item.barcode);
                            }}
                            title={isAr ? 'نسخ الباركود' : 'Copy Barcode'}
                            className="p-0.5 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                          >
                            {copiedCode === item.barcode ? (
                              <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          SKU: {item.sku}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                          {item.primaryBin}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {item.warehouseCode} · ${item.unitPrice.toFixed(2)}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-end font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                        {item.onHand.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-end font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {item.reserved.toLocaleString()}
                      </td>
                      <td
                        className={`py-3 px-4 text-end font-mono font-bold tabular-nums ${
                          isOut
                            ? 'text-rose-700 dark:text-rose-400'
                            : isLow
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        <div>{available.toLocaleString()}</div>
                        {isLow && (
                          <div className="text-[10px] font-medium">
                            {isAr ? `نقص ${deficit.toLocaleString()}` : `-${deficit.toLocaleString()} short`}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-end font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        <div>{minLevel.toLocaleString()}</div>
                        {thresholdMode === 'global' && item.reorderPoint !== minLevel && (
                          <div className="text-[10px] text-slate-400 dark:text-slate-500">
                            {isAr ? `صنف: ${item.reorderPoint}` : `SKU: ${item.reorderPoint}`}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {isOut ? (
                          <StatusIndicator
                            label={isAr ? 'نفد المخزون' : 'Out of Stock'}
                            tone="rose"
                            icon={<AlertOctagon className="w-3 h-3" />}
                          />
                        ) : isLow ? (
                          <StatusIndicator
                            label={isAr ? 'تحت الحد الأدنى' : 'Below Min'}
                            tone="amber"
                            icon={<AlertTriangle className="w-3 h-3" />}
                          />
                        ) : (
                          <StatusIndicator label={isAr ? 'مستوى آمن' : 'Healthy'} tone="emerald" />
                        )}
                      </td>
                      <td className="py-3 px-4 text-end">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPrintItem(item)}
                            title={isAr ? 'طباعة ملصق الباركود' : 'Print SKU Sticker'}
                            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
                          >
                            <Printer className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setHistoryTarget(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer whitespace-nowrap"
                          >
                            <History className="w-3 h-3" />
                            {isAr ? 'السجل' : 'History'}
                          </button>
                          {canOperate && (
                            <button
                              type="button"
                              onClick={() => openDetailsModal(item)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium cursor-pointer whitespace-nowrap"
                            >
                              <SlidersHorizontal className="w-3 h-3" />
                              {canManage
                                ? isAr
                                  ? 'التفاصيل / جرد'
                                  : 'Details / Count'
                                : isAr
                                  ? 'جرد'
                                  : 'Cycle Count'}
                            </button>
                          )}
                          {canManage && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleDelete(item)}
                              aria-label="Delete SKU"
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

      {/* Add SKU Modal */}
      {addModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="max-w-lg w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-white">{t.addSku}</h3>
              <button
                type="button"
                onClick={() => setAddModal(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddSku} className="space-y-3">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">SKU Code</label>
                  <input
                    type="text"
                    required
                    value={sku}
                    onChange={(e) => setSku(e.target.value.toUpperCase())}
                    placeholder="GAD-SEN-510"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Category</label>
                  <input
                    type="text"
                    required
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Product Title</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Smart Temperature Pallet Sensor"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Warehouse</label>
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
                  <label className="block text-xs font-medium mb-1">Primary Bin</label>
                  <input
                    type="text"
                    required
                    value={primaryBin}
                    onChange={(e) => setPrimaryBin(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {isAr ? 'الباركود / UPC (Barcode/SKU)' : 'Barcode / UPC'}
                  </label>
                  <input
                    type="text"
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    placeholder={isAr ? 'تلقائي عند الترك فارغاً' : 'Auto if empty'}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">On Hand</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={onHand}
                    onChange={(e) => setOnHand(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{isAr ? 'الحد الأدنى' : 'Min Threshold'}</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={reorderPoint}
                    onChange={(e) => setReorderPoint(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Unit Cost</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={unitCost}
                    onChange={(e) => setUnitCost(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Unit Price</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={unitPrice}
                    onChange={(e) => setUnitPrice(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddModal(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                >
                  {t.addSku}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Inventory Details, Barcode/SKU & Cycle Count Modal */}
      {adjustTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-display font-bold text-base text-slate-900 dark:text-white truncate">
                  {isAr ? 'تفاصيل المخزون والجرد' : 'Inventory Details & Cycle Count'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">{adjustTarget.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAdjustSubmit} className="space-y-3">
              {/* Dedicated Barcode / SKU section */}
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Barcode className="w-3.5 h-3.5" />
                  <span>{isAr ? 'بيانات الباركود / SKU' : 'Barcode / SKU'}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      SKU
                    </label>
                    <input
                      type="text"
                      value={adjustTarget.sku}
                      readOnly
                      className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 text-xs font-mono text-slate-700 dark:text-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      {isAr ? 'الباركود (Barcode)' : 'Barcode / UPC'}
                    </label>
                    <input
                      type="text"
                      minLength={2}
                      maxLength={64}
                      required
                      disabled={!canManage}
                      value={adjBarcode}
                      onChange={(e) => setAdjBarcode(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono tabular-nums disabled:opacity-65 disabled:cursor-not-allowed"
                    />
                  </div>
                </div>
                {!canManage && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {isAr
                      ? 'تعديل الباركود متاح للمديرين أو المالك فقط.'
                      : 'Barcode editing requires manager or owner permissions.'}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {isAr ? 'الكمية بالمستودع (On Hand)' : 'On Hand Quantity'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={adjOnHand}
                    onChange={(e) => setAdjOnHand(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {isAr ? 'الكمية المحجوزة (Reserved)' : 'Reserved Quantity'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={adjReserved}
                    onChange={(e) => setAdjReserved(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">
                  {isAr ? 'الموقع الأساسي (Bin)' : 'Primary Bin'}
                </label>
                <input
                  type="text"
                  required
                  value={adjBin}
                  onChange={(e) => setAdjBin(e.target.value.toUpperCase())}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                />
              </div>
              {canManage && (
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {isAr ? 'الحد الأدنى للمخزون (Minimum Threshold)' : 'Minimum Stock Threshold (Reorder Point)'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={10000000}
                    required
                    value={adjReorderPoint}
                    onChange={(e) => setAdjReorderPoint(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono tabular-nums"
                  />
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {isAr
                      ? 'يظهر تنبيه تلقائي عند انخفاض المخزون المتاح عن هذا الحد.'
                      : 'Triggers a low-stock warning whenever available stock falls below this level.'}
                  </p>
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAdjustTarget(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                >
                  {t.saveChanges}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SKU Audit Trail Modal (Recent Stock Adjustments) */}
      {historyTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sku-audit-modal-title"
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
        >
          <div className="max-w-xl w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <History className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <h3 id="sku-audit-modal-title" className="font-display font-bold text-base text-slate-900 dark:text-white truncate">
                    {isAr ? 'سجل تعديلات المخزون' : 'SKU Audit Trail'} · {historyTarget.sku}
                  </h3>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {historyTarget.title} · {isAr ? 'باركود' : 'Barcode'}: {historyTarget.barcode} · {historyTarget.warehouseCode} ({historyTarget.primaryBin})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryTarget(null)}
                aria-label="Close audit history"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Current Stock Snapshot Strip */}
            <div className="px-6 py-3 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 grid grid-cols-4 gap-3 text-xs">
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">{isAr ? 'بالمستودع' : 'On Hand'}</div>
                <div className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                  {historyTarget.onHand.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">{isAr ? 'محجوز' : 'Reserved'}</div>
                <div className="font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                  {historyTarget.reserved.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">{isAr ? 'المتاح' : 'Available'}</div>
                <div className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                  {Math.max(0, historyTarget.onHand - historyTarget.reserved).toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">{isAr ? 'الحد الأدنى' : 'Min Level'}</div>
                <div className="font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                  {getEffectiveMin(historyTarget).toLocaleString()}
                </div>
              </div>
            </div>

            {/* Audit Events Feed */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
              {historyLoading && skuAuditHistory.length === 0 ? (
                <div className="p-6 text-xs font-mono text-slate-500 dark:text-slate-400">
                  {isAr ? 'جاري تحميل سجل التعديلات...' : 'Loading SKU stock adjustment history...'}
                </div>
              ) : skuAuditHistory.length === 0 ? (
                <div className="p-6 text-xs text-slate-500 dark:text-slate-400 space-y-3">
                  <p>
                    {isAr
                      ? 'لا توجد تعديلات مخزون مسجلة لهذا الصنف حتى الآن. عند إجراء جرد أو تحديث الكميات، سيظهر من قام بالتغيير ومتى تم.'
                      : 'No stock adjustments recorded for this SKU yet. Any cycle count or threshold change will appear here with actor and timestamp.'}
                  </p>
                  {canOperate && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = historyTarget;
                        setHistoryTarget(null);
                        openDetailsModal(target);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      {isAr ? 'تسجيل أول تعديل جرد' : 'Record Cycle Count'}
                    </button>
                  )}
                </div>
              ) : (
                skuAuditHistory.map((log) => (
                  <div key={log.id} className="px-6 py-3.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-semibold text-slate-900 dark:text-white">
                          {formatAuditActionLabel(log.actionType)}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate">
                          · {log.actionType}
                        </span>
                      </div>
                      <div className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                        <Clock className="w-3 h-3" />
                        <span>{formatAuditTimestamp(log)}</span>
                      </div>
                    </div>

                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{log.details}</p>

                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <UserIcon className="w-3 h-3" />
                      <span>{isAr ? 'بواسطة:' : 'Changed by:'}</span>
                      <span className="font-medium text-slate-800 dark:text-slate-200">{log.actorName}</span>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex items-center justify-between gap-3">
              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {skuAuditHistory.length} {isAr ? 'سجلات' : skuAuditHistory.length === 1 ? 'entry' : 'entries'}
              </span>
              <div className="flex items-center gap-2">
                {canOperate && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = historyTarget;
                      setHistoryTarget(null);
                      openDetailsModal(target);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3 h-3" />
                    {isAr ? 'تعديل المخزون' : 'Adjust Stock'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setHistoryTarget(null)}
                  className="px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
                >
                  {isAr ? 'إغلاق' : 'Close'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <BarcodeScannerModal
        open={scannerOpen}
        lang={lang}
        title={isAr ? 'مسح باركود الصنف (SKU)' : 'Scan Product Barcode / SKU'}
        sampleCodes={inventory.slice(0, 4).map((item) => item.barcode)}
        onDetected={handleCameraBarcodeDetected}
        onClose={() => setScannerOpen(false)}
      />

      <PrintDocumentModal
        payload={printItem ? { kind: 'sku', item: printItem, tenantName } : null}
        lang={lang}
        onClose={() => setPrintItem(null)}
      />
    </div>
  );
}
