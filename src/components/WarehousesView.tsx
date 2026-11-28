import { useState, type FormEvent } from 'react';
import { ArrowRightLeft, Download, Grid, MapPin, Plus, X } from 'lucide-react';
import { getCopy } from '../i18n';
import {
  createWarehouse,
  createWarehouseBin,
  executeStockTransfer,
  updateBinState,
  updateWarehouseStatus,
} from '../services/wmsService';
import type {
  BinStatus,
  BinType,
  InventoryItem,
  Language,
  StockTransfer,
  Warehouse,
  WarehouseBin,
  WarehouseStatus,
} from '../types/wms';
import { downloadCsv } from '../utils/exportCsv';
import { StatusIndicator } from './StatusIndicator';

interface WarehousesViewProps {
  lang: Language;
  tenantId: string;
  actorUid: string;
  actorName: string;
  canOperate: boolean;
  canManage: boolean;
  warehouses: Warehouse[];
  bins: WarehouseBin[];
  inventory: InventoryItem[];
  transfers: StockTransfer[];
  searchQuery: string;
}

export function WarehousesView({
  lang,
  tenantId,
  actorUid,
  actorName,
  canOperate,
  canManage,
  warehouses,
  bins,
  inventory,
  transfers,
  searchQuery,
}: WarehousesViewProps) {
  const t = getCopy(lang);
  const isAr = lang === 'ar';
  const [whModal, setWhModal] = useState(false);
  const [binModal, setBinModal] = useState(false);
  const [transferModal, setTransferModal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Warehouse form
  const [whCode, setWhCode] = useState('');
  const [whName, setWhName] = useState('');
  const [whRegion, setWhRegion] = useState('');
  const [whAddress, setWhAddress] = useState('');
  const [whCutoff, setWhCutoff] = useState('17:00 UTC');
  const [whCapacity, setWhCapacity] = useState(15000);
  const [whZones, setWhZones] = useState(4);

  // Bin form
  const [binWhId, setBinWhId] = useState(warehouses[0]?.id || '');
  const [binZone, setBinZone] = useState('Zone A');
  const [binAisle, setBinAisle] = useState('A-01');
  const [binCode, setBinCode] = useState('');
  const [binType, setBinType] = useState<BinType>('Shelf');
  const [binMax, setBinMax] = useState(500);

  // Transfer form
  const [trfSourceId, setTrfSourceId] = useState(inventory[0]?.id || '');
  const [trfToWhId, setTrfToWhId] = useState(warehouses[1]?.id || warehouses[0]?.id || '');
  const [trfToBin, setTrfToBin] = useState('');
  const [trfQty, setTrfQty] = useState(10);
  const [trfNotes, setTrfNotes] = useState('');

  const q = searchQuery.trim().toLowerCase();
  const filteredBins = bins.filter(
    (b) =>
      !q ||
      b.binCode.toLowerCase().includes(q) ||
      b.warehouseCode.toLowerCase().includes(q) ||
      b.zone.toLowerCase().includes(q) ||
      b.primarySku.toLowerCase().includes(q)
  );

  async function handleCreateWarehouse(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg('');
    try {
      await createWarehouse({
        tenantId,
        code: whCode,
        name: whName,
        region: whRegion,
        address: whAddress,
        cutoffTime: whCutoff,
        totalCapacity: whCapacity,
        activeZones: whZones,
        actorUid,
        actorName,
      });
      setWhModal(false);
      setWhCode('');
      setWhName('');
      setWhRegion('');
      setWhAddress('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to add warehouse.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateBin(e: FormEvent) {
    e.preventDefault();
    const wh = warehouses.find((w) => w.id === (binWhId || warehouses[0]?.id));
    if (!wh) {
      setErrorMsg('Create a warehouse first.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    try {
      await createWarehouseBin({
        tenantId,
        warehouseId: wh.id,
        warehouseCode: wh.code,
        zone: binZone,
        aisle: binAisle,
        binCode,
        binType,
        maxUnits: binMax,
        actorUid,
        actorName,
      });
      setBinModal(false);
      setBinCode('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to add bin.');
    } finally {
      setBusy(false);
    }
  }

  async function cycleWarehouseStatus(w: Warehouse) {
    const next: WarehouseStatus =
      w.status === 'Online' ? 'Maintenance' : w.status === 'Maintenance' ? 'At Capacity' : 'Online';
    try {
      await updateWarehouseStatus({
        tenantId,
        warehouseId: w.id,
        code: w.code,
        status: next,
        occupiedUnits: w.occupiedUnits,
        actorUid,
        actorName,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update warehouse status.');
    }
  }

  async function toggleBinLock(b: WarehouseBin) {
    const next: BinStatus = b.status === 'Locked' ? (b.currentUnits > 0 ? 'Occupied' : 'Available') : 'Locked';
    try {
      await updateBinState({
        tenantId,
        binId: b.id,
        binCode: b.binCode,
        status: next,
        currentUnits: b.currentUnits,
        primarySku: b.primarySku,
        actorUid,
        actorName,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update bin.');
    }
  }

  async function handleTransferSubmit(e: FormEvent) {
    e.preventDefault();
    const sourceItem = inventory.find((i) => i.id === (trfSourceId || inventory[0]?.id));
    if (!sourceItem) {
      setErrorMsg(isAr ? 'اختر صنفاً للتحويل أولاً.' : 'Select a source SKU item first.');
      return;
    }
    const fromWarehouse = warehouses.find((w) => w.id === sourceItem.warehouseId);
    const toWarehouse = warehouses.find((w) => w.id === trfToWhId);
    if (!fromWarehouse || !toWarehouse) {
      setErrorMsg(isAr ? 'اختر مستودعاً مستهدفاً صالحاً.' : 'Select a valid destination warehouse.');
      return;
    }
    const cleanBin = (trfToBin || 'STAGE-01').trim().toUpperCase();
    const destinationExistingItem = inventory.find(
      (i) => i.id !== sourceItem.id && i.sku.toUpperCase() === sourceItem.sku.toUpperCase() && i.warehouseId === toWarehouse.id
    );
    const destinationBin = bins.find(
      (b) => b.warehouseId === toWarehouse.id && b.binCode.toUpperCase() === cleanBin
    );

    setBusy(true);
    setErrorMsg('');
    try {
      await executeStockTransfer({
        tenantId,
        sourceItem,
        destinationExistingItem,
        fromWarehouse,
        toWarehouse,
        destinationBin,
        toBinCode: cleanBin,
        quantity: trfQty,
        notes: trfNotes,
        canCreateDestinationSku: canManage,
        actorUid,
        actorName,
      });
      setTransferModal(false);
      setTrfNotes('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to execute stock transfer.');
    } finally {
      setBusy(false);
    }
  }

  function handleExportCsv() {
    downloadCsv(
      `gadolyo-warehouses-bins-${tenantId}.csv`,
      ['Type', 'Warehouse', 'Bin / Transfer #', 'Zone / Route', 'SKU', 'Units / Max', 'Status'],
      [
        ...warehouses.map((w) => [
          'Facility',
          w.code,
          w.name,
          w.region,
          `${w.activeZones} zones`,
          `${w.occupiedUnits} / ${w.totalCapacity}`,
          w.status,
        ]),
        ...filteredBins.map((b) => [
          'Bin',
          b.warehouseCode,
          b.binCode,
          `${b.zone} / ${b.aisle}`,
          b.primarySku || '',
          `${b.currentUnits} / ${b.maxUnits}`,
          b.status,
        ]),
        ...transfers.map((tr) => [
          'Transfer',
          `${tr.fromWarehouseCode} -> ${tr.toWarehouseCode}`,
          tr.transferNumber,
          tr.toBinCode,
          tr.sku,
          tr.quantity,
          tr.status,
        ]),
      ]
    );
  }

  const selectedSourceItem = inventory.find((i) => i.id === (trfSourceId || inventory[0]?.id));
  const selectedSourceAvailable = selectedSourceItem
    ? Math.max(0, selectedSourceItem.onHand - selectedSourceItem.reserved)
    : 0;
  const destBins = bins.filter((b) => b.warehouseId === trfToWhId);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
          {warehouses.length} {isAr ? 'مستودعات' : 'facilities'} · {bins.length}{' '}
          {isAr ? 'مواقع تخزين' : 'bin locations'} · {transfers.length}{' '}
          {isAr ? 'تحويلات مخزنية' : 'stock transfers'}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            {isAr ? 'تصدير CSV' : 'Export CSV'}
          </button>
          {canOperate && warehouses.length > 0 && inventory.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const firstSku = inventory[0];
                setTrfSourceId(firstSku?.id || '');
                const altWh = warehouses.find((w) => w.id !== firstSku?.warehouseId) || warehouses[0];
                setTrfToWhId(altWh?.id || '');
                const firstDestBin = bins.find((b) => b.warehouseId === altWh?.id);
                setTrfToBin(firstDestBin?.binCode || 'STAGE-01');
                setTrfQty(1);
                setErrorMsg('');
                setTransferModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/70 cursor-pointer"
            >
              <ArrowRightLeft className="w-3.5 h-3.5" />
              {isAr ? 'تحويل بين المستودعات' : 'Stock Transfer'}
            </button>
          )}
          {canManage && (
            <>
              <button
                type="button"
                onClick={() => {
                  setBinWhId(warehouses[0]?.id || '');
                  setBinModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Grid className="w-3.5 h-3.5" />
                {t.addBin}
              </button>
              <button
                type="button"
                onClick={() => setWhModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {t.addWarehouse}
              </button>
            </>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Facility Nodes */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {warehouses.map((w) => {
          const pct = w.totalCapacity > 0 ? Math.min(100, Math.round((w.occupiedUnits / w.totalCapacity) * 100)) : 0;
          return (
            <div
              key={w.id}
              className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-xs px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                      {w.code}
                    </span>
                    <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-white">{w.name}</h3>
                  </div>
                  <div className="mt-1.5 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    <MapPin className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {w.region} · {w.address}
                    </span>
                  </div>
                </div>
                {canOperate ? (
                  <button type="button" onClick={() => void cycleWarehouseStatus(w)} className="cursor-pointer">
                    <StatusIndicator label={w.status} />
                  </button>
                ) : (
                  <StatusIndicator label={w.status} />
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-500 dark:text-slate-400">Capacity Utilization</span>
                  <span className="font-mono font-semibold tabular-nums">
                    {w.occupiedUnits.toLocaleString()} / {w.totalCapacity.toLocaleString()} ({pct}%)
                  </span>
                </div>
                <div className="h-2 rounded bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div className="h-full bg-blue-600" style={{ width: `${pct}%` }} />
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-mono tabular-nums">{w.activeZones} active zones</span>
                <span className="font-mono">Same-day cutoff: {w.cutoffTime}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Rack / Bin Matrix Table */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
            {lang === 'ar' ? 'خريطة المواقع والرفوف (Bins)' : 'Zone, Aisle & Bin Matrix'}
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 text-start">Bin Code</th>
                <th className="py-3 px-4 text-start">Facility / Zone</th>
                <th className="py-3 px-4 text-start">Type</th>
                <th className="py-3 px-4 text-start">Primary SKU</th>
                <th className="py-3 px-4 text-end">Occupancy</th>
                <th className="py-3 px-4 text-start">Status</th>
                <th className="py-3 px-4 text-end">Control</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {filteredBins.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 px-4 text-center text-slate-500">
                    {t.noResults}
                  </td>
                </tr>
              ) : (
                filteredBins.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-mono font-semibold text-slate-900 dark:text-white">{b.binCode}</td>
                    <td className="py-3 px-4">
                      <span className="font-mono text-slate-700 dark:text-slate-300">{b.warehouseCode}</span>
                      <span className="text-slate-400"> · {b.zone} / {b.aisle}</span>
                    </td>
                    <td className="py-3 px-4">{b.binType}</td>
                    <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-300">
                      {b.primarySku || '—'}
                    </td>
                    <td className="py-3 px-4 text-end font-mono tabular-nums">
                      {b.currentUnits.toLocaleString()} / {b.maxUnits.toLocaleString()}
                    </td>
                    <td className="py-3 px-4">
                      <StatusIndicator label={b.status} />
                    </td>
                    <td className="py-3 px-4 text-end">
                      {canOperate ? (
                        <button
                          type="button"
                          onClick={() => void toggleBinLock(b)}
                          className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          {b.status === 'Locked' ? 'Unlock' : 'Lock Bin'}
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400">View</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Inter-Warehouse Stock Transfers Ledger */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ArrowRightLeft className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
              {isAr ? 'سجل التحويلات المخزنية بين الفروع' : 'Inter-Warehouse Stock Transfers'}
            </h3>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">{transfers.length} transfers</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 text-start">{isAr ? 'رقم التحويل' : 'Transfer #'}</th>
                <th className="py-3 px-4 text-start">{isAr ? 'الصنف' : 'SKU'}</th>
                <th className="py-3 px-4 text-start">{isAr ? 'المسار والرف' : 'Route & Target Bin'}</th>
                <th className="py-3 px-4 text-end">{isAr ? 'الكمية' : 'Quantity'}</th>
                <th className="py-3 px-4 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                <th className="py-3 px-4 text-start">{isAr ? 'ملاحظات' : 'Notes'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {transfers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 px-4 text-center text-slate-500">
                    {isAr
                      ? 'لا توجد تحويلات بين المستودعات بعد. استخدم زر تحويل بين المستودعات أعلاه.'
                      : 'No inter-warehouse stock transfers logged yet.'}
                  </td>
                </tr>
              ) : (
                transfers.map((tr) => (
                  <tr key={tr.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-mono font-semibold text-slate-900 dark:text-white">
                      {tr.transferNumber}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-mono font-semibold text-slate-800 dark:text-slate-200">{tr.sku}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">{tr.productTitle}</div>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs">
                      <span className="text-slate-700 dark:text-slate-200">{tr.fromWarehouseCode}</span> →{' '}
                      <span className="font-semibold text-blue-600 dark:text-blue-400">{tr.toWarehouseCode}</span>{' '}
                      <span className="text-slate-400">({tr.toBinCode})</span>
                    </td>
                    <td className="py-3 px-4 text-end font-mono font-semibold tabular-nums">{tr.quantity}</td>
                    <td className="py-3 px-4">
                      <StatusIndicator label={tr.status} tone="emerald" />
                    </td>
                    <td className="py-3 px-4 text-slate-500 dark:text-slate-400">{tr.notes || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {whModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base">{t.addWarehouse}</h3>
              <button type="button" onClick={() => setWhModal(false)} className="text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateWarehouse} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Node Code</label>
                  <input
                    type="text"
                    required
                    value={whCode}
                    onChange={(e) => setWhCode(e.target.value.toUpperCase())}
                    placeholder="MENA-RUH-1"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Cutoff Time</label>
                  <input
                    type="text"
                    required
                    value={whCutoff}
                    onChange={(e) => setWhCutoff(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Facility Name</label>
                <input
                  type="text"
                  required
                  value={whName}
                  onChange={(e) => setWhName(e.target.value)}
                  placeholder="Riyadh Logistics Park"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Region</label>
                <input
                  type="text"
                  required
                  value={whRegion}
                  onChange={(e) => setWhRegion(e.target.value)}
                  placeholder="Middle East"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Address</label>
                <input
                  type="text"
                  required
                  value={whAddress}
                  onChange={(e) => setWhAddress(e.target.value)}
                  placeholder="Gate 14, Sulay Industrial Zone"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Total Capacity (Units)</label>
                  <input
                    type="number"
                    min={100}
                    required
                    value={whCapacity}
                    onChange={(e) => setWhCapacity(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Active Zones</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={whZones}
                    onChange={(e) => setWhZones(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setWhModal(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                >
                  {t.addWarehouse}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {binModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base">{t.addBin}</h3>
              <button type="button" onClick={() => setBinModal(false)} className="text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateBin} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Warehouse</label>
                  <select
                    value={binWhId}
                    onChange={(e) => setBinWhId(e.target.value)}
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
                  <label className="block text-xs font-medium mb-1">Bin Type</label>
                  <select
                    value={binType}
                    onChange={(e) => setBinType(e.target.value as BinType)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="Shelf">Shelf</option>
                    <option value="Pallet">Pallet</option>
                    <option value="Cold">Cold</option>
                    <option value="Bulk">Bulk</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Zone</label>
                  <input
                    type="text"
                    required
                    value={binZone}
                    onChange={(e) => setBinZone(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Aisle</label>
                  <input
                    type="text"
                    required
                    value={binAisle}
                    onChange={(e) => setBinAisle(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Bin Code</label>
                  <input
                    type="text"
                    required
                    value={binCode}
                    onChange={(e) => setBinCode(e.target.value.toUpperCase())}
                    placeholder="A-05-R12"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Max Capacity (Units)</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={binMax}
                  onChange={(e) => setBinMax(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBinModal(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                >
                  {t.addBin}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {transferModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ArrowRightLeft className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h3 className="font-display font-bold text-base">
                  {isAr ? 'تحويل مخزون بين المستودعات' : 'Inter-Warehouse Stock Transfer'}
                </h3>
              </div>
              <button type="button" onClick={() => setTransferModal(false)} className="text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleTransferSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">
                  {isAr ? 'الصنف المصدر والمستودع الحالي' : 'Source SKU & Warehouse'}
                </label>
                <select
                  value={trfSourceId}
                  onChange={(e) => {
                    setTrfSourceId(e.target.value);
                    const nextItem = inventory.find((i) => i.id === e.target.value);
                    if (nextItem) {
                      const altWh = warehouses.find((w) => w.id !== nextItem.warehouseId) || warehouses[0];
                      if (altWh) setTrfToWhId(altWh.id);
                    }
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                >
                  {inventory.map((item) => {
                    const avail = Math.max(0, item.onHand - item.reserved);
                    return (
                      <option key={item.id} value={item.id}>
                        {item.sku} · {item.warehouseCode} ({avail} avail)
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {isAr ? 'المستودع المستهدف' : 'Destination Warehouse'}
                  </label>
                  <select
                    value={trfToWhId}
                    onChange={(e) => {
                      setTrfToWhId(e.target.value);
                      const firstBin = bins.find((b) => b.warehouseId === e.target.value);
                      if (firstBin) setTrfToBin(firstBin.binCode);
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code} — {w.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {isAr ? 'الرف المستهدف (Bin)' : 'Destination Bin'}
                  </label>
                  <input
                    type="text"
                    required
                    list="transfer-dest-bins"
                    value={trfToBin}
                    onChange={(e) => setTrfToBin(e.target.value.toUpperCase())}
                    placeholder="C-03-S02"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                  />
                  <datalist id="transfer-dest-bins">
                    {destBins.map((b) => (
                      <option key={b.id} value={b.binCode} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">
                  {isAr ? `الكمية المحولة (المتاح: ${selectedSourceAvailable})` : `Quantity (Available: ${selectedSourceAvailable})`}
                </label>
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, selectedSourceAvailable)}
                  required
                  value={trfQty}
                  onChange={(e) => setTrfQty(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">{isAr ? 'ملاحظات النقل' : 'Transfer Notes'}</label>
                <input
                  type="text"
                  value={trfNotes}
                  onChange={(e) => setTrfNotes(e.target.value)}
                  placeholder={isAr ? 'إعادة توزيع المخزون الإقليمي' : 'Regional stock rebalancing'}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTransferModal(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busy || selectedSourceAvailable < 1}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {isAr ? 'تنفيذ التحويل' : 'Execute Transfer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
