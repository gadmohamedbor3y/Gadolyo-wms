import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  CreditCard,
  FileText,
  KeyRound,
  Layers,
  Lock,
  LogIn,
  LogOut,
  Mail,
  Megaphone,
  Receipt,
  Shield,
  Warehouse as WarehouseIcon,
} from 'lucide-react';
import { signInWithGooglePopup, signOutUser } from '../firebase';
import {
  DEFAULT_PUBLIC_CONFIG,
  completeLandingSubscriptionCheckout,
  redeemTenantInvite,
  sanitizeSlug,
} from '../services/wmsService';
import type {
  GatewayCode,
  InvoiceStatus,
  Language,
  PaymentMethodType,
  PlatformPublicConfig,
  TenantPlan,
} from '../types/wms';
import { Avatar } from './Avatar';

interface LandingPageProps {
  user: User | null;
  lang: Language;
  isPlatformAdmin: boolean;
  hasExistingTenants: boolean;
  publicConfig?: PlatformPublicConfig;
  initialInviteCode?: string;
  defaultFocus?: 'hero' | 'checkout' | 'join';
  onCheckoutComplete: (tenantId: string) => void;
  onJoinSuccess: (tenantId: string) => void;
  onOpenClientPortal?: () => void;
  onClientLogin?: () => void;
  onOpenAdminDashboard: () => void;
  onCancel?: () => void;
}

interface PlanSpec {
  id: TenantPlan;
  priceUsd: number;
  quota: number;
  nameEn: string;
  nameAr: string;
  taglineEn: string;
  taglineAr: string;
  featuresEn: string[];
  featuresAr: string[];
  featured?: boolean;
}

function buildPlans(cfg: PlatformPublicConfig): PlanSpec[] {
  const starterQuota = Number(cfg.starterQuota) || 2500;
  const growthQuota = Number(cfg.growthQuota) || 25000;
  const enterpriseQuota = Number(cfg.enterpriseQuota) || 250000;
  return [
    {
      id: 'Starter',
      priceUsd: Number.isFinite(cfg.starterPriceUsd) ? cfg.starterPriceUsd : 149,
      quota: starterQuota,
      nameEn: 'Starter',
      nameAr: 'الباقة الأساسية',
      taglineEn: 'For single-hub brands launching structured bin picking.',
      taglineAr: 'للعلامات التجارية الناشئة بمستودع واحد ونظام فرز منظم.',
      featuresEn: [
        `Up to ${starterQuota.toLocaleString()} orders / month`,
        '2 warehouse facilities & zone maps',
        'Role-based access for 5 staff seats',
        'Real-time SKU stock ledger',
      ],
      featuresAr: [
        `حتى ${starterQuota.toLocaleString()} طلب شهرياً`,
        'مستودعان وخرائط مناطق تخزين',
        'صلاحيات فرق العمل حتى 5 مستخدمين',
        'سجل مخزون لحظي بالقطعة',
      ],
    },
    {
      id: 'Growth',
      priceUsd: Number.isFinite(cfg.growthPriceUsd) ? cfg.growthPriceUsd : 499,
      quota: growthQuota,
      nameEn: 'Growth',
      nameAr: 'باقة النمو',
      taglineEn: 'Built for multi-city MENA 3PLs & omnichannel fulfillment.',
      taglineAr: 'مصممة لشركات الشحن والتخزين متعددة الفروع في المنطقة.',
      featured: true,
      featuresEn: [
        `Up to ${growthQuota.toLocaleString()} orders / month`,
        'Unlimited regional warehouses & bins',
        'ASN inbound receiving & RMA workflows',
        'Priority cloud sync & operational KPIs',
      ],
      featuresAr: [
        `حتى ${growthQuota.toLocaleString()} طلب شهرياً`,
        'عدد غير محدود من المستودعات والرفوف',
        'دورة استلام الموردين والمرتجعات وفحص الجودة',
        'مؤشرات أداء تشغيلية ومزامنة فورية',
      ],
    },
    {
      id: 'Enterprise',
      priceUsd: Number.isFinite(cfg.enterprisePriceUsd) ? cfg.enterprisePriceUsd : 1499,
      quota: enterpriseQuota,
      nameEn: 'Enterprise',
      nameAr: 'باقة المؤسسات',
      taglineEn: 'Dedicated capacity for high-volume regional networks.',
      taglineAr: 'سعة مخصصة لشبكات الإمداد والمستودعات المركزية الكبرى.',
      featuresEn: [
        `Up to ${enterpriseQuota.toLocaleString()} orders / month`,
        'Multi-tenant isolation & audit trail',
        'Corporate invoice & net-14 settlement',
        'Dedicated onboarding & SLA governance',
      ],
      featuresAr: [
        `حتى ${enterpriseQuota.toLocaleString()} طلب شهرياً`,
        'عزل كامل للبيانات وسجل تدقيق شامل',
        'فواتير مؤسسية وتحويل بنكي آجل 14 يوماً',
        'تأسيس مخصص واتفاقية مستوى خدمة',
      ],
    },
  ];
}

function gatewayToPaymentMethod(gw: GatewayCode): PaymentMethodType {
  return gw === 'Invoice' ? 'Invoice Request' : gw;
}

const REGIONS = [
  { value: 'Egypt & North Africa', labelEn: 'Egypt & North Africa (Cairo / Alexandria)', labelAr: 'مصر وشمال أفريقيا (القاهرة / الإسكندرية)' },
  { value: 'Saudi Arabia & GCC', labelEn: 'Saudi Arabia & GCC (Riyadh / Jeddah)', labelAr: 'السعودية والخليج (الرياض / جدة)' },
  { value: 'UAE & Gulf', labelEn: 'UAE & Gulf (Dubai / Abu Dhabi)', labelAr: 'الإمارات والخليج (دبي / أبوظبي)' },
  { value: 'Turkey & Europe', labelEn: 'Turkey & Europe (Istanbul)', labelAr: 'تركيا وأوروبا (إسطنبول)' },
  { value: 'Global Multi-Region', labelEn: 'Global Multi-Region', labelAr: 'تشغيل عالمي متعدد المناطق' },
];

export function LandingPage({
  user,
  lang,
  isPlatformAdmin,
  hasExistingTenants,
  publicConfig = DEFAULT_PUBLIC_CONFIG,
  initialInviteCode = '',
  defaultFocus = 'hero',
  onCheckoutComplete,
  onJoinSuccess,
  onOpenClientPortal,
  onClientLogin,
  onOpenAdminDashboard,
  onCancel,
}: LandingPageProps) {
  const isAr = lang === 'ar';

  const plans = useMemo(() => buildPlans(publicConfig), [publicConfig]);
  const availableGateways: GatewayCode[] = useMemo(() => {
    const list = (publicConfig.enabledGateways || []).filter((g): g is GatewayCode =>
      ['Stripe', 'Paymob', 'Tap', 'Invoice'].includes(g)
    );
    return list.length > 0 ? list : ['Stripe', 'Invoice'];
  }, [publicConfig.enabledGateways]);

  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [onboardingMode, setOnboardingMode] = useState<'checkout' | 'join'>(
    initialInviteCode || defaultFocus === 'join' ? 'join' : 'checkout'
  );

  // Checkout state
  const [selectedPlan, setSelectedPlan] = useState<TenantPlan>('Growth');
  const [orgName, setOrgName] = useState('');
  const [orgSlug, setOrgSlug] = useState('');
  const [billingEmail, setBillingEmail] = useState(user?.email || '');
  const [region, setRegion] = useState(REGIONS[0].value);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType>(() =>
    gatewayToPaymentMethod(availableGateways[0])
  );
  const [cardHolder, setCardHolder] = useState(user?.displayName || '');
  const [cardLast4, setCardLast4] = useState('4242');
  const [cardExpiry, setCardExpiry] = useState('09/28');
  const [seedDemo, setSeedDemo] = useState(true);

  useEffect(() => {
    const validMethods = availableGateways.map(gatewayToPaymentMethod);
    if (!validMethods.includes(paymentMethod)) {
      setPaymentMethod(validMethods[0]);
    }
  }, [availableGateways, paymentMethod]);

  // Join team invite state
  const [inviteCode, setInviteCode] = useState(initialInviteCode);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [receipt, setReceipt] = useState<{
    tenantId: string;
    organizationName: string;
    billingEmail: string;
    plan: TenantPlan;
    invoiceId: string;
    invoiceNumber: string;
    amountUsd: number;
    status: InvoiceStatus;
    paymentMethod: PaymentMethodType;
  } | null>(null);

  useEffect(() => {
    if (user?.email && !billingEmail) {
      setBillingEmail(user.email);
    }
    if (user?.displayName && !cardHolder) {
      setCardHolder(user.displayName);
    }
  }, [user?.email, user?.displayName, billingEmail, cardHolder]);

  useEffect(() => {
    if (defaultFocus === 'checkout' || defaultFocus === 'join' || initialInviteCode) {
      const target = document.getElementById('checkout');
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  }, [defaultFocus, initialInviteCode]);

  function scrollToSection(id: string) {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function selectPlanAndScroll(planId: TenantPlan) {
    setSelectedPlan(planId);
    setOnboardingMode('checkout');
    scrollToSection('checkout');
  }

  async function handleGoogleConnect() {
    setFormError('');
    setAuthLoading(true);
    try {
      const cred = await signInWithGooglePopup();
      if (cred.user.email && !billingEmail) {
        setBillingEmail(cred.user.email);
      }
      if (cred.user.displayName && !cardHolder) {
        setCardHolder(cred.user.displayName);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : isAr ? 'تعذر تسجيل الدخول عبر Google.' : 'Google sign-in failed.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleClientLogin() {
    setFormError('');
    if (user) {
      if (hasExistingTenants && onOpenClientPortal) {
        onOpenClientPortal();
      } else {
        setOnboardingMode('checkout');
        scrollToSection('checkout');
      }
      return;
    }
    setAuthLoading(true);
    try {
      const cred = await signInWithGooglePopup();
      if (cred.user.email && !billingEmail) {
        setBillingEmail(cred.user.email);
      }
      if (cred.user.displayName && !cardHolder) {
        setCardHolder(cred.user.displayName);
      }
      onClientLogin?.();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Google sign-in failed.');
      scrollToSection('checkout');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleCheckoutSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError('');

    const cleanOrg = orgName.trim();
    if (cleanOrg.length < 2) {
      setFormError(isAr ? 'أدخل اسم الشركة (حرفين على الأقل).' : 'Organization name must be at least 2 characters.');
      return;
    }

    const cleanEmail = billingEmail.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setFormError(isAr ? 'أدخل بريد إلكتروني صحيح لتسجيل الاشتراك والفاتورة.' : 'Please enter a valid billing email address.');
      return;
    }

    if (!publicConfig.allowSelfSignup) {
      setFormError(
        isAr
          ? `الاشتراك الذاتي متوقف حالياً. تواصل معنا عبر ${publicConfig.supportEmail}`
          : `Self-service checkout is currently paused. Contact ${publicConfig.supportEmail}.`
      );
      return;
    }

    if (paymentMethod !== 'Invoice Request' && !/^\d{4}$/.test(cardLast4.trim())) {
      setFormError(isAr ? 'أدخل آخر 4 أرقام للبطاقة للتأكيد.' : 'Enter the 4-digit card ending to confirm checkout.');
      return;
    }

    setSubmitting(true);
    try {
      let activeUser = user;
      if (!activeUser) {
        const cred = await signInWithGooglePopup();
        activeUser = cred.user;
      }

      const result = await completeLandingSubscriptionCheckout({
        user: activeUser,
        organizationName: cleanOrg,
        slugInput: orgSlug || cleanOrg,
        billingEmail: cleanEmail,
        plan: selectedPlan,
        defaultRegion: region,
        paymentMethod,
        seedDemoData: seedDemo,
      });

      setReceipt({
        tenantId: result.tenantId,
        organizationName: cleanOrg,
        billingEmail: cleanEmail,
        plan: selectedPlan,
        invoiceId: result.invoiceId,
        invoiceNumber: result.invoiceNumber,
        amountUsd: result.amountUsd,
        status: result.status,
        paymentMethod,
      });
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'حدث خطأ أثناء إتمام الاشتراك. حاول مرة أخرى.'
            : 'Unable to complete subscription checkout. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleJoinSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError('');
    if (!inviteCode.trim()) {
      setFormError(isAr ? 'أدخل رمز الدعوة أولاً.' : 'Please enter your invite code.');
      return;
    }
    setSubmitting(true);
    try {
      let activeUser = user;
      if (!activeUser) {
        const cred = await signInWithGooglePopup();
        activeUser = cred.user;
      }
      const joined = await redeemTenantInvite({ inviteCode, user: activeUser });
      onJoinSuccess(joined.tenantId);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : isAr ? 'تعذر تفعيل رمز الدعوة.' : 'Could not redeem invite code.');
    } finally {
      setSubmitting(false);
    }
  }

  const activePlanSpec = plans.find((p) => p.id === selectedPlan) || plans[1];

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col selection:bg-blue-600 selection:text-white"
    >
      {/* Dynamic Owner Announcement / Maintenance Banners */}
      {publicConfig.maintenanceMode && (
        <div className="bg-amber-600 text-white px-4 py-2 text-xs font-medium flex items-center justify-center gap-2 text-center">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>
            {isAr
              ? `إشعار صيانة: تجري حالياً تحديثات مجدولة على ${publicConfig.appDomain}. للدعم: ${publicConfig.supportEmail}`
              : `Scheduled Platform Notice: Maintenance window active across ${publicConfig.appDomain}. Support: ${publicConfig.supportEmail}`}
          </span>
        </div>
      )}
      {publicConfig.announcementText.trim() && (
        <div className="bg-blue-600 text-white px-4 py-2 text-xs font-medium flex items-center justify-center gap-2 text-center">
          <Megaphone className="w-3.5 h-3.5 shrink-0" />
          <span>{publicConfig.announcementText}</span>
        </div>
      )}
      {/* 1. Sticky 3-Zone Top Header */}
      <header className="sticky top-0 z-40 h-16 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Wordmark */}
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
              <WarehouseIcon className="w-4 h-4" />
            </div>
            <span className="font-display font-bold text-lg tracking-tight whitespace-nowrap text-slate-900 dark:text-white">
              Gadolyo
            </span>
          </div>

          {/* Zone 2: Single-Line Navigation Links */}
          <nav className="hidden md:flex items-center gap-7 text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">
            <button
              type="button"
              onClick={() => scrollToSection('capabilities')}
              className="hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
            >
              {isAr ? 'القدرات التشغيلية' : 'Capabilities'}
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('pricing')}
              className="hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
            >
              {isAr ? 'الباقات والأسعار' : 'Pricing'}
            </button>
            <button
              type="button"
              onClick={() => {
                setOnboardingMode('checkout');
                scrollToSection('checkout');
              }}
              className="hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
            >
              {isAr ? 'الاشتراك والدفع' : 'Checkout'}
            </button>
            <button
              type="button"
              onClick={onOpenAdminDashboard}
              className="inline-flex items-center gap-1.5 text-blue-600 dark:text-blue-400 font-semibold hover:underline cursor-pointer"
            >
              <Shield className="w-3.5 h-3.5" />
              {isAr ? 'لوحة المالك (Admin)' : 'Admin Dashboard'}
            </button>
          </nav>

          {/* Zone 3: Controls & Primary CTA */}
          <div className="flex items-center gap-2 shrink-0">

            {onCancel && (
              <button
                type="button"
                onClick={onCancel}
                className="hidden sm:inline-flex items-center px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
              >
                {isAr ? 'العودة للتطبيق' : 'Back to App'}
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleClientLogin()}
              disabled={authLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <LogIn className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>
                {authLoading
                  ? 'Signing in...'
                  : user && hasExistingTenants
                    ? 'Client WMS'
                    : 'Client Login'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setOnboardingMode('checkout');
                scrollToSection('checkout');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              {isAr ? 'اشترك الآن' : 'Subscribe Now'}
            </button>
          </div>
        </div>
      </header>

      {/* 2. Hero Section */}
      <section className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 lg:py-20 grid lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <div className="lg:col-span-6 space-y-6">
            <div className="text-xs font-mono uppercase tracking-wider text-blue-600 dark:text-blue-400 font-semibold">
              {isAr ? 'منصة إدارة المستودعات السحابية متعددة الشركات' : 'MULTI-TENANT CLOUD WMS INFRASTRUCTURE'}
            </div>

            <h1 className="font-display font-bold text-3xl sm:text-5xl tracking-tight text-slate-900 dark:text-white leading-[1.12] [text-wrap:balance]">
              {isAr
                ? 'أدر مستودعاتك وشحناتك من لوحة سحابية واحدة، واشترك خلال دقيقة.'
                : 'Operate isolated cloud warehouses across MENA, and launch your workspace in one checkout.'}
            </h1>

            <p className="text-base text-slate-600 dark:text-slate-400 leading-relaxed max-w-xl">
              {isAr
                ? 'سجّل بريدك الإلكتروني، اختر باقة التشغيل، فعّل مستودعك فوراً، مع ربط مباشر وفوري بلوحة مالك المنصة والفواتير الشهرية.'
                : 'Register your billing email, choose an operational plan, and provision your dedicated warehouse tenant—synced live to the Platform Owner Admin & Billing Dashboard.'}
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => {
                  setOnboardingMode('checkout');
                  scrollToSection('checkout');
                }}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                <span>{isAr ? 'اشترك وابدأ الآن' : 'Subscribe & Launch Workspace'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => void handleClientLogin()}
                disabled={authLoading}
                className="inline-flex items-center gap-2 px-4 py-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
              >
                <LogIn className="w-4 h-4" />
                <span>
                  {authLoading
                    ? 'Signing in...'
                    : user && hasExistingTenants
                      ? 'Open Client WMS'
                      : 'Client Login'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setOnboardingMode('join');
                  scrollToSection('checkout');
                }}
                className="inline-flex items-center gap-2 px-4 py-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-medium transition-colors cursor-pointer"
              >
                <KeyRound className="w-4 h-4 text-slate-500" />
                <span>{isAr ? 'لديّ رمز دعوة فريق' : 'Join with Invite Code'}</span>
              </button>

              <button
                type="button"
                onClick={onOpenAdminDashboard}
                className="inline-flex items-center gap-1.5 px-4 py-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Shield className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>{isAr ? 'دخول لوحة المالك (Admin)' : 'Owner Admin Dashboard'}</span>
              </button>
            </div>

            {/* Quantified Operational Strip */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-3 gap-6">
              <div>
                <div className="font-display font-bold text-2xl tabular-nums text-slate-900 dark:text-white">99.98%</div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {isAr ? 'دقة الجرد بالرف' : 'Bin inventory accuracy'}
                </div>
              </div>
              <div>
                <div className="font-display font-bold text-2xl tabular-nums text-slate-900 dark:text-white">250K</div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {isAr ? 'طلب شهرياً لكل شركة' : 'Monthly orders / tenant'}
                </div>
              </div>
              <div>
                <div className="font-display font-bold text-2xl tabular-nums text-slate-900 dark:text-white">&lt; 60s</div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {isAr ? 'تفعيل فوري بعد الدفع' : 'Checkout to live WMS'}
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950">
              {!heroImgFailed ? (
                <img
                  src="/src/assets/images/hero_gadolyo_fulfillment_1795631819746.jpg"
                  alt="Gadolyo Cloud Fulfillment Operations Center"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroImgFailed(true)}
                  className="w-full h-72 sm:h-96 object-cover"
                />
              ) : (
                <div className="w-full h-72 sm:h-96 bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900 flex flex-col justify-end p-8 text-white">
                  <WarehouseIcon className="w-10 h-10 text-blue-400 mb-3" />
                  <div className="font-display font-bold text-xl">Gadolyo Fulfillment Grid</div>
                  <div className="text-xs text-slate-300 mt-1">
                    Cairo • Riyadh • Dubai • Istanbul
                  </div>
                </div>
              )}
              <div className="p-4 sm:p-5 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4 text-xs">
                <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300 font-medium">
                  <Lock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>
                    {isAr
                      ? 'عزل بيانات كامل لكل شركة + مزامنة فواتير فورية للمالك'
                      : 'Tenant-isolated Firestore ledger + live Owner Billing sync'}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">MENA • GCC • EU</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Numbered Capabilities */}
      <section id="capabilities" className="max-w-7xl mx-auto w-full px-4 sm:px-6 py-14 lg:py-16">
        <div className="max-w-2xl space-y-2 mb-10">
          <div className="text-xs font-mono uppercase tracking-wider text-blue-600 dark:text-blue-400 font-semibold">
            {isAr ? 'معمارية التشغيل' : 'OPERATIONAL ARCHITECTURE'}
          </div>
          <h2 className="font-display font-bold text-2xl sm:text-3xl tracking-tight text-slate-900 dark:text-white">
            {isAr ? 'من استلام الميناء حتى لوحة متابعة المالك' : 'Built for warehouse floors and platform owners alike'}
          </h2>
        </div>

        <div className="grid md:grid-cols-3 gap-6">
          {[
            {
              num: '01',
              icon: Building2,
              titleEn: 'Strict Multi-Tenant Isolation',
              titleAr: 'عزل تام لكل شركة ومستودع',
              descEn: 'Every subscriber gets dedicated SKUs, warehouse zones, bins, inbound ASNs, and RBAC team roles scoped strictly to their organization.',
              descAr: 'تحصل كل شركة مشتركة على كتالوج أصناف، مناطق تخزين، أذون استلام، وصلاحيات موظفين معزولة بالكامل.',
            },
            {
              num: '02',
              icon: Layers,
              titleEn: 'Live Pick, Pack & Turnover Analytics',
              titleAr: 'متابعة التجهيز ومعدل دوران المخزون',
              descEn: 'Track Pending, Picking, Packed, and Shipped stages alongside real-time 30-day order volume and average processing time.',
              descAr: 'راقب مراحل تجهيز الطلبات لحظياً مع رسوم بيانية لحجم الطلبات اليومي ومتوسط وقت المعالجة ودوران المخزون.',
            },
            {
              num: '03',
              icon: Shield,
              titleEn: 'Connected Owner Admin & Billing',
              titleAr: 'ربط مباشر بلوحة المالك والفوترة',
              descEn: 'Every subscription purchase on this page provisions the tenant workspace and writes the Paid or Pending invoice directly into the Admin Billing Dashboard.',
              descAr: 'كل اشتراك يتم دفعه من صفحة الهبوط ينشئ حساب الشركة ويسجل الفاتورة فوراً داخل لوحة تحكم مالك المنصة والـ MRR.',
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.num}
                className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-blue-600 dark:text-blue-400 tabular-nums">
                    {item.num}
                  </span>
                  <Icon className="w-4 h-4 text-slate-400" />
                </div>
                <h3 className="font-display font-bold text-base text-slate-900 dark:text-white">
                  {isAr ? item.titleAr : item.titleEn}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {isAr ? item.descAr : item.descEn}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* 4. Pricing Tiers */}
      <section id="pricing" className="border-y border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-14 lg:py-16">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-10">
            <div className="space-y-2 max-w-xl">
              <div className="text-xs font-mono uppercase tracking-wider text-blue-600 dark:text-blue-400 font-semibold">
                {isAr ? 'خطط الاشتراك الشهرية' : 'TRANSPARENT MONTHLY PLANS'}
              </div>
              <h2 className="font-display font-bold text-2xl sm:text-3xl tracking-tight text-slate-900 dark:text-white">
                {isAr ? 'اختر باقتك وأكمل الدفع بالأسفل' : 'Pick a plan and complete checkout below'}
              </h2>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {isAr ? 'الأسعار بالدولار الأمريكي شهرياً • بدون رسوم خفية' : 'USD monthly billing • Instant workspace provisioning'}
            </div>
          </div>

          <div className="grid lg:grid-cols-3 gap-6">
            {plans.map((plan) => {
              const isSelected = selectedPlan === plan.id;
              return (
                <div
                  key={plan.id}
                  className={`p-6 rounded-xl border flex flex-col justify-between transition-colors ${
                    isSelected
                      ? 'border-blue-600 bg-blue-50/40 dark:bg-blue-950/20'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50'
                  }`}
                >
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display font-bold text-lg text-slate-900 dark:text-white">
                        {isAr ? plan.nameAr : plan.nameEn}
                      </span>
                      {plan.featured && (
                        <span className="text-[11px] font-mono font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wider">
                          {isAr ? 'الأكثر اختياراً' : 'MOST POPULAR'}
                        </span>
                      )}
                    </div>

                    <div className="flex items-baseline gap-1.5">
                      <span className="font-display font-bold text-3xl tabular-nums text-slate-900 dark:text-white">
                        ${plan.priceUsd.toLocaleString()}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {publicConfig.defaultCurrency} {isAr ? '/ شهرياً' : '/ month'}
                      </span>
                    </div>

                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {isAr ? plan.taglineAr : plan.taglineEn}
                    </p>

                    <ul className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                      {(isAr ? plan.featuresAr : plan.featuresEn).map((feat) => (
                        <li key={feat} className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300">
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <button
                    type="button"
                    onClick={() => selectPlanAndScroll(plan.id)}
                    className={`mt-6 w-full py-2.5 px-4 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-blue-600 hover:bg-blue-700 text-white'
                        : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {isSelected
                      ? isAr
                        ? 'محددة للدفع بالأسفل'
                        : 'Selected for Checkout'
                      : isAr
                        ? `اختيار باقة ${plan.nameAr}`
                        : `Select ${plan.nameEn}`}
                  </button>
                </div>
              );
            })}
          </div>

          {publicConfig.customAddons && publicConfig.customAddons.length > 0 && (
            <div className="mt-6 p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                {isAr ? 'مزايا وإضافات المنصة المتاحة:' : 'Included Platform Add-ons:'}
              </span>
              <div className="flex flex-wrap items-center gap-3">
                {publicConfig.customAddons.map((addon, idx) => (
                  <span key={`${addon}-${idx}`} className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                    <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span>{addon}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 5. Direct Subscription Checkout & Email Registration */}
      <section id="checkout" className="max-w-7xl mx-auto w-full px-4 sm:px-6 py-14 lg:py-20">
        <div className="grid lg:grid-cols-12 gap-8 items-start">
          {/* Left Column: Checkout or Invite Form */}
          <div className="lg:col-span-7 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
              <div>
                <h2 className="font-display font-bold text-xl text-slate-900 dark:text-white">
                  {onboardingMode === 'checkout'
                    ? isAr
                      ? 'تسجيل الإيميل وإتمام دفع الاشتراك'
                      : 'Register Email & Complete Subscription Checkout'
                    : isAr
                      ? 'الانضمام لمؤسسة قائمة برمز دعوة'
                      : 'Join an Existing Organization'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {onboardingMode === 'checkout'
                    ? isAr
                      ? 'يتم إنشاء مساحة عمل شركتك وإصدار الفاتورة مباشرة في لوحة مالك المنصة.'
                      : 'Provisions your tenant workspace and logs your subscription invoice straight into the Admin Dashboard.'
                    : isAr
                      ? 'استخدم رمز الدعوة المرسل من مدير مستودعك للانضمام الفوري.'
                      : 'Redeem an invite token created by your organization owner or manager.'}
                </p>
              </div>

              <div className="inline-flex p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setOnboardingMode('checkout');
                    setFormError('');
                  }}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    onboardingMode === 'checkout'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {isAr ? 'اشتراك ودفع' : 'Subscribe & Pay'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOnboardingMode('join');
                    setFormError('');
                  }}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    onboardingMode === 'join'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {isAr ? 'رمز دعوة' : 'Invite Code'}
                </button>
              </div>
            </div>

            {/* Google Account Identity Bar */}
            <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-wrap items-center justify-between gap-3">
              {user ? (
                <>
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar name={user.displayName || user.email || 'User'} src={user.photoURL} size="sm" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {user.displayName || (isAr ? 'حساب Google متصل' : 'Connected Google Account')}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                        {user.email}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void signOutUser()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <LogOut className="w-3 h-3" />
                    {isAr ? 'تبديل الحساب' : 'Switch Account'}
                  </button>
                </>
              ) : (
                <>
                  <div className="text-xs text-slate-600 dark:text-slate-300">
                    {isAr
                      ? 'سجل حساب Google الآن أو سيتم ربطه تلقائياً عند الضغط على إتمام الاشتراك.'
                      : 'Connect your Google account now, or sign in seamlessly when you submit checkout.'}
                  </div>
                  <button
                    type="button"
                    disabled={authLoading}
                    onClick={() => void handleGoogleConnect()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    {authLoading
                      ? isAr
                        ? 'جاري الربط...'
                        : 'Connecting...'
                      : isAr
                        ? 'ربط إيميل Google'
                        : 'Connect Google Email'}
                  </button>
                </>
              )}
            </div>

            {formError && (
              <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
                {formError}
              </div>
            )}

            {/* Receipt Confirmation State */}
            {receipt ? (
              <div className="p-6 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-5">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                      <Receipt className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="font-display font-bold text-base text-slate-900 dark:text-white">
                        {receipt.status === 'Paid'
                          ? isAr
                            ? 'تم تأكيد الدفع وتفعيل مستودعك السحابي!'
                            : 'Payment Confirmed — Cloud Workspace Active'
                          : isAr
                            ? 'تم تسجيل طلب الفاتورة وتفعيل مساحة العمل!'
                            : 'Invoice Issued — Cloud Workspace Active'}
                      </div>
                      <div className="text-xs font-mono text-emerald-700 dark:text-emerald-400 mt-0.5">
                        {receipt.invoiceNumber} · {receipt.status}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-3 p-4 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">{isAr ? 'الشركة' : 'Organization'}</div>
                    <div className="font-semibold text-slate-900 dark:text-white mt-0.5">{receipt.organizationName}</div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">{isAr ? 'الإيميل المسجل للفاتورة' : 'Registered Billing Email'}</div>
                    <div className="font-mono text-slate-900 dark:text-white mt-0.5">{receipt.billingEmail}</div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">{isAr ? 'الباقة وقيمة الاشتراك' : 'Plan & Monthly Rate'}</div>
                    <div className="font-semibold tabular-nums text-slate-900 dark:text-white mt-0.5">
                      {receipt.plan} · ${receipt.amountUsd.toLocaleString()}/mo
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">{isAr ? 'وسيلة التسوية' : 'Settlement Method'}</div>
                    <div className="font-medium text-slate-900 dark:text-white mt-0.5">{receipt.paymentMethod}</div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onCheckoutComplete(receipt.tenantId)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <span>{isAr ? 'الدخول إلى لوحة مستودع الشركة' : 'Open Client WMS Workspace'}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>

                  {isPlatformAdmin && (
                    <button
                      type="button"
                      onClick={onOpenAdminDashboard}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Shield className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                      <span>{isAr ? 'عرض الفاتورة في لوحة المالك' : 'Inspect Invoice in Admin Billing'}</span>
                    </button>
                  )}
                </div>
              </div>
            ) : onboardingMode === 'checkout' ? (
              <form onSubmit={handleCheckoutSubmit} className="space-y-4">
                {/* Email Registration Field */}
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {isAr ? 'البريد الإلكتروني لتسجيل الشركة والفواتير' : 'Business Registration & Billing Email'}
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                    <input
                      type="email"
                      required
                      value={billingEmail}
                      onChange={(e) => setBillingEmail(e.target.value)}
                      placeholder="finance@yourcompany.com"
                      className="w-full ps-9 pe-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                {/* Organization Name + Slug */}
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      {isAr ? 'اسم الشركة / المستودع' : 'Organization Name'}
                    </label>
                    <input
                      type="text"
                      required
                      value={orgName}
                      onChange={(e) => {
                        const next = e.target.value;
                        setOrgName(next);
                        if (!orgSlug || orgSlug === sanitizeSlug(orgName, 'org')) {
                          setOrgSlug(next.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''));
                        }
                      }}
                      placeholder={isAr ? 'شركة النيل للإمداد' : 'Nile Express Fulfillment'}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      {isAr ? 'معرّف مساحة العمل (Slug)' : 'Workspace Identifier (Slug)'}
                    </label>
                    <input
                      type="text"
                      value={orgSlug}
                      onChange={(e) => setOrgSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                      placeholder="nile-express"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                {/* Plan + Region */}
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      {isAr ? 'باقة الاشتراك' : 'Subscription Plan'}
                    </label>
                    <select
                      value={selectedPlan}
                      onChange={(e) => setSelectedPlan(e.target.value as TenantPlan)}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      {plans.map((p) => (
                        <option key={p.id} value={p.id}>
                          {isAr ? p.nameAr : p.nameEn} (${p.priceUsd}/mo · {p.quota.toLocaleString()} orders)
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      {isAr ? 'منطقة التشغيل الرئيسية' : 'Primary Cloud Region'}
                    </label>
                    <select
                      value={region}
                      onChange={(e) => setRegion(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      {REGIONS.map((r) => (
                        <option key={r.value} value={r.value}>
                          {isAr ? r.labelAr : r.labelEn}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Payment Gateway Selection (synced from Owner Settings) */}
                <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {isAr ? 'بوابة وطريقة دفع الاشتراك' : 'Subscription Payment Gateway'}
                  </label>
                  <div className="grid sm:grid-cols-2 gap-3">
                    {availableGateways.map((gwCode) => {
                      const methodValue = gatewayToPaymentMethod(gwCode);
                      const isActiveMethod = paymentMethod === methodValue;
                      const label =
                        gwCode === 'Stripe'
                          ? isAr
                            ? 'Stripe (بطاقة دولية فورية)'
                            : 'Stripe Instant Card'
                          : gwCode === 'Paymob'
                            ? isAr
                              ? 'Paymob (مصر والشرق الأوسط)'
                              : 'Paymob Cards & Wallets'
                            : gwCode === 'Tap'
                              ? isAr
                                ? 'Tap (مدى / أبل باي / الخليج)'
                                : 'Tap GCC (Mada / Apple Pay)'
                              : isAr
                                ? 'طلب فاتورة / تحويل بنكي'
                                : 'Corporate Invoice (Net-14)';
                      const sub =
                        gwCode === 'Invoice'
                          ? isAr
                            ? 'تسجل الفاتورة كـ Pending لمتابعة المالك'
                            : 'Logs Pending invoice for bank wire'
                          : isAr
                            ? 'تأكيد فوري وتسجل الفاتورة Paid مباشرة'
                            : 'Instant authorization · Paid immediately';
                      return (
                        <button
                          key={gwCode}
                          type="button"
                          onClick={() => setPaymentMethod(methodValue)}
                          className={`p-3.5 rounded-lg border text-start transition-colors cursor-pointer ${
                            isActiveMethod
                              ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/30'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950'
                          }`}
                        >
                          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                            {gwCode === 'Invoice' ? (
                              <FileText className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                            ) : (
                              <CreditCard className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                            )}
                            <span>{label}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{sub}</div>
                        </button>
                      );
                    })}
                  </div>

                  {paymentMethod !== 'Invoice Request' && (
                    <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 grid sm:grid-cols-12 gap-3">
                      <div className="sm:col-span-6">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          {isAr ? 'الاسم على البطاقة' : 'Cardholder Name'}
                        </label>
                        <input
                          type="text"
                          required
                          value={cardHolder}
                          onChange={(e) => setCardHolder(e.target.value)}
                          placeholder="Mohamed Gad"
                          className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          {isAr ? 'آخر 4 أرقام' : 'Card Last 4'}
                        </label>
                        <input
                          type="text"
                          maxLength={4}
                          required
                          value={cardLast4}
                          onChange={(e) => setCardLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                          placeholder="4242"
                          className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono tabular-nums text-slate-900 dark:text-white"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          {isAr ? 'الانتهاء' : 'Expiry'}
                        </label>
                        <input
                          type="text"
                          maxLength={5}
                          required
                          value={cardExpiry}
                          onChange={(e) => setCardExpiry(e.target.value)}
                          placeholder="09/28"
                          className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono tabular-nums text-slate-900 dark:text-white"
                        />
                      </div>
                      <div className="sm:col-span-12 text-[11px] text-slate-500 dark:text-slate-400">
                        {isAr
                          ? `بوابة الدفع المختارة: ${paymentMethod} — لا يتم تخزين بيانات البطاقة الفعلية في قاعدة البيانات.`
                          : `Selected gateway: ${paymentMethod} — card numbers are never stored in Firestore.`}
                      </div>
                    </div>
                  )}
                </div>

                <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={seedDemo}
                    onChange={(e) => setSeedDemo(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {isAr
                      ? 'تجهيز مستودع مركزي افتراضي (MENA-HUB-1) فور إتمام الاشتراك للبدء مباشرة.'
                      : 'Provision a central fulfillment hub (MENA-HUB-1) automatically upon checkout.'}
                  </span>
                </label>

                {!publicConfig.allowSelfSignup && (
                  <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">
                    {isAr
                      ? `التسجيل الذاتي متوقف مؤقتاً من إعدادات المالك. تواصل مع: ${publicConfig.supportEmail}`
                      : `Self-checkout is temporarily paused by platform settings. Contact: ${publicConfig.supportEmail}`}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting || !publicConfig.allowSelfSignup}
                  className="w-full py-3 px-5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer flex items-center justify-center gap-2"
                >
                  <CreditCard className="w-4 h-4" />
                  <span>
                    {submitting
                      ? isAr
                        ? 'جاري تسجيل الاشتراك وإصدار الفاتورة...'
                        : 'Processing Subscription Checkout...'
                      : paymentMethod !== 'Invoice Request'
                        ? isAr
                          ? `دفع $${activePlanSpec.priceUsd.toLocaleString()}/شهر عبر ${paymentMethod} وتفعيل المستودع`
                          : `Pay $${activePlanSpec.priceUsd.toLocaleString()}/mo via ${paymentMethod} & Launch`
                        : isAr
                          ? `إصدار فاتورة $${activePlanSpec.priceUsd.toLocaleString()}/شهر وتفعيل المستودع`
                          : `Request $${activePlanSpec.priceUsd.toLocaleString()}/mo Invoice & Launch`}
                  </span>
                </button>
              </form>
            ) : (
              <form onSubmit={handleJoinSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {isAr ? 'رمز الدعوة (Invite Token)' : 'Team Invite Token'}
                  </label>
                  <input
                    type="text"
                    required
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                    placeholder="GAD-8X4K2M"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono uppercase tracking-wider text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    {isAr
                      ? 'اطلب رمز الدعوة من مالك أو مدير الشركة للانضمام مباشرة لفريق المستودع.'
                      : 'Enter the single-use invite token generated inside Team & RBAC by your warehouse owner or manager.'}
                  </p>
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-3 px-5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  {submitting
                    ? isAr
                      ? 'جاري الانضمام...'
                      : 'Joining Organization...'
                    : isAr
                      ? 'تفعيل رمز الدعوة والدخول'
                      : 'Redeem Token & Enter Workspace'}
                </button>
              </form>
            )}
          </div>

          {/* Right Column: Live Order Summary & Admin Sync Explanation */}
          <div className="lg:col-span-5 space-y-5">
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-5">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
                <div>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {isAr ? 'ملخص الاشتراك المباشر' : 'SUBSCRIPTION ORDER SUMMARY'}
                  </div>
                  <div className="font-display font-bold text-lg text-slate-900 dark:text-white mt-0.5">
                    {isAr ? activePlanSpec.nameAr : activePlanSpec.nameEn}
                  </div>
                </div>
                <div className="text-end">
                  <div className="font-display font-bold text-2xl tabular-nums text-slate-900 dark:text-white">
                    ${activePlanSpec.priceUsd.toLocaleString()}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {isAr ? 'دولار / شهرياً' : 'USD / month'}
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">{isAr ? 'حصة الطلبات الشهرية' : 'Monthly Order Quota'}</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                    {activePlanSpec.quota.toLocaleString()} orders/mo
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">{isAr ? 'الإيميل المسجل' : 'Registered Billing Email'}</span>
                  <span className="font-mono text-slate-800 dark:text-slate-200 truncate max-w-[200px]">
                    {billingEmail || user?.email || (isAr ? 'قيد الإدخال' : 'Pending input')}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">{isAr ? 'منطقة السحابة' : 'Cloud Region'}</span>
                  <span className="font-medium text-slate-800 dark:text-slate-200">{region}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">{isAr ? 'حالة الفاتورة المبدئية' : 'Initial Invoice Status'}</span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-white">
                    {paymentMethod !== 'Invoice Request' ? `Paid (${paymentMethod})` : 'Pending (Net-14)'}
                  </span>
                </div>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {isAr
                  ? 'بمجرد تأكيد الاشتراك، تضاف الشركة تلقائياً إلى جدول الشركات (Tenants) وتظهر الفاتورة في لوحة الفوترة والـ MRR لدى مالك المنصة.'
                  : 'Upon submission, your tenant organization and billing invoice sync immediately to the Platform Owner Tenants & Billing (MRR) Console.'}
              </div>
            </div>

            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex items-center justify-between gap-4">
              <div>
                <div className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                  {isAr ? 'هل أنت مالك المنصة؟' : 'Platform Owner or Staff?'}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {isAr
                    ? 'افتح لوحة تحكم المالك لمتابعة المشتركين، الفواتير، وإدارة الفريق.'
                    : 'Open the Admin Dashboard to review tenant workspaces, MRR, and staff emails.'}
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenAdminDashboard}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Shield className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>{isAr ? 'لوحة المالك' : 'Admin Dashboard'}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 6. Footer */}
      <footer className="mt-auto border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-2">
            <WarehouseIcon className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span className="font-semibold text-slate-800 dark:text-slate-200">Gadolyo Cloud WMS</span>
            <span>·</span>
            <span className="font-mono">{publicConfig.landingDomain}</span>
            <span>·</span>
            <span>{publicConfig.supportEmail}</span>
          </div>

          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => void handleClientLogin()}
              className="hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              {user && hasExistingTenants ? 'Client WMS Portal' : 'Client Login'}
            </button>
            <button
              type="button"
              onClick={onOpenAdminDashboard}
              className="inline-flex items-center gap-1 font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              <Shield className="w-3 h-3" />
              {isAr ? 'لوحة مالك المنصة (Admin Dashboard)' : 'Platform Owner Admin Dashboard'}
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
