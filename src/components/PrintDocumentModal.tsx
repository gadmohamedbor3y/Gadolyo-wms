import { useMemo } from 'react';
import { Download, Printer, X } from 'lucide-react';
import type { FulfillmentOrder, InventoryItem, Language } from '../types/wms';

type PrintPayload =
  | { kind: 'order'; order: FulfillmentOrder; tenantName?: string }
  | { kind: 'sku'; item: InventoryItem; tenantName?: string };

interface PrintDocumentModalProps {
  payload: PrintPayload | null;
  lang: Language;
  onClose: () => void;
}

function buildBarcodeBars(code: string): Array<{ x: number; w: number }> {
  const clean = (code || 'GADOLYO').toUpperCase();
  const bars: Array<{ x: number; w: number }> = [];
  let cursor = 4;
  // Start guard
  bars.push({ x: cursor, w: 2 });
  cursor += 4;
  bars.push({ x: cursor, w: 1 });
  cursor += 3;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean.charCodeAt(i);
    const pattern = [
      ((ch >> 5) & 1) + 1,
      ((ch >> 4) & 1) + 1,
      ((ch >> 3) & 1) + 1,
      ((ch >> 2) & 1) + 1,
      ((ch >> 1) & 1) + 1,
      (ch & 1) + 1,
    ];
    for (let j = 0; j < pattern.length; j += 2) {
      bars.push({ x: cursor, w: pattern[j] });
      cursor += pattern[j] + pattern[j + 1];
    }
  }
  // Stop guard
  bars.push({ x: cursor, w: 2 });
  cursor += 3;
  bars.push({ x: cursor, w: 1 });
  return bars;
}

export function PrintDocumentModal({ payload, lang, onClose }: PrintDocumentModalProps) {
  const isAr = lang === 'ar';

  const barcodeText = payload
    ? payload.kind === 'order'
      ? payload.order.trackingNumber || payload.order.orderNumber
      : payload.item.barcode || payload.item.sku
    : '';

  const bars = useMemo(() => buildBarcodeBars(barcodeText), [barcodeText]);
  const svgWidth = bars.length > 0 ? bars[bars.length - 1].x + bars[bars.length - 1].w + 6 : 220;

  if (!payload) return null;

  function handlePrint() {
    window.print();
  }

  function handleDownloadHtml() {
    const sheet = document.getElementById('print-document-sheet');
    if (!sheet) return;
    const titleText =
      payload?.kind === 'order'
        ? `shipping-label-${payload.order.orderNumber}.html`
        : `sku-sticker-${payload?.item.sku || 'item'}.html`;
    const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${titleText}</title>
  <style>
    body { font-family: ui-sans-serif, system-ui, sans-serif; margin: 24px; color: #0f172a; }
    .sheet { max-width: 680px; margin: 0 auto; border: 2px solid #0f172a; padding: 20px; border-radius: 8px; }
    .mono { font-family: ui-monospace, monospace; }
  </style>
</head>
<body>
  <div class="sheet">${sheet.innerHTML}</div>
</body>
</html>`;
    const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = titleText;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
    >
      <div className="max-w-2xl w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
            {payload.kind === 'order'
              ? isAr
                ? `بوليصة الشحن وبيان التعبئة · ${payload.order.orderNumber}`
                : `Shipping Label & Packing Slip · ${payload.order.orderNumber}`
              : isAr
                ? `ملصق باركود الصنف · ${payload.item.sku}`
                : `SKU Barcode Sticker · ${payload.item.sku}`}
          </h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadHtml}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {isAr ? 'تنزيل HTML' : 'Download'}
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              {isAr ? 'طباعة' : 'Print'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close print preview"
              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 overflow-y-auto bg-slate-100 dark:bg-slate-950">
          <div
            id="print-document-sheet"
            dir="ltr"
            className="mx-auto max-w-lg rounded-lg bg-white text-slate-900 border-2 border-slate-900 p-6 space-y-5"
          >
            {payload.kind === 'order' ? (
              <>
                <div className="flex items-start justify-between border-b-2 border-slate-900 pb-4">
                  <div>
                    <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
                      GADOLYO CLOUD WMS · DISPATCH LABEL
                    </div>
                    <div className="text-xl font-bold tracking-tight mt-0.5">{payload.order.carrier}</div>
                    <div className="text-xs font-mono text-slate-600 mt-0.5">
                      Priority: {payload.order.priority} · Node: {payload.order.warehouseCode}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-lg font-mono font-bold">{payload.order.orderNumber}</div>
                    <div className="text-xs font-mono text-slate-500">{payload.order.channel}</div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 text-xs border-b border-slate-300 pb-4">
                  <div>
                    <div className="text-[10px] font-mono uppercase text-slate-500">SHIP FROM</div>
                    <div className="font-semibold mt-0.5">{payload.tenantName || 'Gadolyo Tenant Hub'}</div>
                    <div className="font-mono text-slate-600">{payload.order.warehouseCode}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-mono uppercase text-slate-500">SHIP TO</div>
                    <div className="font-bold text-sm mt-0.5">{payload.order.customerName}</div>
                    <div className="text-slate-700">
                      {payload.order.shippingCity}, {payload.order.shippingCountry}
                    </div>
                  </div>
                </div>

                {/* Crisp Vector Barcode */}
                <div className="border border-slate-300 rounded-md p-3 flex flex-col items-center bg-white">
                  <svg
                    viewBox={`0 0 ${svgWidth} 52`}
                    className="w-full max-w-xs h-14"
                    role="img"
                    aria-label={`Barcode ${barcodeText}`}
                  >
                    <rect x="0" y="0" width={svgWidth} height="52" fill="#ffffff" />
                    {bars.map((bar, idx) => (
                      <rect key={idx} x={bar.x} y="4" width={bar.w} height="44" fill="#0f172a" />
                    ))}
                  </svg>
                  <div className="mt-1.5 font-mono font-bold text-xs tracking-widest">{barcodeText}</div>
                </div>

                {/* Packing Slip Items */}
                <div className="space-y-2">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
                    PACKING SLIP MANIFEST
                  </div>
                  {payload.order.lineItems && payload.order.lineItems.length > 0 ? (
                    <table className="w-full text-xs border-collapse border border-slate-300">
                      <thead>
                        <tr className="bg-slate-100 text-left font-mono text-[10px] uppercase">
                          <th className="py-1.5 px-2.5 border-b border-slate-300">SKU</th>
                          <th className="py-1.5 px-2.5 border-b border-slate-300">Item</th>
                          <th className="py-1.5 px-2.5 border-b border-slate-300 text-right">Qty</th>
                        </tr>
                      </thead>
                      <tbody>
                        {payload.order.lineItems.map((line) => (
                          <tr key={line.sku} className="border-b border-slate-200">
                            <td className="py-1.5 px-2.5 font-mono font-semibold">{line.sku}</td>
                            <td className="py-1.5 px-2.5">{line.title}</td>
                            <td className="py-1.5 px-2.5 text-right font-mono font-bold">{line.quantity}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <div className="p-3 rounded border border-slate-300 text-xs font-mono">
                      {payload.order.itemsSummary}
                    </div>
                  )}
                  <div className="flex justify-between text-xs font-mono pt-1">
                    <span>Total Units: {payload.order.totalUnits}</span>
                    <span>Declared Value: ${payload.order.totalValue.toLocaleString()}</span>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-start justify-between border-b border-slate-300 pb-3">
                  <div>
                    <div className="text-[10px] font-mono uppercase text-slate-500">
                      {payload.tenantName || 'GADOLYO WMS'} · BIN STICKER
                    </div>
                    <div className="text-base font-bold mt-0.5">{payload.item.title}</div>
                    <div className="text-xs text-slate-600">{payload.item.category}</div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="text-xs font-bold">{payload.item.warehouseCode}</div>
                    <div className="text-sm font-bold">{payload.item.primaryBin}</div>
                  </div>
                </div>

                <div className="border border-slate-300 rounded-md p-3 flex flex-col items-center">
                  <svg
                    viewBox={`0 0 ${svgWidth} 52`}
                    className="w-full max-w-xs h-16"
                    role="img"
                    aria-label={`SKU Barcode ${barcodeText}`}
                  >
                    <rect x="0" y="0" width={svgWidth} height="52" fill="#ffffff" />
                    {bars.map((bar, idx) => (
                      <rect key={idx} x={bar.x} y="4" width={bar.w} height="44" fill="#0f172a" />
                    ))}
                  </svg>
                  <div className="mt-1.5 font-mono font-bold text-sm tracking-widest">{barcodeText}</div>
                  <div className="text-[11px] font-mono text-slate-500 mt-0.5">SKU: {payload.item.sku}</div>
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs font-mono pt-1 border-t border-slate-200">
                  <div>Price: ${payload.item.unitPrice.toFixed(2)}</div>
                  <div className="text-center">Wt: {payload.item.weightLbs} lb</div>
                  <div className="text-right">Min: {payload.item.reorderPoint}</div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
