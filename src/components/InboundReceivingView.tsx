import { useState, type FormEvent } from 'react';
import { Camera, Download, PackageCheck, Plus, X } from 'lucide-react';
import { getCopy } from '../i18n';
import { createInboundPO, receiveInboundUnits } from '../services/wmsService';
import type { InboundPO, InventoryItem, Language, Warehouse, WarehouseBin } from '../types/wms';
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
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanFilter, setScanFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [supplierName, setSupplierName] = useState('');
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id || '');
  const [expectedDate, setExpectedDate] = useState('2026-12-05');
  const [targetSku, setTargetSku] = useState('');
  const [targetBin, setTargetBin] = useState('');
  const [itemsSummary, setItemsSummary] = useState('');
  const [totalUnits, setTotalUnits] = useState(200);

  const q = (scanFilter || searchQuery).trim().toLowerCase();
  const filtered = inboundPos.filter(
    (po) =>
      !q ||
      po.poNumber.toLowerCase().includes(q) ||
      po.supplierName.toLowerCase().includes(q) ||
      po.warehouseCode.toLowerCase().includes(q) ||
      (po.targetSku || '').toLowerCase().includes(q) ||
      (po.targetBin || '').toLowerCase().includes(q) ||
      po.itemsSummary.toLowerCase().includes(q)
  );

  function openReceiveModal(po: InboundPO) {
    setErrorMsg('');
    setReceiveTarget(po);
    setReceiveQty(po.totalUnits);
    const defaultSku = po.targetSku || '';
    const matchedSku = inventory.find((item) => item.sku === defaultSku);
    setReceiveSku(defaultSku);
    setReceiveBin(po.targetBin || matchedSku?.primaryBin || '');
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
          (matchedItem && (po.targetSku === matchedItem.sku || po.itemsSummary.includes(matchedItem.sku))))
    );
    if (openMatchingPo && canOperate) {
      openReceiveModal(openMatchingPo);
      return;
    }
    setScanFilter(matchedItem ? matchedItem.sku : clean);
  }

  async function handleCreatePo(e: FormEvent) {
    e.preventDefault();
    const wh = warehouses.find((w) => w.id === (warehouseId || warehouses[0]?.id));
    if (!wh) {
      setErrorMsg(isAr ? 'أضف مستودعاً أولاً.' : 'Create a warehouse first.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    try {
      await createInboundPO({
        tenantId,
        supplierName,
        warehouseId: wh.id,
        warehouseCode: wh.code,
        expectedDate,
        itemsSummary: itemsSummary || (targetSku ? `${totalUnits}x ${targetSku}` : 'Inbound Shipment'),
        targetSku: targetSku || undefined,
        targetBin: targetBin || undefined,
        totalUnits,
        actorUid,
        actorName,
      });
      setCreateModal(false);
      setSupplierName('');
      setTargetSku('');
      setTargetBin('');
      setItemsSummary('');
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
      const matchedWarehouse = warehouses.find((w) => w.id === receiveTarget.warehouseId);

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
      ['ASN/PO', 'Supplier', 'Warehouse', 'Target SKU', 'Target Bin', 'Expected Date', 'Received', 'Total', 'Status', 'Manifest'],
      filtered.map((po) => [
        po.poNumber,
        po.supplierName,
        po.warehouseCode,
        po.targetSku || '',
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
                <th className="py-3 px-4 text-start">{isAr ? 'المورد والبيان' : 'Supplier / Manifest'}</th>
                <th className="py-3 px-4 text-start">{isAr ? 'المستودع والتسكين' : 'Target Hub / Put-Away'}</th>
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
                filtered.map((po) => (
                  <tr key={po.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3.5 px-4 font-mono font-semibold text-slate-900 dark:text-white">{po.poNumber}</td>
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{po.supplierName}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">{po.itemsSummary}</div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-mono text-slate-800 dark:text-slate-200">{po.warehouseCode}</div>
                      {(po.targetSku || po.targetBin) && (
                        <div className="text-[11px] font-mono text-blue-600 dark:text-blue-400">
                          {po.targetSku || '—'} {po.targetBin ? `→ ${po.targetBin}` : ''}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {po.expectedDate}
                    </td>
                    <td className="py-3.5 px-4 text-end font-mono tabular-nums">
                      <span className="font-semibold text-slate-900 dark:text-white">{po.receivedUnits}</span> /{' '}
                      {po.totalUnits}
                    </td>
                    <td className="py-3.5 px-4">
                      <StatusIndicator label={po.status} />
                    </td>
                    <td className="py-3.5 px-4 text-end">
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
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {createModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base">{t.createPo}</h3>
              <button type="button" onClick={() => setCreateModal(false)} className="text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreatePo} className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">{isAr ? 'اسم المورد' : 'Supplier Name'}</label>
                <input
                  type="text"
                  required
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  placeholder="Foxconn Components Co."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">{isAr ? 'المستودع' : 'Warehouse'}</label>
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

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {isAr ? 'الصنف المستهدف (اختياري)' : 'Target SKU (Optional)'}
                  </label>
                  <select
                    value={targetSku}
                    onChange={(e) => {
                      const nextSku = e.target.value;
                      setTargetSku(nextSku);
                      const matched = inventory.find((i) => i.sku === nextSku);
                      if (matched && !targetBin) setTargetBin(matched.primaryBin);
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                  >
                    <option value="">{isAr ? '— بدون ربط —' : '— Unlinked —'}</option>
                    {inventory.map((item) => (
                      <option key={item.id} value={item.sku}>
                        {item.sku} · {item.title}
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
                    list="inbound-bin-options"
                    value={targetBin}
                    onChange={(e) => setTargetBin(e.target.value.toUpperCase())}
                    placeholder="A-01-R04"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                  />
                  <datalist id="inbound-bin-options">
                    {warehouseBins.map((b) => (
                      <option key={b.id} value={b.binCode} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">{isAr ? 'وصف الشحنة' : 'Manifest Summary'}</label>
                <input
                  type="text"
                  required
                  value={itemsSummary}
                  onChange={(e) => setItemsSummary(e.target.value)}
                  placeholder="200x GAD-AUD-101"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">{isAr ? 'إجمالي الوحدات المتوقعة' : 'Total Expected Units'}</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={totalUnits}
                  onChange={(e) => setTotalUnits(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                />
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

      {receiveTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base">
                {isAr ? 'استلام الرصيف والتسكين' : 'Dock Scan & Put-Away'} · {receiveTarget.poNumber}
              </h3>
              <button type="button" onClick={() => setReceiveTarget(null)} className="text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleReceiveSubmit} className="space-y-3">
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

