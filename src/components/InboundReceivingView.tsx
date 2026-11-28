import { useMemo, useState, type FormEvent } from 'react';
import { ArrowRight, Camera, Download, Filter, PackageCheck, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { getCopy } from '../i18n';
import { createInboundPO, receiveInboundUnits } from '../services/wmsService';
import type { InboundLineItem, InboundPO, InboundStatus, InventoryItem, Language, Warehouse, WarehouseBin } from '../types/wms';
import { downloadCsv } from '../utils/exportCsv';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import { StatusIndicator } from './StatusIndicator';

interface InboundReceivingViewProps {
  lang: Language;
  tenantId: string;
  actorUid: string;
  actorName: string;
  canOperate: boolean;
  canManage: boolean;
  inboundPos: InboundPO[];
  warehouses: Warehouse[];
  inventory: InventoryItem[];
  bins: WarehouseBin[];
  searchQuery: string;
}

interface DraftInboundLine {
  sku: string;
  title: string;
  barcode: string;
  quantity: number;
  targetBin: string;
  location: string;
}

export function InboundReceivingView({
  lang,
  tenantId,
  actorUid,
  actorName,
  canOperate,
  canManage,
  inboundPos,
  warehouses,
  inventory,
  bins,
  searchQuery,
}: InboundReceivingViewProps) {
  const t = getCopy(lang);
  const isAr = lang === 'ar';
  const [createModal, setCreateModal] = useState(false);
  const [receiveTarget, setReceiveTarget] = useState<InboundPO | null>(null);
  const [receiveQty, setReceiveQty] = useState(0);
  const [receiveSku, setReceiveSku] = useState('');
  const [receiveBin, setReceiveBin] = useState('');
  const [lineReceiveInputs, setLineReceiveInputs] = useState<Array<{ sku: string; cumulativeQty: number; targetBin: string }>>([]);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanFilter, setScanFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Rich Inbound Filters (Item/SKU, From, To, Status, Min Qty)
  const [itemFilter, setItemFilter] = useState('');
  const [fromFilter, setFromFilter] = useState('');
  const [toFilter, setToFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | InboundStatus>('ALL');
  const [minQtyFilter, setMinQtyFilter] = useState('');

  // Create PO Form State
  const [fromParty, setFromParty] = useState('');
  const [toParty, setToParty] = useState('');
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id || '');
  const [expectedDate, setExpectedDate] = useState('2026-12-05');
  const [draftLines, setDraftLines] = useState<DraftInboundLine[]>([]);
  const [pickerSku, setPickerSku] = useState('');
  const [pickerQty, setPickerQty] = useState(50);
  const [pickerBin, setPickerBin] = useState('');
  const [itemsSummary, setItemsSummary] = useState('');
  const [totalUnits, setTotalUnits] = useState(200);

  // Distinct dropdown options for Inbound Filter Bar
  const allSkuOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of inventory) {
      map.set(item.sku.toUpperCase(), `${item.sku} · ${item.title}`);
    }
    for (const po of inboundPos) {
      if (po.targetSku && !map.has(po.targetSku.toUpperCase())) {
        map.set(po.targetSku.toUpperCase(), po.targetSku);
      }
      for (const li of po.lineItems || []) {
        const key = li.sku.toUpperCase();
        if (!map.has(key)) {
          map.set(key, `${li.sku}${li.title ? ` · ${li.title}` : ''}`);
        }
      }
    }
    return Array.from(map.entries())
      .map(([sku, label]) => ({ sku, label }))
      .sort((a, b) => a.sku.localeCompare(b.sku));
  }, [inventory, inboundPos]);

  const distinctFromOptions = useMemo(() => {
    const set = new Set<string>();
    for (const po of inboundPos) {
      const label = (po.fromParty || po.supplierName || '').trim();
      if (label) set.add(label);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [inboundPos]);

  const distinctToOptions = useMemo(() => {
    const set = new Set<string>();
    for (const po of inboundPos) {
      if (po.warehouseCode) set.add(po.warehouseCode);
      if (po.toParty?.trim()) set.add(po.toParty.trim());
    }
    for (const wh of warehouses) {
      if (wh.code) set.add(wh.code);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [inboundPos, warehouses]);

  const q = (scanFilter || searchQuery).trim().toLowerCase();
  const minQtyNum = Math.max(0, Number(minQtyFilter) || 0);

  const filtered = useMemo(() => {
    return inboundPos.filter((po) => {
      const fromText = (po.fromParty || po.supplierName || '').toLowerCase();
      const toText = `${po.warehouseCode} ${po.toParty || ''}`.toLowerCase();
      const linesText = (po.lineItems || [])
        .map((li) => `${li.sku} ${li.title} ${li.targetBin || ''}`)
        .join(' ')
        .toLowerCase();

      const matchesSearch =
        !q ||
        po.poNumber.toLowerCase().includes(q) ||
        fromText.includes(q) ||
        toText.includes(q) ||
        (po.targetSku || '').toLowerCase().includes(q) ||
        (po.targetBin || '').toLowerCase().includes(q) ||
        linesText.includes(q) ||
        po.itemsSummary.toLowerCase().includes(q);

      if (!matchesSearch) return false;

      if (itemFilter) {
        const target = itemFilter.toUpperCase();
        const hasInLines = (po.lineItems || []).some((li) => li.sku.toUpperCase() === target);
        const hasTargetSku = (po.targetSku || '').toUpperCase() === target;
        const hasInSummary = po.itemsSummary.toUpperCase().includes(target);
        if (!hasInLines && !hasTargetSku && !hasInSummary) return false;
      }

      if (fromFilter) {
        const poFrom = (po.fromParty || po.supplierName || '').trim();
        if (poFrom !== fromFilter) return false;
      }

      if (toFilter) {
        const matchesWh = po.warehouseCode === toFilter;
        const matchesToParty = (po.toParty || '').trim() === toFilter;
        if (!matchesWh && !matchesToParty) return false;
      }

      if (statusFilter !== 'ALL' && po.status !== statusFilter) return false;
      if (minQtyNum > 0 && po.totalUnits < minQtyNum) return false;

      return true;
    });
  }, [inboundPos, q, itemFilter, fromFilter, toFilter, statusFilter, minQtyNum]);

  const filterStats = useMemo(() => {
    let totalExpected = 0;
    let totalReceived = 0;
    let itemUnitsMatched = 0;
    const upperItem = itemFilter.toUpperCase();

    for (const po of filtered) {
      totalExpected += po.totalUnits;
      totalReceived += po.receivedUnits;
      if (itemFilter) {
        const matchingLines = (po.lineItems || []).filter((li) => li.sku.toUpperCase() === upperItem);
        if (matchingLines.length > 0) {
          itemUnitsMatched += matchingLines.reduce((s, li) => s + li.quantity, 0);
        } else if ((po.targetSku || '').toUpperCase() === upperItem) {
          itemUnitsMatched += po.totalUnits;
        }
      }
    }
    return { totalExpected, totalReceived, itemUnitsMatched };
  }, [filtered, itemFilter]);

  const hasActiveFilters = Boolean(scanFilter || itemFilter || fromFilter || toFilter || statusFilter !== 'ALL' || minQtyFilter);

  function resetAllFilters() {
    setScanFilter('');
    setItemFilter('');
    setFromFilter('');
    setToFilter('');
    setStatusFilter('ALL');
    setMinQtyFilter('');
  }

  function openReceiveModal(po: InboundPO) {
    setErrorMsg('');
    setReceiveTarget(po);
    if (po.lineItems && po.lineItems.length > 0) {
      setLineReceiveInputs(
        po.lineItems.map((li) => {
          const matched = inventory.find((i) => i.sku.toUpperCase() === li.sku.toUpperCase());
          return {
            sku: li.sku,
            cumulativeQty: li.receivedQty,
            targetBin: li.targetBin || matched?.primaryBin || '',
          };
        })
      );
      setReceiveQty(po.receivedUnits);
      setReceiveSku('');
      setReceiveBin('');
    } else {
      setLineReceiveInputs([]);
      setReceiveQty(po.totalUnits);
      const defaultSku = po.targetSku || '';
      const matchedSku = inventory.find((item) => item.sku === defaultSku);
      setReceiveSku(defaultSku);
      setReceiveBin(po.targetBin || matchedSku?.primaryBin || '');
    }
  }

  function handleBarcodeDetected(code: string) {
    const clean = code.trim();
    const matchedItem = inventory.find(
      (item) => item.barcode.toLowerCase() === clean.toLowerCase() || item.sku.toLowerCase() === clean.toLowerCase()
    );
    const openMatchingPo = inboundPos.find(
      (po) =>
        po.status !== 'Completed' &&
        (po.poNumber.toLowerCase() === clean.toLowerCase() ||
          (matchedItem &&
            (po.targetSku === matchedItem.sku ||
              (po.lineItems || []).some((li) => li.sku.toUpperCase() === matchedItem.sku.toUpperCase()) ||
              po.itemsSummary.includes(matchedItem.sku))))
    );
    if (openMatchingPo && canOperate) {
      openReceiveModal(openMatchingPo);
      return;
    }
    setScanFilter(matchedItem ? matchedItem.sku : clean);
  }

  function handleAddDraftLine() {
    const cleanSku = pickerSku.trim().toUpperCase();
    if (!cleanSku) return;
    const matched = inventory.find((i) => i.sku.toUpperCase() === cleanSku);
    const qty = Math.max(1, Math.round(Number(pickerQty) || 1));
    const bin = (pickerBin.trim() || matched?.primaryBin || '').toUpperCase();

    setDraftLines((prev) => {
      const existingIdx = prev.findIndex((l) => l.sku === cleanSku);
      let next: DraftInboundLine[];
      if (existingIdx >= 0) {
        next = prev.map((l, idx) =>
          idx === existingIdx ? { ...l, quantity: l.quantity + qty, targetBin: bin || l.targetBin } : l
        );
      } else {
        next = [
          ...prev,
          {
            sku: cleanSku,
            title: matched?.title || cleanSku,
            barcode: matched?.barcode || '',
            quantity: qty,
            targetBin: bin,
            location: matched?.location || '',
          },
        ];
      }
      const nextSum = next.reduce((s, l) => s + l.quantity, 0);
      setTotalUnits(nextSum);
      setItemsSummary(next.map((l) => `${l.quantity}x ${l.sku}`).join(', '));
      return next;
    });
    setPickerSku('');
    setPickerQty(50);
    setPickerBin('');
  }

  function handleRemoveDraftLine(skuToRemove: string) {
    setDraftLines((prev) => {
      const next = prev.filter((l) => l.sku !== skuToRemove);
      if (next.length > 0) {
        setTotalUnits(next.reduce((s, l) => s + l.quantity, 0));
        setItemsSummary(next.map((l) => `${l.quantity}x ${l.sku}`).join(', '));
      } else {
        setItemsSummary('');
      }
      return next;
    });
  }

  async function handleCreatePo(e: FormEvent) {
    e.preventDefault();
    const wh = warehouses.find((w) => w.id === (warehouseId || warehouses[0]?.id));
    if (!wh) {
      setErrorMsg(isAr ? 'أضف مستودعاً أولاً.' : 'Create a warehouse first.');
      return;
    }
    const cleanFrom = fromParty.trim();
    if (cleanFrom.length < 2) {
      setErrorMsg('Please enter the sender / brand / supplier name.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    try {
      const lineItems: InboundLineItem[] = draftLines.map((d) => ({
        sku: d.sku,
        title: d.title,
        barcode: d.barcode,
        quantity: d.quantity,
        receivedQty: 0,
        targetBin: d.targetBin,
        location: d.location,
      }));
      const computedUnits =
        lineItems.length > 0
          ? lineItems.reduce((s, l) => s + l.quantity, 0)
          : Math.max(1, Math.round(Number(totalUnits) || 1));

      await createInboundPO({
        tenantId,
        supplierName: cleanFrom,
        fromParty: cleanFrom,
        toParty: toParty.trim() || wh.name,
        warehouseId: wh.id,
        warehouseCode: wh.code,
        expectedDate,
        itemsSummary:
          itemsSummary.trim() ||
          (lineItems.length > 0
            ? lineItems.map((l) => `${l.quantity}x ${l.sku}`).join(', ')
            : 'Inbound Shipment'),
        lineItems,
        targetSku: lineItems[0]?.sku,
        targetBin: lineItems[0]?.targetBin,
        totalUnits: computedUnits,
        actorUid,
        actorName,
      });
      setCreateModal(false);
      setFromParty('');
      setToParty('');
      setDraftLines([]);
      setItemsSummary('');
      setTotalUnits(200);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create inbound PO.');
    } finally {
      setBusy(false);
    }
  }

  async function handleReceiveSubmit(e: FormEvent) {
    e.preventDefault();
    if (!receiveTarget) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const matchedWarehouse = warehouses.find((w) => w.id === receiveTarget.warehouseId);

      if (receiveTarget.lineItems && receiveTarget.lineItems.length > 0 && lineReceiveInputs.length > 0) {
        const updatedLineItems: InboundLineItem[] = receiveTarget.lineItems.map((orig, idx) => {
          const inp = lineReceiveInputs[idx];
          const clampedLineQty = Math.max(
            orig.receivedQty,
            Math.min(orig.quantity, Math.round(Number(inp?.cumulativeQty ?? orig.receivedQty)))
          );
          return {
            ...orig,
            receivedQty: clampedLineQty,
            targetBin: (inp?.targetBin || orig.targetBin || '').trim().toUpperCase(),
          };
        });

        const itemPutAways = updatedLineItems
          .map((updated, idx) => {
            const orig = receiveTarget.lineItems![idx];
            const delta = Math.max(0, updated.receivedQty - orig.receivedQty);
            const cleanSku = updated.sku.trim().toUpperCase();
            const cleanBin = (updated.targetBin || '').trim().toUpperCase();
            const matchedInventory =
              inventory.find(
                (item) => item.sku.toUpperCase() === cleanSku && item.warehouseId === receiveTarget.warehouseId
              ) || inventory.find((item) => item.sku.toUpperCase() === cleanSku);
            const matchedBin = cleanBin
              ? bins.find((b) => b.binCode.toUpperCase() === cleanBin && b.warehouseId === receiveTarget.warehouseId)
              : undefined;
            return {
              sku: cleanSku,
              delta,
              targetBin: cleanBin || undefined,
              matchedInventory,
              matchedBin,
            };
          })
          .filter((pa) => pa.delta > 0);

        const nextTotalReceived = Math.min(
          receiveTarget.totalUnits,
          updatedLineItems.reduce((s, li) => s + li.receivedQty, 0)
        );

        await receiveInboundUnits({
          tenantId,
          poId: receiveTarget.id,
          poNumber: receiveTarget.poNumber,
          receivedUnits: nextTotalReceived,
          previousReceivedUnits: receiveTarget.receivedUnits,
          totalUnits: receiveTarget.totalUnits,
          lineItems: updatedLineItems,
          itemPutAways,
          matchedWarehouse,
          actorUid,
          actorName,
        });
      } else {
        const cleanSku = receiveSku.trim().toUpperCase();
        const cleanBin = receiveBin.trim().toUpperCase();
        const matchedInventory = cleanSku
          ? inventory.find(
              (item) =>
                item.sku.toUpperCase() === cleanSku && item.warehouseId === receiveTarget.warehouseId
            ) || inventory.find((item) => item.sku.toUpperCase() === cleanSku)
          : undefined;
        const matchedBin = cleanBin
          ? bins.find(
              (b) =>
                b.binCode.toUpperCase() === cleanBin && b.warehouseId === receiveTarget.warehouseId
            )
          : undefined;

        await receiveInboundUnits({
          tenantId,
          poId: receiveTarget.id,
          poNumber: receiveTarget.poNumber,
          receivedUnits: receiveQty,
          previousReceivedUnits: receiveTarget.receivedUnits,
          totalUnits: receiveTarget.totalUnits,
          targetSku: cleanSku || undefined,
          targetBin: cleanBin || undefined,
          matchedInventory,
          matchedBin,
          matchedWarehouse,
          actorUid,
          actorName,
        });
      }
      setReceiveTarget(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to record receiving scan.');
    } finally {
      setBusy(false);
    }
  }

  function handleExportCsv() {
    downloadCsv(
      `gadolyo-inbound-asns-${tenantId}.csv`,
      [
        'ASN/PO',
        'From (Supplier/Brand)',
        'To (Warehouse)',
        'To Party / Note',
        'Items',
        'Target Bin',
        'Expected Date',
        'Received',
        'Total',
        'Status',
        'Manifest',
      ],
      filtered.map((po) => [
        po.poNumber,
        po.fromParty || po.supplierName,
        po.warehouseCode,
        po.toParty || '',
        po.lineItems && po.lineItems.length > 0
          ? po.lineItems.map((li) => `${li.sku} x${li.quantity}`).join(' | ')
          : po.targetSku || '',
        po.targetBin || '',
        po.expectedDate,
        po.receivedUnits,
        po.totalUnits,
        po.status,
        po.itemsSummary,
      ])
    );
  }

  const warehouseBins = receiveTarget
    ? bins.filter((b) => b.warehouseId === receiveTarget.warehouseId)
    : bins.filter((b) => b.warehouseId === (warehouseId || warehouses[0]?.id));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-500 dark:text-slate-400">
          <span>
            {filtered.length} ASNs · {filtered.filter((p) => p.status !== 'Completed').length}{' '}
            {isAr ? 'أرصفة مفتوحة' : 'open docks'}
          </span>
          {scanFilter && (
            <button
              type="button"
              onClick={() => setScanFilter('')}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 cursor-pointer"
            >
              <span>{scanFilter}</span>
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" />
            {isAr ? 'مسح بالباركود' : 'Scan Barcode'}
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            {isAr ? 'تصدير CSV' : 'Export CSV'}
          </button>
          {canManage && (
            <button
              type="button"
              onClick={() => {
                setWarehouseId(warehouses[0]?.id || '');
                setDraftLines([]);
                setItemsSummary('');
                setTotalUnits(200);
                setCreateModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {t.createPo}
            </button>
          )}
        </div>
      </div>

      {/* Inbound Multi-Dimension Filter Bar (Item / From -> To / Status / Min Units) */}
      <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
            <Filter className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>Filter Inbound by Item, Sender → Destination & Units</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums">
            <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
              {filtered.length} Shipments · {filterStats.totalReceived.toLocaleString()} / {filterStats.totalExpected.toLocaleString()} units
            </span>
            {itemFilter && (
              <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 font-semibold">
                {itemFilter}: {filterStats.itemUnitsMatched.toLocaleString()} units matched
              </span>
            )}
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div>
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              Item / SKU
            </label>
            <select
              value={itemFilter}
              onChange={(e) => setItemFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
            >
              <option value="">All Items / SKUs</option>
              {allSkuOptions.map((opt) => (
                <option key={opt.sku} value={opt.sku}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              From (Supplier / Brand)
            </label>
            <select
              value={fromFilter}
              onChange={(e) => setFromFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            >
              <option value="">All Senders</option>
              {distinctFromOptions.map((party) => (
                <option key={party} value={party}>
                  {party}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              To (Warehouse / Recipient)
            </label>
            <select
              value={toFilter}
              onChange={(e) => setToFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            >
              <option value="">All Destinations</option>
              {distinctToOptions.map((dest) => (
                <option key={dest} value={dest}>
                  {dest}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              Dock Status
            </label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | InboundStatus)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            >
              <option value="ALL">All Statuses</option>
              <option value="Expected">Expected</option>
              <option value="Receiving">Receiving</option>
              <option value="Completed">Completed</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              Min Units
            </label>
            <input
              type="number"
              min={0}
              value={minQtyFilter}
              onChange={(e) => setMinQtyFilter(e.target.value)}
              placeholder="e.g. 50"
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono tabular-nums"
            />
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 text-start">ASN / PO</th>
                <th className="py-3 px-4 text-start">From → To</th>
                <th className="py-3 px-4 text-start">Items & Put-Away</th>
                <th className="py-3 px-4 text-start">{isAr ? 'تاريخ الوصول' : 'Expected Date'}</th>
                <th className="py-3 px-4 text-end">{isAr ? 'المستلم / الإجمالي' : 'Received / Total'}</th>
                <th className="py-3 px-4 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                <th className="py-3 px-4 text-end">{isAr ? 'الاستلام' : 'Dock Action'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 px-4 text-center text-slate-500">
                    {t.noResults}
                  </td>
                </tr>
              ) : (
                filtered.map((po) => {
                  const sender = po.fromParty || po.supplierName;
                  const receiver = po.toParty ? `${po.warehouseCode} (${po.toParty})` : po.warehouseCode;
                  return (
                    <tr key={po.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3.5 px-4 font-mono font-semibold text-slate-900 dark:text-white align-top">
                        {po.poNumber}
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100">
                          <span>{sender}</span>
                          <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                          <span className="font-mono text-blue-700 dark:text-blue-400">{receiver}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{po.itemsSummary}</div>
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        {po.lineItems && po.lineItems.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {po.lineItems.map((li) => (
                              <span
                                key={li.sku}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-mono ${
                                  itemFilter && li.sku.toUpperCase() === itemFilter.toUpperCase()
                                    ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-300 dark:border-blue-700 text-blue-800 dark:text-blue-200 font-semibold'
                                    : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                                }`}
                              >
                                <span>{li.sku}</span>
                                <span className="text-slate-400">×</span>
                                <span className="font-semibold">{li.quantity}</span>
                                {li.targetBin && <span className="text-blue-600 dark:text-blue-400">({li.targetBin})</span>}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <div>
                            <div className="font-mono text-slate-800 dark:text-slate-200">{po.warehouseCode}</div>
                            {(po.targetSku || po.targetBin) && (
                              <div className="text-[11px] font-mono text-blue-600 dark:text-blue-400">
                                {po.targetSku || '—'} {po.targetBin ? `→ ${po.targetBin}` : ''}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300 align-top">
                        {po.expectedDate}
                      </td>
                      <td className="py-3.5 px-4 text-end font-mono tabular-nums align-top">
                        <span className="font-semibold text-slate-900 dark:text-white">{po.receivedUnits}</span> /{' '}
                        {po.totalUnits}
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <StatusIndicator label={po.status} />
                      </td>
                      <td className="py-3.5 px-4 text-end align-top">
                        {canOperate && po.status !== 'Completed' ? (
                          <button
                            type="button"
                            onClick={() => openReceiveModal(po)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 text-[11px] font-semibold cursor-pointer"
                          >
                            <PackageCheck className="w-3.5 h-3.5" />
                            {isAr ? 'استلام وتسكين' : 'Receive'}
                          </button>
                        ) : (
                          <span className="text-[11px] font-mono text-slate-400">
                            {po.status === 'Completed' ? (isAr ? 'مكتمل' : 'Closed') : isAr ? 'عرض' : 'View'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Inbound PO Modal with From -> To and Multi-Item Inventory Picker */}
      {createModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="max-w-2xl w-full max-h-[90vh] overflow-y-auto rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base">{t.createPo}</h3>
              <button type="button" onClick={() => setCreateModal(false)} className="text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreatePo} className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">From (Supplier / Brand)</label>
                  <input
                    type="text"
                    required
                    value={fromParty}
                    onChange={(e) => setFromParty(e.target.value)}
                    placeholder="e.g. Nike Egypt / Foxconn Co."
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">To (Recipient / Brand Hub Note)</label>
                  <input
                    type="text"
                    value={toParty}
                    onChange={(e) => setToParty(e.target.value)}
                    placeholder="e.g. Cairo Hub · Dock B"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Destination Warehouse</label>
                  <select
                    value={warehouseId}
                    onChange={(e) => setWarehouseId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code} · {w.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{isAr ? 'تاريخ الوصول' : 'Expected Date'}</label>
                  <input
                    type="date"
                    required
                    value={expectedDate}
                    onChange={(e) => setExpectedDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
              </div>

              {/* Inventory Item Picker -> Multi-Item Inbound Manifest */}
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    Add Inventory Items to Inbound Shipment
                  </span>
                  <span className="text-[11px] font-mono text-slate-500">
                    {draftLines.length} SKUs · {draftLines.reduce((s, l) => s + l.quantity, 0)} units
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                  <div className="sm:col-span-5">
                    <label className="block text-[11px] font-medium mb-1">Inventory Item (SKU)</label>
                    <select
                      value={pickerSku}
                      onChange={(e) => {
                        const nextSku = e.target.value;
                        setPickerSku(nextSku);
                        const matched = inventory.find((i) => i.sku === nextSku);
                        if (matched) setPickerBin(matched.primaryBin);
                      }}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                    >
                      <option value="">Select SKU from catalog...</option>
                      {inventory.map((item) => (
                        <option key={item.id} value={item.sku}>
                          {item.sku} · {item.title} ({item.onHand} on hand)
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium mb-1">Qty</label>
                    <input
                      type="number"
                      min={1}
                      value={pickerQty}
                      onChange={(e) => setPickerQty(Math.max(1, Number(e.target.value) || 1))}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-medium mb-1">Target Bin</label>
                    <input
                      type="text"
                      list="inbound-bin-options"
                      value={pickerBin}
                      onChange={(e) => setPickerBin(e.target.value.toUpperCase())}
                      placeholder="A-01-R01"
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                    />
                    <datalist id="inbound-bin-options">
                      {warehouseBins.map((b) => (
                        <option key={b.id} value={b.binCode} />
                      ))}
                    </datalist>
                  </div>
                  <div className="sm:col-span-2">
                    <button
                      type="button"
                      disabled={!pickerSku}
                      onClick={handleAddDraftLine}
                      className="w-full inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer disabled:opacity-40"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add
                    </button>
                  </div>
                </div>

                {draftLines.length > 0 && (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                    {draftLines.map((line) => (
                      <div key={line.sku} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <span className="font-mono font-semibold text-slate-900 dark:text-white">{line.sku}</span>
                          <span className="text-slate-500 dark:text-slate-400 ms-2 truncate">{line.title}</span>
                          {line.targetBin && (
                            <span className="ms-2 font-mono text-[11px] text-blue-600 dark:text-blue-400">
                              → {line.targetBin}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="font-mono font-bold tabular-nums">{line.quantity} units</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveDraftLine(line.sku)}
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                            aria-label={`Remove ${line.sku}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium mb-1">{isAr ? 'وصف الشحنة' : 'Manifest Summary'}</label>
                  <input
                    type="text"
                    required={draftLines.length === 0}
                    value={itemsSummary}
                    onChange={(e) => setItemsSummary(e.target.value)}
                    placeholder="Auto-filled from items or enter custom manifest..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{isAr ? 'إجمالي الوحدات' : 'Total Expected Units'}</label>
                  <input
                    type="number"
                    min={1}
                    required
                    readOnly={draftLines.length > 0}
                    value={totalUnits}
                    onChange={(e) => setTotalUnits(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono tabular-nums read-only:opacity-75"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateModal(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                >
                  {t.createPo}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Dock Receive & Put-Away Modal (supports multi-item or legacy single-SKU) */}
      {receiveTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="max-w-xl w-full max-h-[90vh] overflow-y-auto rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display font-bold text-base">
                  {isAr ? 'استلام الرصيف والتسكين' : 'Dock Scan & Put-Away'} · {receiveTarget.poNumber}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {receiveTarget.fromParty || receiveTarget.supplierName} → {receiveTarget.warehouseCode}
                  {receiveTarget.toParty ? ` (${receiveTarget.toParty})` : ''}
                </p>
              </div>
              <button type="button" onClick={() => setReceiveTarget(null)} className="text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleReceiveSubmit} className="space-y-3">
              {receiveTarget.lineItems && receiveTarget.lineItems.length > 0 ? (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Line-Item Put-Away into Inventory
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setLineReceiveInputs((prev) =>
                          prev.map((row, idx) => ({
                            ...row,
                            cumulativeQty: receiveTarget.lineItems![idx].quantity,
                          }))
                        )
                      }
                      className="px-2.5 py-1 rounded-md bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-[11px] font-semibold cursor-pointer"
                    >
                      Receive All Remaining
                    </button>
                  </div>

                  <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
                    {receiveTarget.lineItems.map((orig, idx) => {
                      const inp = lineReceiveInputs[idx] || {
                        sku: orig.sku,
                        cumulativeQty: orig.receivedQty,
                        targetBin: orig.targetBin || '',
                      };
                      const delta = Math.max(0, inp.cumulativeQty - orig.receivedQty);
                      return (
                        <div key={orig.sku} className="p-3 bg-slate-50/70 dark:bg-slate-950/50 space-y-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <span className="font-mono font-bold text-slate-900 dark:text-white">{orig.sku}</span>
                              <span className="ms-2 text-slate-500 dark:text-slate-400">{orig.title}</span>
                            </div>
                            <span className="font-mono text-[11px] text-slate-500">
                              Ordered: {orig.quantity} · Prev: {orig.receivedQty}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-2.5">
                            <div>
                              <label className="block text-[11px] font-medium mb-1">Cumulative Received</label>
                              <input
                                type="number"
                                min={orig.receivedQty}
                                max={orig.quantity}
                                value={inp.cumulativeQty}
                                onChange={(e) => {
                                  const nextVal = Number(e.target.value);
                                  setLineReceiveInputs((prev) =>
                                    prev.map((row, i) => (i === idx ? { ...row, cumulativeQty: nextVal } : row))
                                  );
                                }}
                                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono tabular-nums"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium mb-1">Put-Away Bin</label>
                              <input
                                type="text"
                                list="dock-receive-bins"
                                value={inp.targetBin}
                                onChange={(e) => {
                                  const nextBin = e.target.value.toUpperCase();
                                  setLineReceiveInputs((prev) =>
                                    prev.map((row, i) => (i === idx ? { ...row, targetBin: nextBin } : row))
                                  );
                                }}
                                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                              />
                            </div>
                          </div>
                          {delta > 0 && (
                            <p className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                              +{delta} units will increment {orig.sku} onHand stock
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <datalist id="dock-receive-bins">
                    {warehouseBins.map((b) => (
                      <option key={b.id} value={b.binCode} />
                    ))}
                  </datalist>
                </div>
              ) : (
                <>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {isAr ? 'المتوقع:' : 'Expected:'}{' '}
                    <span className="font-mono font-semibold">{receiveTarget.totalUnits}</span>{' '}
                    {isAr ? 'وحدة' : 'units'} ({receiveTarget.itemsSummary})
                  </p>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1">
                        {isAr ? 'تحديث مخزون الصنف (SKU)' : 'Put-Away SKU'}
                      </label>
                      <select
                        value={receiveSku}
                        onChange={(e) => {
                          const nextSku = e.target.value;
                          setReceiveSku(nextSku);
                          const matched = inventory.find((i) => i.sku === nextSku);
                          if (matched) setReceiveBin(matched.primaryBin);
                        }}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                      >
                        <option value="">{isAr ? 'استلام بدون تحديث SKU' : 'Track ASN units only'}</option>
                        {inventory.map((item) => (
                          <option key={item.id} value={item.sku}>
                            {item.sku} ({item.warehouseCode})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">
                        {isAr ? 'الرف المستهدف (Bin)' : 'Target Bin'}
                      </label>
                      <input
                        type="text"
                        list="dock-receive-bins"
                        value={receiveBin}
                        onChange={(e) => setReceiveBin(e.target.value.toUpperCase())}
                        placeholder="A-01-R04"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                      />
                      <datalist id="dock-receive-bins">
                        {warehouseBins.map((b) => (
                          <option key={b.id} value={b.binCode} />
                        ))}
                      </datalist>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {isAr ? 'إجمالي الوحدات المستلمة حتى الآن' : 'Cumulative Units Received'}
                    </label>
                    <input
                      type="number"
                      min={receiveTarget.receivedUnits}
                      max={receiveTarget.totalUnits}
                      required
                      value={receiveQty}
                      onChange={(e) => setReceiveQty(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                    />
                    {receiveSku && receiveQty > receiveTarget.receivedUnits && (
                      <p className="mt-1 text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                        +{receiveQty - receiveTarget.receivedUnits}{' '}
                        {isAr
                          ? `وحدة ستُضاف تلقائياً إلى مخزون ${receiveSku}`
                          : `units will be added directly to ${receiveSku} onHand`}
                      </p>
                    )}
                  </div>
                </>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReceiveTarget(null)}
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

      <BarcodeScannerModal
        open={scannerOpen}
        lang={lang}
        title={isAr ? 'مسح باركود الشحنة أو الصنف' : 'Scan ASN or SKU Barcode'}
        sampleCodes={[
          ...inboundPos.filter((p) => p.status !== 'Completed').slice(0, 2).map((p) => p.poNumber),
          ...inventory.slice(0, 2).map((i) => i.barcode),
        ]}
        onDetected={handleBarcodeDetected}
        onClose={() => setScannerOpen(false)}
      />
    </div>
  );
}
