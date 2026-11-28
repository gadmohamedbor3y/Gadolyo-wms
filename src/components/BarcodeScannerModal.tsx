import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Barcode, Camera, Check, VideoOff, X } from 'lucide-react';
import type { Language } from '../types/wms';

interface BarcodeScannerModalProps {
  open: boolean;
  lang: Language;
  title?: string;
  sampleCodes?: string[];
  onDetected: (code: string) => void;
  onClose: () => void;
}

interface DetectedBarcodeResult {
  rawValue?: string;
}

interface BarcodeDetectorInstance {
  detect: (source: ImageBitmapSource) => Promise<DetectedBarcodeResult[]>;
}

type BarcodeDetectorConstructor = new (options?: { formats?: string[] }) => BarcodeDetectorInstance;

export function BarcodeScannerModal({
  open,
  lang,
  title,
  sampleCodes = [],
  onDetected,
  onClose,
}: BarcodeScannerModalProps) {
  const isAr = lang === 'ar';
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const [manualCode, setManualCode] = useState('');
  const [cameraState, setCameraState] = useState<'starting' | 'active' | 'unsupported' | 'denied'>('starting');
  const [statusMessage, setStatusMessage] = useState('');

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    async function startScanner() {
      setCameraState('starting');
      setStatusMessage('');

      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        setCameraState('unsupported');
        setStatusMessage(
          isAr
            ? 'المتصفح لا يدعم الوصول المباشر للكاميرا هنا. يمكنك استخدام قارئ الباركود اليدوي أو الإدخال بالأسفل.'
            : 'Camera access is unavailable in this browser context. Use a USB/Bluetooth scanner or manual input below.'
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraState('active');

        const DetectorCtor = (window as unknown as { BarcodeDetector?: BarcodeDetectorConstructor }).BarcodeDetector;
        if (!DetectorCtor) {
          setStatusMessage(
            isAr
              ? 'الكاميرا تعمل — لكن متصفحك لا يدعم BarcodeDetector التلقائي. أدخل أو امسح الكود بالأسفل.'
              : 'Camera active — automatic BarcodeDetector API is not available in this browser. Type or scan below.'
          );
          return;
        }

        const detector = new DetectorCtor({
          formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'qr_code'],
        });

        const scanFrame = async () => {
          if (cancelled || !videoRef.current) return;
          if (videoRef.current.readyState >= 2) {
            try {
              const results = await detector.detect(videoRef.current);
              const found = results.find((r) => Boolean(r.rawValue?.trim()));
              if (found?.rawValue) {
                onDetected(found.rawValue.trim());
                onClose();
                return;
              }
            } catch {
              // Ignore single-frame detection errors
            }
          }
          rafRef.current = window.requestAnimationFrame(() => {
            void scanFrame();
          });
        };

        rafRef.current = window.requestAnimationFrame(() => {
          void scanFrame();
        });
      } catch {
        if (!cancelled) {
          setCameraState('denied');
          setStatusMessage(
            isAr
              ? 'تعذر فتح الكاميرا (تم رفض الإذن أو لا توجد كاميرا). استخدم الإدخال اليدوي أو قارئ الباركود.'
              : 'Could not open camera (permission denied or no camera found). Use manual input or a handheld scanner.'
          );
        }
      }
    }

    void startScanner();

    return () => {
      cancelled = true;
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [open, isAr, onDetected, onClose]);

  if (!open) return null;

  function handleManualSubmit(e: FormEvent) {
    e.preventDefault();
    const cleaned = manualCode.trim();
    if (!cleaned) return;
    onDetected(cleaned);
    setManualCode('');
    onClose();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
    >
      <div className="max-w-md w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Camera className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
              {title || (isAr ? 'ماسح الباركود بالكاميرا' : 'Camera Barcode Scanner')}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close scanner"
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="relative aspect-video w-full rounded-lg overflow-hidden bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-center">
            <video
              ref={videoRef}
              playsInline
              muted
              className={`w-full h-full object-cover ${cameraState === 'active' ? 'block' : 'hidden'}`}
            />
            {cameraState === 'active' ? (
              <div className="pointer-events-none absolute inset-6 border-2 border-blue-400/80 rounded-lg">
                <div className="absolute inset-x-3 top-1/2 h-0.5 bg-rose-500/80" />
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center text-center p-4 space-y-2 text-slate-400">
                <VideoOff className="w-7 h-7 opacity-70" />
                <span className="text-xs font-mono">
                  {cameraState === 'starting'
                    ? isAr
                      ? 'جاري تشغيل الكاميرا...'
                      : 'Initializing camera...'
                    : isAr
                      ? 'وضع الإدخال بالباركود اليدوي'
                      : 'Manual / Hardware Scanner Mode'}
                </span>
              </div>
            )}
          </div>

          {statusMessage && (
            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">{statusMessage}</p>
          )}

          <form onSubmit={handleManualSubmit} className="space-y-2.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {isAr ? 'مسح بقارئ USB أو إدخال الباركود يدوياً' : 'Scan with Handheld Reader or Enter Code'}
            </label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Barcode className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  autoFocus
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder="890124001018 / GAD-AUD-101"
                  className="w-full ps-9 pe-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer shrink-0"
              >
                <Check className="w-3.5 h-3.5" />
                {isAr ? 'تطبيق' : 'Apply'}
              </button>
            </div>
          </form>

          {sampleCodes.length > 0 && (
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                {isAr ? 'اختبار سريع لأكواد المستودع:' : 'Quick test with catalog codes:'}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {sampleCodes.slice(0, 4).map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => {
                      onDetected(code);
                      onClose();
                    }}
                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-mono text-slate-700 dark:text-slate-300 cursor-pointer"
                  >
                    {code}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
