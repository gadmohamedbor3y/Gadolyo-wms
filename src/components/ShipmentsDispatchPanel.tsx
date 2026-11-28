import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  Calendar,
  CheckCircle2,
  Download,
  FileCheck2,
  Lock,
  PackageCheck,
  Plus,
  Printer,
  RotateCcw,
  ScanBarcode,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Truck,
  Unlock,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  FulfillmentOrder,
  HoldCategory,
  InventoryItem,
  ShipmentHoldEntry,
  ShipmentManifest,
  TenantRole,
} from '../types/wms';
import {
  addTrackingToHoldList,
  completeManifestHandover,
  createShipmentManifest,
  deleteHoldEntry,
  recordBlockedHoldScan,
  recordManifestScan,
  releaseHoldEntry,
  removeManifestScannedItem,
  reopenShipmentManifest,
} from '../services/wmsService';
import { SignaturePad } from './SignaturePad';

interface ShipmentsDispatchPanelProps {
  tenantId: string;
  tenantName: string;
  userUid: string;
  userName: string;
  role: TenantRole;
  orders: FulfillmentOrder[];
  inventory: InventoryItem[];
  manifests: ShipmentManifest[];
  holdItems: ShipmentHoldEntry[];
  searchQuery?: string;
}

const CARRIER_PRESETS = ['Aramex', 'Bosta', 'DHL Express', 'FedEx', 'UPS', 'SMSA', 'Mylerz'];
const HOLD_CATEGORIES: HoldCategory[] = ['Fraud', 'Address', 'Cancelled', 'Payment', 'Damage', 'CS Request'];

function playScanTone(kind: 'ok' | 'blocked') {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    if (kind === 'ok') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      osc.start();
      osc.stop(ctx.currentTime + 0.11);
    } else {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, ctx.currentTime);
      osc.frequency.setValueAtTime(160, ctx.currentTime + 0.14);
      gain.gain.setValueAtTime(0.14, ctx.currentTime);
      osc.start();
      osc.stop(ctx.currentTime + 0.32);
    }
  } catch {
    // Audio unavailable
  }
}

export const ShipmentsDispatchPanel: React.FC<ShipmentsDispatchPanelProps> = ({
  tenantId,
  tenantName,
  userUid,
  userName,
  role,
  orders,
  inventory,
  manifests,
  holdItems,
  searchQuery = '',
}) => {
  const canOperate = role === 'owner' || role === 'manager' || role === 'operator';
  const canManage = role === 'owner' || role === 'manager';

  const todayIso = new Date().toISOString().slice(0, 10);
  const [selectedDate, setSelectedDate] = useState<string>(todayIso);
  const [carrierCompany, setCarrierCompany] = useState<string>('Aramex');
  const [customCarrier, setCustomCarrier] = useState<string>('');
  const [selectedManifestId, setSelectedManifestId] = useState<string>('');
  const [trackingInput, setTrackingInput] = useState<string>('');
  const [courierRepName, setCourierRepName] = useState<string>('');
  const [courierRepPhone, setCourierRepPhone] = useState<string>('');
  const [signatureDataUrl, setSignatureDataUrl] = useState<string>('');

  const [scanAlert, setScanAlert] = useState<{
    type: 'success' | 'blocked' | 'info';
    title: string;
    detail: string;
  } | null>(null);
  const [busyAction, setBusyAction] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'dispatch' | 'holdlist'>('dispatch');
  const [showPrintManifest, setShowPrintManifest] = useState<boolean>(false);

  // Hold List form
  const [holdTrackingInput, setHoldTrackingInput] = useState('');
  const [holdOrderNumInput, setHoldOrderNumInput] = useState('');
  const [holdCategory, setHoldCategory] = useState<HoldCategory>('CS Request');
  const [holdReason, setHoldReason] = useState('');
  const [holdStatusFilter, setHoldStatusFilter] = useState<'All' | 'Active' | 'Released'>('Active');

  const scanInputRef = useRef<HTMLInputElement | null>(null);

  const effectiveCarrier = customCarrier.trim() || carrierCompany;

  const sortedManifests = useMemo(() => {
    return [...manifests].sort((a, b) => {
      const dateCmp = b.scanDate.localeCompare(a.scanDate);
      if (dateCmp !== 0) return dateCmp;
      return (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0);
    });
  }, [manifests]);

  const manifestsForSelectedDate = useMemo(
    () => sortedManifests.filter((m) => m.scanDate === selectedDate),
    [sortedManifests, selectedDate]
  );

  const activeManifest = useMemo(() => {
    if (selectedManifestId) {
      const found = sortedManifests.find((m) => m.id === selectedManifestId);
      if (found) return found;
    }
    return manifestsForSelectedDate[0] || null;
  }, [selectedManifestId, sortedManifests, manifestsForSelectedDate]);

  useEffect(() => {
    if (activeManifest) {
      setCourierRepName(activeManifest.courierRepName || '');
      setCourierRepPhone(activeManifest.courierRepPhone || '');
      setSignatureDataUrl(activeManifest.signatureDataUrl || '');
      if (CARRIER_PRESETS.includes(activeManifest.carrierCompany)) {
        setCarrierCompany(activeManifest.carrierCompany);
        setCustomCarrier('');
      } else if (activeManifest.carrierCompany) {
        setCustomCarrier(activeManifest.carrierCompany);
      }
    } else {
      setCourierRepName('');
      setCourierRepPhone('');
      setSignatureDataUrl('');
    }
  }, [activeManifest?.id]);

  const activeHoldMap = useMemo(() => {
    const map = new Map<string, ShipmentHoldEntry>();
    for (const entry of holdItems) {
      if (entry.status !== 'Active') continue;
      if (entry.trackingNumber) map.set(entry.trackingNumber.trim().toUpperCase(), entry);
      if (entry.orderNumber) map.set(entry.orderNumber.trim().toUpperCase(), entry);
    }
    return map;
  }, [holdItems]);

  const readyToDispatchOrders = useMemo(() => {
    const scannedSet = new Set(
      manifests.flatMap((m) => m.scannedItems.map((s) => s.orderId)).filter(Boolean)
    );
    return orders.filter((o) => o.stage === 'Packed' && !scannedSet.has(o.id));
  }, [orders, manifests]);

  const filteredHoldItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return holdItems
      .filter((h) => (holdStatusFilter === 'All' ? true : h.status === holdStatusFilter))
      .filter((h) => {
        if (!q) return true;
        return (
          h.trackingNumber.toLowerCase().includes(q) ||
          h.orderNumber.toLowerCase().includes(q) ||
          h.reason.toLowerCase().includes(q) ||
          h.category.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
  }, [holdItems, holdStatusFilter, searchQuery]);

  const handleOpenManifest = async () => {
    if (!canOperate) return;
    setBusyAction(true);
    try {
      const id = await createShipmentManifest({
        tenantId,
        scanDate: selectedDate,
        carrierCompany: effectiveCarrier,
        courierRepName,
        courierRepPhone,
        actorUid: userUid,
        actorName: userName,
      });
      setSelectedManifestId(id);
      setScanAlert({
        type: 'info',
        title: `Opened Scan Sheet (${selectedDate})`,
        detail: `Ready to scan ${effectiveCarrier} tracking barcodes.`,
      });
      setTimeout(() => scanInputRef.current?.focus(), 60);
    } catch (err) {
      setScanAlert({
        type: 'blocked',
        title: 'Could not open scan manifest',
        detail: err instanceof Error ? err.message : 'Unexpected Firestore error.',
      });
    } finally {
      setBusyAction(false);
    }
  };

  const processScanCode = async (rawCode: string) => {
    const cleanCode = rawCode.trim().toUpperCase();
    if (!cleanCode || !canOperate) return;

    let targetManifest = activeManifest;
    if (!targetManifest || targetManifest.status === 'Handed Over') {
      setScanAlert({
        type: 'info',
        title: 'Creating new active scan sheet...',
        detail: `Opening a ${selectedDate} sheet for ${effectiveCarrier}.`,
      });
      const newId = await createShipmentManifest({
        tenantId,
        scanDate: selectedDate,
        carrierCompany: effectiveCarrier,
        courierRepName,
        courierRepPhone,
        actorUid: userUid,
        actorName: userName,
      });
      setSelectedManifestId(newId);
      setTrackingInput('');
      setScanAlert({
        type: 'info',
        title: 'New Scan Sheet Opened — Scan Again',
        detail: `Active manifest created for ${selectedDate}. Re-scan ${cleanCode} to attach it.`,
      });
      return;
    }

    // 1. STRICT HOLD LIST CHECK (Tracking OR Order Number)
    const matchedOrder = orders.find(
      (o) =>
        (o.trackingNumber && o.trackingNumber.trim().toUpperCase() === cleanCode) ||
        o.orderNumber.trim().toUpperCase() === cleanCode
    );

    const holdMatch =
      activeHoldMap.get(cleanCode) ||
      (matchedOrder?.trackingNumber ? activeHoldMap.get(matchedOrder.trackingNumber.trim().toUpperCase()) : undefined) ||
      (matchedOrder?.orderNumber ? activeHoldMap.get(matchedOrder.orderNumber.trim().toUpperCase()) : undefined);

    if (holdMatch) {
      playScanTone('blocked');
      setTrackingInput('');
      setScanAlert({
        type: 'blocked',
        title: `DISPATCH BLOCKED — ${cleanCode} IS ON HOLD LIST`,
        detail: `[${holdMatch.category}] ${holdMatch.reason} (Added by ${holdMatch.createdByName})`,
      });
      await recordBlockedHoldScan({
        tenantId,
        manifest: targetManifest,
        trackingNumber: cleanCode,
        holdEntry: holdMatch,
        actorUid: userUid,
        actorName: userName,
      });
      return;
    }

    // 2. DUPLICATE CHECK IN CURRENT OR ALREADY HANDED-OVER MANIFEST
    const resolvedTracking = (matchedOrder?.trackingNumber?.trim() || cleanCode).toUpperCase();
    if (
      targetManifest.scannedItems.some(
        (s) => s.trackingNumber.toUpperCase() === resolvedTracking || s.trackingNumber.toUpperCase() === cleanCode
      )
    ) {
      playScanTone('blocked');
      setTrackingInput('');
      setScanAlert({
        type: 'info',
        title: `Duplicate Scan Ignored: ${resolvedTracking}`,
        detail: `Package is already scanned in manifest ${targetManifest.manifestNumber}.`,
      });
      return;
    }

    // 3. RECORD VALID SCAN
    setBusyAction(true);
    try {
      await recordManifestScan({
        tenantId,
        manifest: targetManifest,
        scannedItem: {
          trackingNumber: resolvedTracking,
          orderId: matchedOrder?.id || '',
          orderNumber: matchedOrder?.orderNumber || cleanCode,
          customerName: matchedOrder?.customerName || 'External Label / Waybill',
          city: matchedOrder?.shippingCity || '-',
          units: matchedOrder?.totalUnits || 1,
          weightLbs: matchedOrder ? Math.max(1, matchedOrder.totalUnits * 1.4) : 1,
          scannedAtIso: new Date().toISOString(),
        },
        actorUid: userUid,
        actorName: userName,
      });
      playScanTone('ok');
      setTrackingInput('');
      setScanAlert({
        type: 'success',
        title: `Scanned ${resolvedTracking}`,
        detail: matchedOrder
          ? `Matched ${matchedOrder.orderNumber} · ${matchedOrder.customerName} (${matchedOrder.shippingCity})`
          : `Added tracking label to ${targetManifest.manifestNumber} (${targetManifest.scanDate}).`,
      });
    } finally {
      setBusyAction(false);
      scanInputRef.current?.focus();
    }
  };

  const handleScanSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackingInput.trim()) return;
    await processScanCode(trackingInput);
  };

  const handleCompleteHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeManifest || !canOperate) return;
    if (activeManifest.scannedItems.length === 0) {
      setScanAlert({
        type: 'blocked',
        title: 'Cannot hand over empty manifest',
        detail: 'Scan at least one valid tracking number before courier sign-off.',
      });
      return;
    }
    if (!courierRepName.trim()) {
      setScanAlert({
        type: 'blocked',
        title: 'Courier Representative Name Required',
        detail: 'Enter the pickup driver / courier representative full name.',
      });
      return;
    }
    if (!signatureDataUrl) {
      setScanAlert({
        type: 'blocked',
        title: 'Courier Signature Required',
        detail: 'Have the courier representative sign in the signature pad before finalizing handover.',
      });
      return;
    }

    setBusyAction(true);
    try {
      const { shippedOrdersCount } = await completeManifestHandover({
        tenantId,
        manifest: activeManifest,
        carrierCompany: effectiveCarrier,
        courierRepName,
        courierRepPhone,
        signatureDataUrl,
        orders,
        inventory,
        actorUid: userUid,
        actorName: userName,
      });
      setScanAlert({
        type: 'success',
        title: `Manifest ${activeManifest.manifestNumber} Handed Over to ${effectiveCarrier}`,
        detail: `Courier signature archived · ${activeManifest.scannedItems.length} packages dispatched · ${shippedOrdersCount} orders marked Shipped.`,
      });
    } catch (err) {
      setScanAlert({
        type: 'blocked',
        title: 'Handover failed',
        detail: err instanceof Error ? err.message : 'Unable to save handover.',
      });
    } finally {
      setBusyAction(false);
    }
  };

  const handleAddHold = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!holdTrackingInput.trim() || !holdReason.trim() || !canOperate) return;
    setBusyAction(true);
    try {
      const matchedOrder = orders.find(
        (o) =>
          o.orderNumber.toUpperCase() === holdOrderNumInput.trim().toUpperCase() ||
          (o.trackingNumber && o.trackingNumber.toUpperCase() === holdTrackingInput.trim().toUpperCase())
      );
      await addTrackingToHoldList({
        tenantId,
        trackingNumber: holdTrackingInput,
        orderId: matchedOrder?.id || '',
        orderNumber: holdOrderNumInput || matchedOrder?.orderNumber || '',
        category: holdCategory,
        reason: holdReason,
        actorUid: userUid,
        actorName: userName,
      });
      setHoldTrackingInput('');
      setHoldOrderNumInput('');
      setHoldReason('');
      setScanAlert({
        type: 'info',
        title: 'Tracking Placed on Hold List',
        detail: 'Any dispatch scan matching this tracking or order number will now be strictly blocked.',
      });
    } finally {
      setBusyAction(false);
    }
  };

  const exportManifestCsv = (manifest: ShipmentManifest) => {
    const header = ['ManifestNumber', 'ScanDate', 'CarrierCompany', 'CourierRep', 'TrackingNumber', 'OrderNumber', 'Customer', 'City', 'Units', 'ScannedAt'];
    const lines = [header.join(',')];
    for (const item of manifest.scannedItems) {
      lines.push(
        [
          manifest.manifestNumber,
          manifest.scanDate,
          `"${manifest.carrierCompany.replace(/"/g, '""')}"`,
          `"${manifest.courierRepName.replace(/"/g, '""')}"`,
          item.trackingNumber,
          item.orderNumber,
          `"${item.customerName.replace(/"/g, '""')}"`,
          `"${item.city.replace(/"/g, '""')}"`,
          item.units,
          item.scannedAtIso,
        ].join(',')
      );
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${manifest.manifestNumber}_${manifest.scanDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeHoldCount = holdItems.filter((h) => h.status === 'Active').length;
  const totalTodayPackages = manifestsForSelectedDate.reduce((sum, m) => sum + m.totalPackages, 0);

  return (
    <div className="space-y-5">
      {/* Top Toolbar: Mode Switch + Selected Scan Date + Quick Stats */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
        <div className="flex items-center gap-2 bg-slate-100 dark:bg-slate-950 p-1 rounded-lg border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setActiveTab('dispatch')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors ${
              activeTab === 'dispatch'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <ScanBarcode className="w-3.5 h-3.5" />
            Dispatch Scanner & Handover
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('holdlist')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors ${
              activeTab === 'holdlist'
                ? 'bg-rose-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            Hold List ({activeHoldCount})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-indigo-500" />
            <span className="text-slate-500 dark:text-slate-400">Scan Date:</span>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                setSelectedDate(e.target.value);
                setSelectedManifestId('');
              }}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-mono text-xs"
            />
          </div>
          <div className="h-5 w-px bg-slate-200 dark:bg-slate-800 hidden sm:block" />
          <div className="text-slate-600 dark:text-slate-300 tabular-nums">
            <span className="text-slate-400">Day Scanned:</span>{' '}
            <strong className="font-semibold text-slate-900 dark:text-white">{totalTodayPackages} pkgs</strong>
            <span className="mx-2 text-slate-300 dark:text-slate-700">·</span>
            <span className="text-slate-400">Manifests:</span>{' '}
            <strong className="font-semibold text-slate-900 dark:text-white">{manifestsForSelectedDate.length}</strong>
            <span className="mx-2 text-slate-300 dark:text-slate-700">·</span>
            <span className="text-slate-400">Ready Packed:</span>{' '}
            <strong className="font-semibold text-emerald-600 dark:text-emerald-400">{readyToDispatchOrders.length}</strong>
          </div>
        </div>
      </div>

      {/* Prominent Scan Feedback Banner */}
      {scanAlert && (
        <div
          className={`rounded-xl border p-4 flex items-start justify-between gap-3 ${
            scanAlert.type === 'blocked'
              ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-400 dark:border-rose-700 text-rose-900 dark:text-rose-100'
              : scanAlert.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-100'
              : 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-300 dark:border-indigo-700 text-indigo-900 dark:text-indigo-100'
          }`}
        >
          <div className="flex items-start gap-3">
            {scanAlert.type === 'blocked' ? (
              <AlertOctagon className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            ) : scanAlert.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <ShieldCheck className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
            )}
            <div>
              <p className="text-sm font-bold">{scanAlert.title}</p>
              <p className="text-xs opacity-90 mt-0.5">{scanAlert.detail}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setScanAlert(null)}
            className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {activeTab === 'dispatch' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Left Column: Saved Daily Manifests + Scanner + Scanned Packages */}
          <div className="xl:col-span-7 space-y-5">
            {/* Saved Daily Scan Sheets Picker */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <FileCheck2 className="w-4 h-4 text-indigo-500" />
                    Saved Scan Manifests ({selectedDate})
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Select an existing scan sheet for {selectedDate} or open a new courier handover sheet.
                  </p>
                </div>
                {canOperate && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={handleOpenManifest}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    New Scan Sheet ({effectiveCarrier})
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                {manifestsForSelectedDate.length === 0 ? (
                  <div className="w-full rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-4 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between">
                    <span>No scan sheet opened yet for {selectedDate}. Click "New Scan Sheet" or scan any tracking number to start.</span>
                  </div>
                ) : (
                  manifestsForSelectedDate.map((m) => {
                    const isSelected = activeManifest?.id === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setSelectedManifestId(m.id)}
                        className={`text-left px-3 py-2 rounded-lg border text-xs transition-all ${
                          isSelected
                            ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-950 dark:text-indigo-100'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-2 font-mono font-semibold">
                          <span>{m.manifestNumber}</span>
                          <span
                            className={`inline-block w-2 h-2 rounded-full ${
                              m.status === 'Handed Over' ? 'bg-emerald-500' : 'bg-amber-500'
                            }`}
                          />
                        </div>
                        <div className="text-[11px] opacity-80 mt-0.5">
                          {m.carrierCompany} · {m.totalPackages} pkgs · {m.status}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {/* Recent Historical Dates Quick Jump */}
              {sortedManifests.length > 0 && (
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2 overflow-x-auto text-[11px]">
                  <span className="text-slate-400 shrink-0">Saved Days:</span>
                  {Array.from(new Set(sortedManifests.map((m) => m.scanDate)))
                    .slice(0, 8)
                    .map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => {
                          setSelectedDate(d);
                          setSelectedManifestId('');
                        }}
                        className={`px-2 py-0.5 rounded font-mono shrink-0 border ${
                          selectedDate === d
                            ? 'border-indigo-500 text-indigo-600 dark:text-indigo-400 bg-indigo-50/70 dark:bg-indigo-950/40'
                            : 'border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                      >
                        {d}
                      </button>
                    ))}
                </div>
              )}
            </div>

            {/* Tracking Number Scanner Input */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <form onSubmit={handleScanSubmit} className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                    <ScanBarcode className="w-4 h-4 text-indigo-500" />
                    Scan Tracking Number or Order # (Hold List Enforced)
                  </label>
                  {activeManifest && (
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      Active: <strong className="text-slate-900 dark:text-white">{activeManifest.manifestNumber}</strong>
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  <input
                    ref={scanInputRef}
                    type="text"
                    disabled={!canOperate || busyAction || activeManifest?.status === 'Handed Over'}
                    value={trackingInput}
                    onChange={(e) => setTrackingInput(e.target.value)}
                    placeholder="Scan barcode / enter Tracking # (e.g. GDY-48291042) or Order # (ORD-1001)..."
                    className="flex-1 px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white font-mono text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="submit"
                    disabled={!canOperate || busyAction || !trackingInput.trim() || activeManifest?.status === 'Handed Over'}
                    className="px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-40"
                  >
                    Scan & Verify
                  </button>
                </div>
              </form>

              {/* Quick Scan Chips for Packed Orders */}
              {readyToDispatchOrders.length > 0 && activeManifest?.status !== 'Handed Over' && (
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">
                    Quick Scan Ready Packed Orders ({readyToDispatchOrders.length}):
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {readyToDispatchOrders.slice(0, 8).map((o) => {
                      const code = o.trackingNumber || o.orderNumber;
                      const isHeld = Boolean(
                        activeHoldMap.get(code.toUpperCase()) || activeHoldMap.get(o.orderNumber.toUpperCase())
                      );
                      return (
                        <button
                          key={o.id}
                          type="button"
                          disabled={!canOperate || busyAction}
                          onClick={() => processScanCode(code)}
                          className={`px-2.5 py-1 rounded-md border text-[11px] font-mono transition-colors ${
                            isHeld
                              ? 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
                              : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:border-indigo-400'
                          }`}
                        >
                          {o.orderNumber}
                          {o.trackingNumber ? ` · ${o.trackingNumber}` : ''}
                          {isHeld ? ' [HOLD]' : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Scanned Packages & Blocked Attempts Table */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <PackageCheck className="w-4 h-4 text-emerald-500" />
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Manifest Packages ({activeManifest?.scannedItems.length ?? 0})
                  </h4>
                  {activeManifest && activeManifest.blockedAttempts.length > 0 && (
                    <span className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                      · {activeManifest.blockedAttempts.length} blocked
                    </span>
                  )}
                </div>
                {activeManifest && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => exportManifestCsv(activeManifest)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Download className="w-3.5 h-3.5" />
                      CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowPrintManifest(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Handover Sheet
                    </button>
                  </div>
                )}
              </div>

              {!activeManifest || activeManifest.scannedItems.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No packages scanned into this sheet yet. Scan a tracking number above to build the courier manifest.
                </div>
              ) : (
                <div className="overflow-x-auto max-h-80 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-950/70 text-slate-500 dark:text-slate-400 uppercase text-[10px] tracking-wider sticky top-0">
                      <tr>
                        <th className="px-4 py-2.5">Tracking #</th>
                        <th className="px-4 py-2.5">Order</th>
                        <th className="px-4 py-2.5">Customer / City</th>
                        <th className="px-4 py-2.5 text-right">Units</th>
                        <th className="px-4 py-2.5">Scanned</th>
                        <th className="px-4 py-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {activeManifest.scannedItems.map((item) => (
                        <tr key={item.trackingNumber} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="px-4 py-2.5 font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                            {item.trackingNumber}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-slate-700 dark:text-slate-300">{item.orderNumber}</td>
                          <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                            {item.customerName} <span className="text-slate-400">· {item.city}</span>
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums font-medium">{item.units}</td>
                          <td className="px-4 py-2.5 font-mono text-slate-400">
                            {new Date(item.scannedAtIso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {canOperate && activeManifest.status !== 'Handed Over' && (
                              <button
                                type="button"
                                onClick={() =>
                                  removeManifestScannedItem({
                                    tenantId,
                                    manifest: activeManifest,
                                    trackingNumber: item.trackingNumber,
                                  })
                                }
                                className="text-rose-500 hover:text-rose-400 p-1"
                                title="Remove from manifest"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Blocked Scan Attempts Log */}
              {activeManifest && activeManifest.blockedAttempts.length > 0 && (
                <div className="border-t border-rose-200 dark:border-rose-900/60 bg-rose-50/60 dark:bg-rose-950/20 p-3 space-y-1.5">
                  <p className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                    <AlertOctagon className="w-3.5 h-3.5" />
                    Blocked Hold-List Scan Attempts ({activeManifest.blockedAttempts.length})
                  </p>
                  {activeManifest.blockedAttempts.slice(0, 5).map((b, idx) => (
                    <div
                      key={`${b.trackingNumber}-${idx}`}
                      className="text-[11px] text-rose-800 dark:text-rose-200 flex items-center justify-between gap-2 font-mono"
                    >
                      <span>
                        {b.trackingNumber} — [{b.holdCategory}] {b.holdReason}
                      </span>
                      <span className="text-rose-500 shrink-0">
                        {new Date(b.attemptedAtIso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Shipping Company, Rep Details & Courier Digital Signature */}
          <div className="xl:col-span-5">
            <form
              onSubmit={handleCompleteHandover}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 sticky top-4"
            >
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <Truck className="w-4 h-4 text-indigo-500" />
                    Courier Company & Rep Sign-Off
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Record the shipping company, driver name, and courier signature for dispatch proof.
                  </p>
                </div>
                {activeManifest?.status === 'Handed Over' && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="w-4 h-4" />
                    Signed Off
                  </span>
                )}
              </div>

              {/* Shipping Company Presets + Custom Field */}
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Shipping Company Name
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {CARRIER_PRESETS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      disabled={activeManifest?.status === 'Handed Over'}
                      onClick={() => {
                        setCarrierCompany(c);
                        setCustomCarrier('');
                      }}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
                        !customCarrier && carrierCompany === c
                          ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:border-slate-300'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  disabled={activeManifest?.status === 'Handed Over'}
                  value={customCarrier}
                  onChange={(e) => setCustomCarrier(e.target.value)}
                  placeholder="Or type custom courier company name..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Courier Representative Name
                  </label>
                  <div className="relative">
                    <UserCheck className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      required
                      disabled={activeManifest?.status === 'Handed Over'}
                      value={courierRepName}
                      onChange={(e) => setCourierRepName(e.target.value)}
                      placeholder="e.g. Mahmoud Adel"
                      className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Courier Rep Phone / ID
                  </label>
                  <input
                    type="text"
                    disabled={activeManifest?.status === 'Handed Over'}
                    value={courierRepPhone}
                    onChange={(e) => setCourierRepPhone(e.target.value)}
                    placeholder="+20 100 000 0000"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <SignaturePad
                value={signatureDataUrl}
                onChange={setSignatureDataUrl}
                disabled={!canOperate || activeManifest?.status === 'Handed Over'}
              />

              {activeManifest?.status === 'Handed Over' ? (
                <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-3 text-xs text-emerald-800 dark:text-emerald-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">Handover Archived</span>
                    <span className="font-mono text-[11px]">
                      {activeManifest.handedOverAtIso
                        ? new Date(activeManifest.handedOverAtIso).toLocaleString()
                        : activeManifest.scanDate}
                    </span>
                  </div>
                  <p>
                    Company: <strong>{activeManifest.carrierCompany}</strong> · Rep:{' '}
                    <strong>{activeManifest.courierRepName}</strong> · Packages:{' '}
                    <strong>{activeManifest.totalPackages}</strong>
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowPrintManifest(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Print Signed Manifest
                    </button>
                    {canOperate && (
                      <button
                        type="button"
                        onClick={() =>
                          reopenShipmentManifest({
                            tenantId,
                            manifest: activeManifest,
                            actorUid: userUid,
                            actorName: userName,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-400/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 font-medium"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reopen Sheet
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <button
                  type="submit"
                  disabled={!canOperate || busyAction || !activeManifest || activeManifest.scannedItems.length === 0}
                  className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-40"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Confirm Courier Handover & Mark {activeManifest?.scannedItems.length ?? 0} Packages Shipped
                </button>
              )}
            </form>
          </div>
        </div>
      ) : (
        /* Hold List Management Tab */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={handleAddHold}
            className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 h-fit"
          >
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Lock className="w-4 h-4 text-rose-500" />
                Add Tracking / Order to Hold List
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Held tracking numbers cannot leave the warehouse—any dispatch scan triggers a hard block.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Tracking Number *
              </label>
              <input
                type="text"
                required
                disabled={!canOperate}
                value={holdTrackingInput}
                onChange={(e) => setHoldTrackingInput(e.target.value)}
                placeholder="e.g. GDY-48291042"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Order # (Optional)
                </label>
                <input
                  type="text"
                  disabled={!canOperate}
                  value={holdOrderNumInput}
                  onChange={(e) => setHoldOrderNumInput(e.target.value)}
                  placeholder="ORD-1004"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Hold Category
                </label>
                <select
                  disabled={!canOperate}
                  value={holdCategory}
                  onChange={(e) => setHoldCategory(e.target.value as HoldCategory)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  {HOLD_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Hold Reason *
              </label>
              <textarea
                rows={3}
                required
                disabled={!canOperate}
                value={holdReason}
                onChange={(e) => setHoldReason(e.target.value)}
                placeholder="Customer cancelled before pickup / wrong address / payment verification..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
            </div>

            <button
              type="submit"
              disabled={!canOperate || busyAction}
              className="w-full py-2.5 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-40"
            >
              <ShieldAlert className="w-4 h-4" />
              Block Tracking on Hold List
            </button>
          </form>

          <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Dispatch Hold List Registry ({filteredHoldItems.length})
              </h3>
              <div className="flex items-center gap-1.5 text-xs">
                {(['Active', 'Released', 'All'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setHoldStatusFilter(st)}
                    className={`px-2.5 py-1 rounded-md font-medium ${
                      holdStatusFilter === st
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {filteredHoldItems.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
                No hold entries matching the current filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950/70 text-slate-500 dark:text-slate-400 uppercase text-[10px] tracking-wider">
                    <tr>
                      <th className="px-4 py-2.5">Tracking / Order</th>
                      <th className="px-4 py-2.5">Category</th>
                      <th className="px-4 py-2.5">Reason</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Added By</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredHoldItems.map((entry) => (
                      <tr key={entry.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3 font-mono">
                          <div className="font-semibold text-rose-600 dark:text-rose-400">{entry.trackingNumber}</div>
                          {entry.orderNumber && <div className="text-[11px] text-slate-400">{entry.orderNumber}</div>}
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-700 dark:text-slate-300">{entry.category}</td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300 max-w-xs">{entry.reason}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                              entry.status === 'Active'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            <span
                              className={`w-2 h-2 rounded-full ${
                                entry.status === 'Active' ? 'bg-rose-500' : 'bg-emerald-500'
                              }`}
                            />
                            {entry.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-500 dark:text-slate-400">{entry.createdByName}</td>
                        <td className="px-4 py-3 text-right space-x-2">
                          {canOperate && (
                            <button
                              type="button"
                              onClick={() =>
                                releaseHoldEntry({
                                  tenantId,
                                  holdEntry: entry,
                                  actorUid: userUid,
                                  actorName: userName,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              {entry.status === 'Active' ? (
                                <>
                                  <Unlock className="w-3 h-3 text-emerald-500" /> Release
                                </>
                              ) : (
                                <>
                                  <Lock className="w-3 h-3 text-rose-500" /> Re-Hold
                                </>
                              )}
                            </button>
                          )}
                          {canManage && (
                            <button
                              type="button"
                              onClick={() =>
                                deleteHoldEntry({
                                  tenantId,
                                  holdEntry: entry,
                                  actorUid: userUid,
                                  actorName: userName,
                                })
                              }
                              className="inline-flex items-center p-1 text-slate-400 hover:text-rose-500"
                              title="Delete entry"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Printable Courier Handover Manifest Modal */}
      {showPrintManifest && activeManifest && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4 overflow-y-auto print:bg-white print:p-0">
          <div className="bg-white text-slate-900 rounded-xl max-w-3xl w-full p-6 space-y-5 shadow-2xl print:shadow-none print:max-w-none">
            <div className="flex items-start justify-between border-b border-slate-200 pb-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-indigo-600">{tenantName} · 3PL Dispatch Proof</p>
                <h2 className="text-xl font-bold mt-1">Courier Handover Manifest · {activeManifest.manifestNumber}</h2>
                <p className="text-xs text-slate-500 mt-0.5 font-mono">
                  Scan Date: {activeManifest.scanDate} · Status: {activeManifest.status}
                </p>
              </div>
              <div className="flex items-center gap-2 print:hidden">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print Manifest
                </button>
                <button
                  type="button"
                  onClick={() => setShowPrintManifest(false)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-4 text-xs bg-slate-50 p-4 rounded-lg border border-slate-200">
              <div>
                <p className="text-slate-500">Shipping Company</p>
                <p className="font-bold text-sm mt-0.5">{activeManifest.carrierCompany}</p>
              </div>
              <div>
                <p className="text-slate-500">Courier Representative</p>
                <p className="font-bold text-sm mt-0.5">{activeManifest.courierRepName || 'Pending Sign-Off'}</p>
                {activeManifest.courierRepPhone && <p className="font-mono text-[11px] text-slate-500">{activeManifest.courierRepPhone}</p>}
              </div>
              <div>
                <p className="text-slate-500">Total Packages Dispatched</p>
                <p className="font-bold text-sm mt-0.5 tabular-nums">{activeManifest.totalPackages} Packages</p>
              </div>
            </div>

            <table className="w-full text-left text-xs border border-slate-200">
              <thead className="bg-slate-100 text-slate-700 uppercase text-[10px]">
                <tr>
                  <th className="px-3 py-2 border-b">#</th>
                  <th className="px-3 py-2 border-b">Tracking Number</th>
                  <th className="px-3 py-2 border-b">Order #</th>
                  <th className="px-3 py-2 border-b">Recipient / City</th>
                  <th className="px-3 py-2 border-b text-right">Units</th>
                </tr>
              </thead>
              <tbody>
                {activeManifest.scannedItems.map((item, idx) => (
                  <tr key={item.trackingNumber} className="border-b border-slate-200">
                    <td className="px-3 py-2 font-mono">{idx + 1}</td>
                    <td className="px-3 py-2 font-mono font-semibold">{item.trackingNumber}</td>
                    <td className="px-3 py-2 font-mono">{item.orderNumber}</td>
                    <td className="px-3 py-2">{item.customerName} · {item.city}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{item.units}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="grid grid-cols-2 gap-6 pt-3 border-t border-slate-200 text-xs">
              <div>
                <p className="text-slate-500 mb-1">Warehouse Dispatcher</p>
                <p className="font-semibold">{userName}</p>
                <p className="text-slate-400 font-mono text-[11px] mt-1">
                  Handed Over: {activeManifest.handedOverAtIso ? new Date(activeManifest.handedOverAtIso).toLocaleString() : 'Draft'}
                </p>
              </div>
              <div>
                <p className="text-slate-500 mb-1">Courier Representative Signature</p>
                {activeManifest.signatureDataUrl ? (
                  <img
                    src={activeManifest.signatureDataUrl}
                    alt="Courier representative signature"
                    className="h-20 border border-slate-200 rounded bg-white p-1"
                  />
                ) : (
                  <div className="h-16 border border-dashed border-slate-300 rounded flex items-center justify-center text-slate-400">
                    Not signed yet
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
