import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Barcode,
  Camera,
  Check,
  Clock,
  Copy,
  Download,
  FileSpreadsheet,
  FolderOpen,
  History,
  Image as ImageIcon,
  MapPin,
  Package,
  Plus,
  Printer,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  User as UserIcon,
  X,
} from 'lucide-react';
import { getCopy } from '../i18n';
import {
  adjustInventoryStock,
  applyGlobalInventoryThreshold,
  bulkUpsertInventoryItems,
  createInventoryItem,
  deleteInventoryItem,
  fetchSkuAuditLogs,
  type BulkInventoryRowInput,
} from '../services/wmsService';
import type { AuditLog, InventoryItem, Language, Warehouse } from '../types/wms';
import { downloadCsv } from '../utils/exportCsv';
import {
  clearLocalImageVault,
  indexSelectedFiles,
  pickAndIndexDirectory,
  resolveItemLocalImage,
  restoreLocalImageVault,
  revokeVaultEntries,
  supportsDirectoryPicker,
  type LocalImageVaultState,
} from '../utils/localImageVault';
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

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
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
  const [bulkModal, setBulkModal] = useState(false);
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

  // Local Folder / File Image Vault (Zero DB Storage)
  const [imageVault, setImageVault] = useState<LocalImageVaultState>({
    folderName: null,
    entries: [],
    needsReconnectPermission: false,
  });
  const vaultEntriesRef = useRef(imageVault.entries);
  const filePickerRef = useRef<HTMLInputElement | null>(null);
  const folderPickerRef = useRef<HTMLInputElement | null>(null);
  const csvFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    vaultEntriesRef.current = imageVault.entries;
  }, [imageVault.entries]);

  useEffect(() => {
    let active = true;
    void restoreLocalImageVault(tenantId, false).then((state) => {
      if (!active) {
        revokeVaultEntries(state.entries);
        return;
      }
      setImageVault((prev) => {
        revokeVaultEntries(prev.entries);
        return state;
      });
    });
    return () => {
      active = false;
      revokeVaultEntries(vaultEntriesRef.current);
    };
  }, [tenantId]);

  async function handlePickLocalFolder() {
    setErrorMsg('');
    try {
      if (supportsDirectoryPicker()) {
        const nextState = await pickAndIndexDirectory(tenantId);
        setImageVault((prev) => {
          revokeVaultEntries(prev.entries);
          return nextState;
        });
        setAppliedNotice(
          `Indexed ${nextState.entries.length} local images from folder "${nextState.folderName}" (0 bytes uploaded to DB).`
        );
        window.setTimeout(() => setAppliedNotice(''), 4000);
      } else {
        folderPickerRef.current?.click();
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setErrorMsg(err instanceof Error ? err.message : 'Could not open local folder.');
    }
  }

  async function handleReconnectFolder() {
    setErrorMsg('');
    try {
      const nextState = await restoreLocalImageVault(tenantId, true);
      setImageVault((prev) => {
        revokeVaultEntries(prev.entries);
        return nextState;
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reconnect folder permission.');
    }
  }

  async function handleSelectedImageFiles(e: ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setErrorMsg('');
    try {
      const nextState = await indexSelectedFiles(tenantId, files);
      setImageVault((prev) => {
        revokeVaultEntries(prev.entries);
        return nextState;
      });
      setAppliedNotice(
        `Indexed ${nextState.entries.length} local image files in browser vault (0 bytes uploaded to DB).`
      );
      window.setTimeout(() => setAppliedNotice(''), 4000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to read selected image files.');
    } finally {
      e.target.value = '';
    }
  }

  async function handleClearVault() {
    await clearLocalImageVault(tenantId);
    setImageVault((prev) => {
      revokeVaultEntries(prev.entries);
      return { folderName: null, entries: [], needsReconnectPermission: false };
    });
  }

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
      case 'BULK_INVENTORY_IMPORT':
        return 'Bulk Inventory Import';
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
  const [location, setLocation] = useState('');
  const [imageFileName, setImageFileName] = useState('');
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
  const [adjLocation, setAdjLocation] = useState('');
  const [adjImageFileName, setAdjImageFileName] = useState('');
  const [adjReorderPoint, setAdjReorderPoint] = useState(0);

  // Bulk Inventory Import State
  const [bulkRows, setBulkRows] = useState<BulkInventoryRowInput[]>([
    {
      sku: '',
      title: '',
      warehouseCode: warehouses[0]?.code || '',
      primaryBin: 'A-01-R01',
      location: '',
      onHand: 50,
      reorderPoint: 20,
      unitPrice: 49,
      imageFileName: '',
    },
  ]);
  const [bulkCsvPaste, setBulkCsvPaste] = useState('');

  function openDetailsModal(item: InventoryItem) {
    setErrorMsg('');
    setAdjustTarget(item);
    setAdjBarcode(item.barcode);
    setAdjOnHand(item.onHand);
    setAdjReserved(item.reserved);
    setAdjBin(item.primaryBin);
    setAdjLocation(item.location || '');
    setAdjImageFileName(item.imageFileName || '');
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
      item.primaryBin.toLowerCase().includes(q) ||
      (item.location || '').toLowerCase().includes(q);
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

  const existingSkuSet = useMemo(() => {
    return new Set(inventory.map((i) => i.sku.trim().toUpperCase()));
  }, [inventory]);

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
        'Primary Bin',
        'Location',
        'Unit Cost',
        'Unit Price',
        'On Hand',
        'Reserved',
        'Available',
        'Min Level',
        'Image File',
      ],
      filtered.map((item) => [
        item.sku,
        item.title,
        item.barcode,
        item.category,
        item.warehouseCode,
        item.primaryBin,
        item.location || '',
        item.unitCost,
        item.unitPrice,
        item.onHand,
        item.reserved,
        Math.max(0, item.onHand - item.reserved),
        getEffectiveMin(item),
        item.imageFileName || '',
      ])
    );
  }

  function handleExportJson() {
    const payload = filtered.map((item) => ({
      sku: item.sku,
      title: item.title,
      barcode: item.barcode,
      category: item.category,
      warehouseCode: item.warehouseCode,
      primaryBin: item.primaryBin,
      location: item.location || '',
      onHand: item.onHand,
      reserved: item.reserved,
      available: Math.max(0, item.onHand - item.reserved),
      reorderPoint: getEffectiveMin(item),
      unitCost: item.unitCost,
      unitPrice: item.unitPrice,
      imageFileName: item.imageFileName || '',
    }));
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gadolyo-inventory-${tenantId}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function handleDownloadBulkTemplate() {
    downloadCsv(
      `gadolyo-bulk-inventory-template.csv`,
      [
        'SKU',
        'Title',
        'Barcode',
        'Category',
        'WarehouseCode',
        'PrimaryBin',
        'Location',
        'OnHand',
        'ReorderPoint',
        'UnitCost',
        'UnitPrice',
        'ImageFileName',
      ],
      [
        [
          'GAD-NEW-501',
          'Smart Shelf Sensor Pro',
          '8901234567890',
          'Electronics',
          warehouses[0]?.code || 'US-EAST-1',
          'A-01-R02',
          'Cairo Hub · Aisle 4 · Rack B',
          120,
          25,
          18.5,
          59.0,
          'GAD-NEW-501.jpg',
        ],
      ]
    );
  }

  function parseCsvIntoBulkRows(rawCsv: string) {
    const lines = rawCsv
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    const firstCells = splitCsvLine(lines[0]).map((c) => c.toLowerCase());
    const hasHeader = firstCells.includes('sku') || firstCells.includes('title');
    const dataLines = hasHeader ? lines.slice(1) : lines;
    const headerIndex = new Map<string, number>();
    if (hasHeader) {
      firstCells.forEach((h, idx) => headerIndex.set(h.replace(/[^a-z0-9]/g, ''), idx));
    }

    const col = (cells: string[], keys: string[], fallbackIdx: number) => {
      if (hasHeader) {
        for (const k of keys) {
          const idx = headerIndex.get(k);
          if (idx !== undefined) return cells[idx] || '';
        }
        return '';
      }
      return cells[fallbackIdx] || '';
    };

    const parsed: BulkInventoryRowInput[] = dataLines
      .map((line) => {
        const cells = splitCsvLine(line);
        return {
          sku: col(cells, ['sku', 'skucode'], 0).toUpperCase(),
          title: col(cells, ['title', 'name', 'producttitle'], 1),
          barcode: col(cells, ['barcode', 'upc'], 2),
          category: col(cells, ['category'], 3) || 'General',
          warehouseCode: col(cells, ['warehousecode', 'warehouse'], 4) || warehouses[0]?.code || '',
          primaryBin: (col(cells, ['primarybin', 'bin'], 5) || 'A-01-R01').toUpperCase(),
          location: col(cells, ['location', 'racklocation'], 6),
          onHand: Math.max(0, Number(col(cells, ['onhand', 'qty', 'quantity'], 7)) || 0),
          reorderPoint: Math.max(0, Number(col(cells, ['reorderpoint', 'minlevel', 'min'], 8)) || 25),
          unitCost: Math.max(0, Number(col(cells, ['unitcost', 'cost'], 9)) || 0),
          unitPrice: Math.max(0, Number(col(cells, ['unitprice', 'price'], 10)) || 0),
          imageFileName: col(cells, ['imagefilename', 'imagefile', 'image'], 11),
        };
      })
      .filter((r) => r.sku.length >= 2);

    if (parsed.length > 0) {
      setBulkRows(parsed);
    } else {
      setErrorMsg('No valid SKU rows detected in CSV.');
    }
  }

  function handleBulkCsvUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setBulkCsvPaste(text);
      parseCsvIntoBulkRows(text);
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  async function handleBulkSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg('');
    try {
      const result = await bulkUpsertInventoryItems({
        tenantId,
        rows: bulkRows,
        existingInventory: inventory,
        warehouses,
        actorUid,
        actorName,
      });
      setBulkModal(false);
      setAppliedNotice(
        `Bulk import complete: ${result.createdCount} created, ${result.updatedCount} updated.`
      );
      window.setTimeout(() => setAppliedNotice(''), 4000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to import bulk inventory.');
    } finally {
      setBusy(false);
    }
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
        imageUrl: '',
        imageFileName: imageFileName.trim() || undefined,
        location: location.trim() || undefined,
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
      setLocation('');
      setImageFileName('');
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
        location: adjLocation.trim(),
        imageFileName: canManage ? adjImageFileName.trim() : undefined,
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
      {/* Hidden File & Folder Inputs for Universal Browser Support */}
      <input
        ref={filePickerRef}
        type="file"
        multiple
        accept="image/*"
        className="hidden"
        onChange={(e) => void handleSelectedImageFiles(e)}
      />
      <input
        ref={folderPickerRef}
        type="file"
        multiple
        accept="image/*"
        {...({ webkitdirectory: '' } as Record<string, string>)}
        className="hidden"
        onChange={(e) => void handleSelectedImageFiles(e)}
      />

      {/* Datalist of local indexed image filenames for instant autocomplete */}
      <datalist id="local-vault-image-names">
        {imageVault.entries.map((entry) => (
          <option key={entry.name} value={entry.name} />
        ))}
      </datalist>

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

        {/* Configurable Minimum Stock Threshold Policy Controls + Bulk & Export */}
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
            Export CSV
          </button>

          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            JSON
          </button>

          {canManage && (
            <>
              <button
                type="button"
                onClick={() => {
                  setErrorMsg('');
                  setBulkModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/70 cursor-pointer whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Bulk Inventory
              </button>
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
            </>
          )}
        </div>
      </div>

      {/* Local Image Folder Vault Bar (Zero Database Upload) */}
      <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start md:items-center gap-2.5 text-xs">
          <div className="p-2 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 shrink-0">
            <ImageIcon className="w-4 h-4" />
          </div>
          <div>
            <div className="font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-2">
              <span>Local Item Images Vault (Device Only)</span>
              <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-[10px] font-mono text-emerald-700 dark:text-emerald-300">
                0 bytes stored in DB
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {imageVault.needsReconnectPermission
                ? `Folder "${imageVault.folderName}" remembered — click Reconnect to reload thumbnails.`
                : imageVault.entries.length > 0
                  ? `${imageVault.entries.length} local images indexed (${imageVault.folderName || 'Files'}) · auto-matched by Image File name, SKU, or Barcode.`
                  : 'Link a local folder or select image files from your device (matched automatically by SKU, Barcode, or Image File name without uploading to Firestore).'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {imageVault.needsReconnectPermission && (
            <button
              type="button"
              onClick={() => void handleReconnectFolder()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Reconnect Folder
            </button>
          )}
          <button
            type="button"
            onClick={() => void handlePickLocalFolder()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            Link Image Folder
          </button>
          <button
            type="button"
            onClick={() => filePickerRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Select Image Files
          </button>
          {(imageVault.entries.length > 0 || imageVault.needsReconnectPermission) && (
            <button
              type="button"
              onClick={() => void handleClearVault()}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] text-slate-500 hover:text-rose-600 cursor-pointer"
            >
              Clear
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
                <th className="py-3 px-4 text-start">{isAr ? 'الموقع' : 'Location & Bin'}</th>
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

                  const localImg = resolveItemLocalImage(item, imageVault.entries);
                  const resolvedSrc = localImg?.objectUrl || (!brokenImages[item.id] ? item.imageUrl : '');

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
                          {resolvedSrc ? (
                            <img
                              src={resolvedSrc}
                              alt={item.title}
                              referrerPolicy="no-referrer"
                              onError={() => {
                                if (!localImg) {
                                  setBrokenImages((prev) => ({ ...prev, [item.id]: true }));
                                }
                              }}
                              className="w-10 h-10 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0">
                              <Package className="w-4 h-4 text-slate-400" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-white truncate">{item.title}</div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate flex items-center gap-1.5">
                              <span>{item.category}</span>
                              {(localImg || item.imageFileName) && (
                                <span
                                  className={`font-mono text-[10px] px-1.5 py-0.2 rounded ${
                                    localImg
                                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                                  }`}
                                >
                                  {localImg ? localImg.name : item.imageFileName}
                                </span>
                              )}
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
                        {item.location && (
                          <div className="text-[11px] text-blue-700 dark:text-blue-400 inline-flex items-center gap-1">
                            <MapPin className="w-3 h-3 shrink-0" />
                            <span className="truncate max-w-[160px]">{item.location}</span>
                          </div>
                        )}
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
          <div className="max-w-lg w-full max-h-[90vh] overflow-y-auto rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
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
                  <label className="block text-xs font-medium mb-1">Barcode / UPC</label>
                  <input
                    type="text"
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    placeholder="Auto if empty"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Item Location (Zone / Aisle / Rack)</label>
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="e.g. Zone B · Aisle 3 · Shelf 2"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Local Image Filename (No Upload)</label>
                  <input
                    type="text"
                    list="local-vault-image-names"
                    value={imageFileName}
                    onChange={(e) => setImageFileName(e.target.value)}
                    placeholder="e.g. GAD-SEN-510.jpg"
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
                  <label className="block text-xs font-medium mb-1">Min Threshold</label>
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

      {/* Bulk Inventory Import Modal */}
      {bulkModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="max-w-4xl w-full max-h-[90vh] overflow-y-auto rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display font-bold text-base text-slate-900 dark:text-white">
                  Bulk Inventory Import & Update
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Upload or paste CSV, or edit rows directly below. Existing SKUs are updated; new SKUs are created.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBulkModal(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadBulkTemplate}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download CSV Template
              </button>
              <input
                ref={csvFileInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={handleBulkCsvUpload}
              />
              <button
                type="button"
                onClick={() => csvFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-xs font-semibold cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Upload CSV File
              </button>
              <button
                type="button"
                onClick={() =>
                  setBulkRows((prev) => [
                    ...prev,
                    {
                      sku: '',
                      title: '',
                      warehouseCode: warehouses[0]?.code || '',
                      primaryBin: 'A-01-R01',
                      location: '',
                      onHand: 25,
                      reorderPoint: 15,
                      unitPrice: 49,
                      imageFileName: '',
                    },
                  ])
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Row
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Or paste CSV lines (SKU,Title,Barcode,Category,WarehouseCode,PrimaryBin,Location,OnHand,ReorderPoint,UnitCost,UnitPrice,ImageFileName)
                </label>
                {bulkCsvPaste.trim() && (
                  <button
                    type="button"
                    onClick={() => parseCsvIntoBulkRows(bulkCsvPaste)}
                    className="px-2.5 py-1 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-semibold cursor-pointer"
                  >
                    Parse CSV to Table
                  </button>
                )}
              </div>
              <textarea
                rows={3}
                value={bulkCsvPaste}
                onChange={(e) => setBulkCsvPaste(e.target.value)}
                placeholder="GAD-TSHIRT-BLK,Black Cotton Tee,890111222333,Apparel,US-EAST-1,B-02-R01,Cairo Hub Zone B,150,20,8,29,GAD-TSHIRT-BLK.jpg"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
              />
            </div>

            <form onSubmit={handleBulkSubmit} className="space-y-4">
              <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                <table className="w-full text-start border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase text-slate-500">
                      <th className="py-2 px-2">Mode</th>
                      <th className="py-2 px-2">SKU</th>
                      <th className="py-2 px-2">Title</th>
                      <th className="py-2 px-2">WH</th>
                      <th className="py-2 px-2">Bin</th>
                      <th className="py-2 px-2">Location</th>
                      <th className="py-2 px-2">On Hand</th>
                      <th className="py-2 px-2">Image File</th>
                      <th className="py-2 px-2"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {bulkRows.map((row, idx) => {
                      const isUpdate = row.sku.trim().length >= 2 && existingSkuSet.has(row.sku.trim().toUpperCase());
                      return (
                        <tr key={idx}>
                          <td className="py-2 px-2">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${
                                isUpdate
                                  ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                                  : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                              }`}
                            >
                              {isUpdate ? 'UPDATE' : 'NEW'}
                            </span>
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              value={row.sku}
                              onChange={(e) => {
                                const val = e.target.value.toUpperCase();
                                setBulkRows((prev) => prev.map((r, i) => (i === idx ? { ...r, sku: val } : r)));
                              }}
                              placeholder="SKU-001"
                              className="w-28 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              value={row.title}
                              onChange={(e) => {
                                const val = e.target.value;
                                setBulkRows((prev) => prev.map((r, i) => (i === idx ? { ...r, title: val } : r)));
                              }}
                              placeholder={isUpdate ? '(Optional on update)' : 'Item title'}
                              className="w-36 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <select
                              value={row.warehouseCode || warehouses[0]?.code || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setBulkRows((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, warehouseCode: val } : r))
                                );
                              }}
                              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                            >
                              {warehouses.map((w) => (
                                <option key={w.id} value={w.code}>
                                  {w.code}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              value={row.primaryBin || ''}
                              onChange={(e) => {
                                const val = e.target.value.toUpperCase();
                                setBulkRows((prev) => prev.map((r, i) => (i === idx ? { ...r, primaryBin: val } : r)));
                              }}
                              className="w-24 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              value={row.location || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setBulkRows((prev) => prev.map((r, i) => (i === idx ? { ...r, location: val } : r)));
                              }}
                              placeholder="Zone A · Shelf 1"
                              className="w-32 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="number"
                              min={0}
                              value={row.onHand}
                              onChange={(e) => {
                                const val = Number(e.target.value) || 0;
                                setBulkRows((prev) => prev.map((r, i) => (i === idx ? { ...r, onHand: val } : r)));
                              }}
                              className="w-20 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              list="local-vault-image-names"
                              value={row.imageFileName || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setBulkRows((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, imageFileName: val } : r))
                                );
                              }}
                              placeholder="SKU.jpg"
                              className="w-28 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <button
                              type="button"
                              onClick={() => setBulkRows((prev) => prev.filter((_, i) => i !== idx))}
                              className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setBulkModal(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busy || bulkRows.length === 0}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  Import {bulkRows.length} {bulkRows.length === 1 ? 'Row' : 'Rows'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Inventory Details, Barcode/SKU, Location & Cycle Count Modal */}
      {adjustTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="max-w-md w-full max-h-[90vh] overflow-y-auto rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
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
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">On Hand Quantity</label>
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
                  <label className="block text-xs font-medium mb-1">Reserved Quantity</label>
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
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Primary Bin</label>
                  <input
                    type="text"
                    required
                    value={adjBin}
                    onChange={(e) => setAdjBin(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Item Location</label>
                  <input
                    type="text"
                    value={adjLocation}
                    onChange={(e) => setAdjLocation(e.target.value)}
                    placeholder="Zone A · Shelf 2"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
              </div>

              {canManage && (
                <>
                  <div>
                    <label className="block text-xs font-medium mb-1">Local Image Filename (No DB Upload)</label>
                    <input
                      type="text"
                      list="local-vault-image-names"
                      value={adjImageFileName}
                      onChange={(e) => setAdjImageFileName(e.target.value)}
                      placeholder={`${adjustTarget.sku}.jpg`}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Minimum Stock Threshold (Reorder Point)</label>
                    <input
                      type="number"
                      min={0}
                      max={10000000}
                      required
                      value={adjReorderPoint}
                      onChange={(e) => setAdjReorderPoint(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono tabular-nums"
                    />
                  </div>
                </>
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

            <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
              {historyLoading && skuAuditHistory.length === 0 ? (
                <div className="p-6 text-xs font-mono text-slate-500 dark:text-slate-400">
                  Loading SKU stock adjustment history...
                </div>
              ) : skuAuditHistory.length === 0 ? (
                <div className="p-6 text-xs text-slate-500 dark:text-slate-400 space-y-3">
                  <p>
                    No stock adjustments recorded for this SKU yet. Any cycle count or threshold change will appear here with actor and timestamp.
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
                      Record Cycle Count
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
                      <span>Changed by:</span>
                      <span className="font-medium text-slate-800 dark:text-slate-200">{log.actorName}</span>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex items-center justify-between gap-3">
              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {skuAuditHistory.length} {skuAuditHistory.length === 1 ? 'entry' : 'entries'}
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
                    Adjust Stock
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setHistoryTarget(null)}
                  className="px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
                >
                  Close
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
