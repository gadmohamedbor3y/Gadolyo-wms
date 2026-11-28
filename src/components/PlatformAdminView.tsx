import { useEffect, useState, type FormEvent } from 'react';
import {
  Activity,
  ArrowUpRight,
  Building2,
  Check,
  Copy,
  CreditCard,
  Database,
  Download,
  HardDrive,
  Layers,
  MailPlus,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Settings2,
  Shield,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { PLATFORM_ADMIN_EMAIL } from '../firebase';
import {
  DEFAULT_PUBLIC_CONFIG,
  addPlatformStaff,
  computePlatformDataUsage,
  deletePlatformStaff,
  updatePlatformStaff,
  updateTenantPlanAndQuota,
  updateTenantStatus,
} from '../services/wmsService';
import type {
  Language,
  PlatformAdminRole,
  PlatformDataUsageReport,
  PlatformInvoice,
  PlatformPublicConfig,
  PlatformStaff,
  Tenant,
  TenantPlan,
  TenantStatus,
} from '../types/wms';
import { downloadCsv, formatBytes } from '../utils/exportCsv';
import { BillingDashboard } from './BillingDashboard';
import { OwnerSettingsPanel } from './OwnerSettingsPanel';
import { StatusIndicator } from './StatusIndicator';

type OwnerTab = 'tenants' | 'billing' | 'staff' | 'settings' | 'storage';

interface PlatformAdminViewProps {
  lang: Language;
  actorUid: string;
  actorEmail: string;
  isSuperAdmin: boolean;
  adminRole: PlatformAdminRole;
  allTenants: Tenant[];
  platformStaff: PlatformStaff[];
  platformInvoices: PlatformInvoice[];
  publicConfig?: PlatformPublicConfig;
  activeTenantId: string | null;
  searchQuery: string;
  onInspectTenant: (tenantId: string) => void;
  onCreateTenant: () => void;
}

export function PlatformAdminView({
  lang,
  actorUid,
  actorEmail,
  isSuperAdmin,
  adminRole,
  allTenants,
  platformStaff,
  platformInvoices,
  publicConfig = DEFAULT_PUBLIC_CONFIG,
  activeTenantId,
  searchQuery,
  onInspectTenant,
  onCreateTenant,
}: PlatformAdminViewProps) {
  const isAr = lang === 'ar';
  const [activeTab, setActiveTab] = useState<OwnerTab>('tenants');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TenantStatus>('ALL');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);

  // Add Platform Staff form state
  const [staffEmail, setStaffEmail] = useState('');
  const [staffName, setStaffName] = useState('');
  const [staffRole, setStaffRole] = useState<PlatformAdminRole>('operations_admin');

  // Data Usage & Storage Volume report state
  const [storageReport, setStorageReport] = useState<PlatformDataUsageReport | null>(null);
  const [storageLoading, setStorageLoading] = useState(false);

  const quotaByPlan: Record<TenantPlan, number> = {
    Starter: Number(publicConfig.starterQuota) || 2500,
    Growth: Number(publicConfig.growthQuota) || 25000,
    Enterprise: Number(publicConfig.enterpriseQuota) || 250000,
  };

  const canManageTenants = adminRole === 'super_admin' || adminRole === 'operations_admin';
  const activeCount = allTenants.filter((t) => t.status === 'Active').length;
  const suspendedCount = allTenants.filter((t) => t.status === 'Suspended').length;
  const growthOrEnterprise = allTenants.filter((t) => t.plan === 'Growth' || t.plan === 'Enterprise').length;
  const totalQuota = allTenants.reduce((sum, t) => sum + t.monthlyOrderQuota, 0);
  const uniqueRegions = new Set(allTenants.map((t) => t.defaultRegion.trim()).filter(Boolean)).size;

  const q = searchQuery.trim().toLowerCase();
  const filteredTenants = allTenants.filter((tenant) => {
    const matchesStatus = statusFilter === 'ALL' || tenant.status === statusFilter;
    const matchesQuery =
      !q ||
      tenant.name.toLowerCase().includes(q) ||
      tenant.slug.toLowerCase().includes(q) ||
      tenant.tenantId.toLowerCase().includes(q) ||
      tenant.defaultRegion.toLowerCase().includes(q);
    return matchesStatus && matchesQuery;
  });

  const filteredStaff = platformStaff.filter(
    (s) =>
      !q ||
      s.email.toLowerCase().includes(q) ||
      s.displayName.toLowerCase().includes(q) ||
      s.role.toLowerCase().includes(q)
  );

  const ownerPortalUrl = `${window.location.origin}/admin`;

  async function runStorageScan() {
    setStorageLoading(true);
    setErrorMsg('');
    try {
      const report = await computePlatformDataUsage({
        tenants: allTenants,
        platformStaff,
        platformInvoices,
      });
      setStorageReport(report);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to calculate platform storage usage.');
    } finally {
      setStorageLoading(false);
    }
  }

  useEffect(() => {
    if (activeTab === 'storage' && !storageReport && !storageLoading) {
      void runStorageScan();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  async function handleToggleTenantStatus(tenant: Tenant) {
    if (!canManageTenants) return;
    const nextStatus: TenantStatus = tenant.status === 'Active' ? 'Suspended' : 'Active';
    setBusyId(tenant.tenantId);
    setErrorMsg('');
    try {
      await updateTenantStatus({ tenantId: tenant.tenantId, status: nextStatus });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update tenant status.');
    } finally {
      setBusyId(null);
    }
  }

  async function handlePlanChange(tenant: Tenant, nextPlan: TenantPlan) {
    if (!canManageTenants) return;
    setBusyId(`plan_${tenant.tenantId}`);
    setErrorMsg('');
    try {
      await updateTenantPlanAndQuota({
        tenantId: tenant.tenantId,
        plan: nextPlan,
        monthlyOrderQuota: quotaByPlan[nextPlan],
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update tenant plan.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleAddStaff(e: FormEvent) {
    e.preventDefault();
    if (!isSuperAdmin) return;
    setBusyId('add_staff');
    setErrorMsg('');
    try {
      await addPlatformStaff({
        email: staffEmail,
        displayName: staffName,
        role: staffRole,
        actorUid,
        actorEmail,
      });
      setStaffEmail('');
      setStaffName('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to add platform admin.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleUpdateStaff(staff: PlatformStaff, role: PlatformAdminRole, status: PlatformStaff['status']) {
    if (!isSuperAdmin) return;
    setBusyId(staff.staffId);
    setErrorMsg('');
    try {
      await updatePlatformStaff({ staff, role, status });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update staff access.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteStaff(staff: PlatformStaff) {
    if (!isSuperAdmin) return;
    setBusyId(staff.staffId);
    setErrorMsg('');
    try {
      await deletePlatformStaff(staff);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to remove staff member.');
    } finally {
      setBusyId(null);
    }
  }

  function handleCopyOwnerUrl() {
    void navigator.clipboard?.writeText(ownerPortalUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  }

  function handleExportTenantsCsv() {
    downloadCsv(
      'gadolyo-tenants-directory',
      ['Organization', 'Slug', 'Tenant ID', 'Plan', 'Region', 'Monthly Quota', 'Status', 'Owner UID'],
      filteredTenants.map((t) => [
        t.name,
        t.slug,
        t.tenantId,
        t.plan,
        t.defaultRegion,
        t.monthlyOrderQuota,
        t.status,
        t.ownerUid,
      ])
    );
  }

  function handleExportStorageCsv() {
    if (!storageReport) return;
    downloadCsv(
      'gadolyo-data-usage-report',
      ['Scope', 'Name / Collection', 'Identifier / Plan', 'Document Count', 'Estimated Bytes', 'Readable Size'],
      [
        ...storageReport.collections.map((c) => [
          'Collection',
          c.collectionName,
          'Firestore',
          c.documentCount,
          c.estimatedBytes,
          formatBytes(c.estimatedBytes),
        ]),
        ...storageReport.tenants.map((t) => [
          'Tenant',
          t.tenantName,
          `${t.slug} (${t.plan})`,
          t.totalDocuments,
          t.estimatedBytes,
          formatBytes(t.estimatedBytes),
        ]),
      ]
    );
  }

  const kpis = [
    {
      label: lang === 'ar' ? 'إجمالي الشركات (Tenants)' : 'Total Provisioned Tenants',
      value: allTenants.length.toLocaleString(),
      sub: `${activeCount} ${lang === 'ar' ? 'نشط' : 'active'} · ${suspendedCount} ${lang === 'ar' ? 'موقوف' : 'suspended'}`,
      icon: Building2,
    },
    {
      label: lang === 'ar' ? 'الباقات المتقدمة' : 'Growth & Enterprise Plans',
      value: growthOrEnterprise.toLocaleString(),
      sub: `${allTenants.filter((t) => t.plan === 'Starter').length} Starter`,
      icon: Layers,
    },
    {
      label: lang === 'ar' ? 'السعة الشهرية للطلبات' : 'Aggregate Monthly Quota',
      value: totalQuota.toLocaleString(),
      sub: lang === 'ar' ? 'طلب / شهر عبر المنصة' : 'orders/mo platform capacity',
      icon: Activity,
    },
    {
      label: lang === 'ar' ? 'فريق إدارة المنصة' : 'Platform Admin Team',
      value: (platformStaff.filter((s) => s.status !== 'revoked').length + 1).toLocaleString(),
      sub: `${uniqueRegions} ${lang === 'ar' ? 'مناطق تشغيل' : 'active cloud regions'}`,
      icon: Users,
    },
  ];

  const roleLabels: Record<PlatformAdminRole, string> = {
    super_admin: lang === 'ar' ? 'مدير أعلى (Super Admin)' : 'Super Admin',
    operations_admin: lang === 'ar' ? 'مدير عمليات (Operations)' : 'Operations Admin',
    support_agent: lang === 'ar' ? 'دعم فني (Support)' : 'Support Agent',
  };

  return (
    <div className="space-y-6">
      {/* Control Plane Header Banner */}
      <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
            <Shield className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display font-bold text-base text-slate-900 dark:text-white">
              {lang === 'ar' ? 'مركز قيادة مالك المنصة السحابية' : 'Gadolyo Platform Owner Control Plane'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {lang === 'ar'
                ? 'إدارة الشركات والاشتراكات، إضافة إيميلات فريق الإدارة، والتحكم ببوابة النطاق المستقل.'
                : 'Manage tenant organizations, platform admin emails, and dedicated owner domain routing.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCreateTenant}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          {lang === 'ar' ? 'إنشاء شركة جديدة' : 'New Organization'}
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{kpi.label}</span>
                <Icon className="w-4 h-4 text-slate-400 dark:text-slate-500" />
              </div>
              <div className="mt-2 font-display font-bold text-2xl tabular-nums text-slate-900 dark:text-white">
                {kpi.value}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">{kpi.sub}</div>
            </div>
          );
        })}
      </div>

      {/* Portal Section Navigation */}
      <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 overflow-x-auto">
        {(
          [
            {
              id: 'tenants',
              label: isAr ? 'الشركات والاشتراكات' : 'Tenants & Plans',
              icon: Building2,
            },
            {
              id: 'billing',
              label: isAr ? 'الفوترة والإيرادات (MRR)' : 'Billing & MRR',
              icon: CreditCard,
            },
            {
              id: 'staff',
              label: isAr ? 'فريق إدارة المنصة' : 'Platform Staff',
              icon: Users,
            },
            {
              id: 'settings',
              label: isAr ? 'بوابات الدفع، الدومين والباقات' : 'Gateways, Domains & Plans',
              icon: Settings2,
            },
            {
              id: 'storage',
              label: isAr ? 'حجم الداتا المستخدمة' : 'Data Usage & Storage',
              icon: Database,
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setErrorMsg('');
              }}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold whitespace-nowrap border-b-2 transition-colors cursor-pointer ${
                activeTab === tab.id
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* TAB 1: TENANTS & SUBSCRIPTIONS */}
      {activeTab === 'tenants' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-fit">
              {(
                [
                  { id: 'ALL', label: isAr ? 'الكل' : 'All', count: allTenants.length },
                  { id: 'Active', label: isAr ? 'نشط' : 'Active', count: activeCount },
                  { id: 'Suspended', label: isAr ? 'موقوف' : 'Suspended', count: suspendedCount },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    statusFilter === tab.id
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className="font-mono text-[11px] tabular-nums opacity-75">({tab.count})</span>
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleExportTenantsCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              {isAr ? 'تصدير CSV' : 'Export Tenants CSV'}
            </button>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4 text-start">{lang === 'ar' ? 'المؤسسة' : 'Organization'}</th>
                    <th className="py-3 px-4 text-start">{lang === 'ar' ? 'الباقة' : 'Plan'}</th>
                    <th className="py-3 px-4 text-start">{lang === 'ar' ? 'النطاق' : 'Region'}</th>
                    <th className="py-3 px-4 text-end">{lang === 'ar' ? 'الحصة الشهرية' : 'Monthly Quota'}</th>
                    <th className="py-3 px-4 text-start">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
                    <th className="py-3 px-4 text-end">{lang === 'ar' ? 'إجراءات المالك' : 'Owner Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {filteredTenants.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 px-4 text-center space-y-3">
                        <div className="text-slate-500 dark:text-slate-400">
                          {allTenants.length === 0
                            ? lang === 'ar'
                              ? 'لا توجد شركات مسجلة على المنصة حتى الآن.'
                              : 'No tenant organizations have been provisioned on the platform yet.'
                            : lang === 'ar'
                              ? 'لا توجد شركات مطابقة لخيارات البحث.'
                              : 'No tenants match the current filter.'}
                        </div>
                        {allTenants.length === 0 && (
                          <button
                            type="button"
                            onClick={onCreateTenant}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            {lang === 'ar' ? 'إنشاء أول شركة' : 'Provision First Organization'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ) : (
                    filteredTenants.map((tenant) => {
                      const isActiveWorkspace = activeTenantId === tenant.tenantId;
                      const isSuspended = tenant.status === 'Suspended';
                      return (
                        <tr key={tenant.tenantId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-3.5 px-4">
                            <div className="font-semibold text-slate-900 dark:text-white">{tenant.name}</div>
                            <div className="text-[11px] font-mono text-slate-500">
                              {tenant.slug} · {tenant.tenantId}
                            </div>
                          </td>
                          <td className="py-3.5 px-4">
                            {canManageTenants ? (
                              <select
                                value={tenant.plan}
                                disabled={busyId === `plan_${tenant.tenantId}`}
                                onChange={(e) => void handlePlanChange(tenant, e.target.value as TenantPlan)}
                                className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-800 dark:text-slate-200"
                              >
                                <option value="Starter">Starter</option>
                                <option value="Growth">Growth</option>
                                <option value="Enterprise">Enterprise</option>
                              </select>
                            ) : (
                              <StatusIndicator label={tenant.plan} />
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300">{tenant.defaultRegion}</td>
                          <td className="py-3.5 px-4 text-end font-mono tabular-nums">
                            {tenant.monthlyOrderQuota.toLocaleString()}
                          </td>
                          <td className="py-3.5 px-4">
                            <StatusIndicator label={tenant.status} />
                          </td>
                          <td className="py-3.5 px-4 text-end">
                            <div className="inline-flex items-center justify-end gap-2">
                              {canManageTenants && (
                                <button
                                  type="button"
                                  disabled={busyId === tenant.tenantId}
                                  onClick={() => void handleToggleTenantStatus(tenant)}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border text-[11px] font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                                    isSuspended
                                      ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                                  }`}
                                >
                                  {isSuspended ? (
                                    <>
                                      <PlayCircle className="w-3 h-3" />
                                      {lang === 'ar' ? 'تفعيل' : 'Activate'}
                                    </>
                                  ) : (
                                    <>
                                      <PauseCircle className="w-3 h-3" />
                                      {lang === 'ar' ? 'إيقاف' : 'Suspend'}
                                    </>
                                  )}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onInspectTenant(tenant.tenantId)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                                  isActiveWorkspace
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-400 dark:border-emerald-900'
                                    : 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-900'
                                }`}
                              >
                                {lang === 'ar' ? 'دخول / معاينة' : 'Inspect WMS'}
                                <ArrowUpRight className="w-3 h-3" />
                              </button>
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
        </div>
      )}

      {/* TAB 2: SUBSCRIPTIONS, MRR & BILLING DASHBOARD */}
      {activeTab === 'billing' && (
        <BillingDashboard
          lang={lang}
          actorUid={actorUid}
          isSuperAdmin={isSuperAdmin}
          adminRole={adminRole}
          allTenants={allTenants}
          platformInvoices={platformInvoices}
          publicConfig={publicConfig}
          searchQuery={searchQuery}
          onInspectTenant={onInspectTenant}
        />
      )}

      {/* TAB 3: PLATFORM STAFF & EMAIL ACCESS */}
      {activeTab === 'staff' && (
        <div className="space-y-6">
          {isSuperAdmin ? (
            <form
              onSubmit={handleAddStaff}
              className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-md bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
                    <MailPlus className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                      {lang === 'ar' ? 'إضافة إيميل لإدارة المنصة' : 'Add Platform Admin by Email'}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {lang === 'ar'
                        ? 'أضف إيميل Google لأي شريك أو مدير عمليات أو دعم فني؛ يتفعل وصوله تلقائياً عند تسجيل الدخول على بوابة المالك.'
                        : 'Authorize any Google email to co-manage the platform. Access activates automatically on their first Owner Portal sign-in.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCopyOwnerUrl}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0 whitespace-nowrap"
                >
                  {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedLink
                    ? lang === 'ar'
                      ? 'تم نسخ رابط بوابة المالك'
                      : 'Owner URL Copied'
                    : lang === 'ar'
                      ? 'نسخ رابط دخول المالك'
                      : 'Copy Owner Portal Link'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {lang === 'ar' ? 'البريد الإلكتروني (Google Email)' : 'Google Email Address'}
                  </label>
                  <input
                    type="email"
                    required
                    value={staffEmail}
                    onChange={(e) => setStaffEmail(e.target.value)}
                    placeholder="operations@gadolyowms.runasp.net"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {lang === 'ar' ? 'الاسم' : 'Display Name'}
                  </label>
                  <input
                    type="text"
                    required
                    value={staffName}
                    onChange={(e) => setStaffName(e.target.value)}
                    placeholder={lang === 'ar' ? 'أحمد علي' : 'Ahmed Ali'}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {lang === 'ar' ? 'الصلاحية' : 'Platform Role'}
                  </label>
                  <select
                    value={staffRole}
                    onChange={(e) => setStaffRole(e.target.value as PlatformAdminRole)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="super_admin">{roleLabels.super_admin}</option>
                    <option value="operations_admin">{roleLabels.operations_admin}</option>
                    <option value="support_agent">{roleLabels.support_agent}</option>
                  </select>
                </div>
                <div className="sm:col-span-2 flex items-end">
                  <button
                    type="submit"
                    disabled={busyId === 'add_staff'}
                    className="w-full px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    {busyId === 'add_staff'
                      ? lang === 'ar'
                        ? 'جاري الإضافة...'
                        : 'Adding...'
                      : lang === 'ar'
                        ? 'منح صلاحية'
                        : 'Authorize Email'}
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <div className="p-4 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
              {lang === 'ar'
                ? 'إضافة أو إزالة مشرفي المنصة متاحة فقط لمالك المنصة أو أصحاب صلاحية Super Admin.'
                : 'Adding or removing platform admins requires Super Admin privileges.'}
            </div>
          )}

          {/* Authorized Platform Staff Table */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4 text-start">{lang === 'ar' ? 'المشرف / البريد' : 'Admin / Email'}</th>
                    <th className="py-3 px-4 text-start">{lang === 'ar' ? 'الصلاحية' : 'Role'}</th>
                    <th className="py-3 px-4 text-start">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
                    <th className="py-3 px-4 text-start">{lang === 'ar' ? 'أضيف بواسطة' : 'Authorized By'}</th>
                    <th className="py-3 px-4 text-end">{lang === 'ar' ? 'التحكم' : 'Manage'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {/* Primary Platform Owner Row */}
                  <tr className="bg-blue-50/30 dark:bg-blue-950/10">
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        <span>{lang === 'ar' ? 'مالك المنصة الرئيسي' : 'Primary Platform Owner'}</span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">{PLATFORM_ADMIN_EMAIL}</div>
                    </td>
                    <td className="py-3.5 px-4">
                      <StatusIndicator label="super_admin" />
                    </td>
                    <td className="py-3.5 px-4">
                      <StatusIndicator label="active" />
                    </td>
                    <td className="py-3.5 px-4 font-mono text-[11px] text-slate-500">Root Bootstrap</td>
                    <td className="py-3.5 px-4 text-end text-[11px] font-mono text-slate-400">
                      {lang === 'ar' ? 'دائم' : 'Protected'}
                    </td>
                  </tr>

                  {filteredStaff.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 px-4 text-center text-slate-500 dark:text-slate-400">
                        {lang === 'ar'
                          ? 'لم تقم بإضافة إيميلات أخرى لإدارة المنصة بعد. استخدم النموذج بالأعلى لإضافة فريقك.'
                          : 'No additional platform staff emails added yet. Use the form above to authorize team members.'}
                      </td>
                    </tr>
                  ) : (
                    filteredStaff.map((staff) => (
                      <tr key={staff.staffId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">{staff.displayName}</div>
                          <div className="text-[11px] font-mono text-slate-500">{staff.email}</div>
                        </td>
                        <td className="py-3.5 px-4">
                          {isSuperAdmin ? (
                            <select
                              value={staff.role}
                              disabled={busyId === staff.staffId}
                              onChange={(e) =>
                                void handleUpdateStaff(staff, e.target.value as PlatformAdminRole, staff.status)
                              }
                              className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium"
                            >
                              <option value="super_admin">{roleLabels.super_admin}</option>
                              <option value="operations_admin">{roleLabels.operations_admin}</option>
                              <option value="support_agent">{roleLabels.support_agent}</option>
                            </select>
                          ) : (
                            <StatusIndicator label={staff.role} />
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <StatusIndicator label={staff.status} />
                        </td>
                        <td className="py-3.5 px-4 text-[11px] font-mono text-slate-500">{staff.invitedByEmail}</td>
                        <td className="py-3.5 px-4 text-end">
                          {isSuperAdmin && (
                            <div className="inline-flex items-center justify-end gap-2">
                              <button
                                type="button"
                                disabled={busyId === staff.staffId}
                                onClick={() =>
                                  void handleUpdateStaff(
                                    staff,
                                    staff.role,
                                    staff.status === 'revoked' ? (staff.uid ? 'active' : 'pending') : 'revoked'
                                  )
                                }
                                className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                              >
                                {staff.status === 'revoked'
                                  ? lang === 'ar'
                                    ? 'استعادة'
                                    : 'Restore'
                                  : lang === 'ar'
                                    ? 'إلغاء الوصول'
                                    : 'Revoke'}
                              </button>
                              <button
                                type="button"
                                disabled={busyId === staff.staffId}
                                onClick={() => void handleDeleteStaff(staff)}
                                aria-label="Remove platform staff"
                                className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: OWNER PLATFORM SETTINGS (GATEWAYS, DOMAINS, PLANS & ADD-ONS) */}
      {activeTab === 'settings' && (
        <OwnerSettingsPanel
          lang={lang}
          actorUid={actorUid}
          isSuperAdmin={isSuperAdmin}
          publicConfig={publicConfig}
        />
      )}

      {/* TAB 5: DATA USAGE & STORAGE VOLUME (حجم الداتا المستخدمة) */}
      {activeTab === 'storage' && (
        <div className="space-y-6">
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
                <HardDrive className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
                  {isAr ? 'حجم البيانات واستهلاك قاعدة البيانات (Firestore)' : 'Platform Data Usage & Storage Volume'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isAr
                    ? 'مسح حي لعدد المستندات وحجم التخزين الفعلي لكل شركة ومجموعة مقارنة بسعة 1 GiB.'
                    : 'Live document count and UTF-8 footprint scan across all collections and tenant workspaces (vs. 1 GiB Spark quota).'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {storageReport && (
                <button
                  type="button"
                  onClick={handleExportStorageCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  {isAr ? 'تصدير التقرير' : 'Export CSV'}
                </button>
              )}
              <button
                type="button"
                disabled={storageLoading}
                onClick={() => void runStorageScan()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${storageLoading ? 'animate-spin' : ''}`} />
                {storageLoading
                  ? isAr
                    ? 'جاري الفحص...'
                    : 'Scanning...'
                  : isAr
                    ? 'إعادة قياس الحجم'
                    : 'Refresh Scan'}
              </button>
            </div>
          </div>

          {storageReport && (
            <>
              {(() => {
                const quotaPct = Math.min(
                  100,
                  Number(((storageReport.totalEstimatedBytes / storageReport.quotaLimitBytes) * 100).toFixed(3))
                );
                const largestTenant = storageReport.tenants[0];
                return (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {isAr ? 'إجمالي المستندات' : 'Total Stored Documents'}
                      </div>
                      <div className="mt-2 font-display font-bold text-2xl tabular-nums text-slate-900 dark:text-white">
                        {storageReport.totalDocuments.toLocaleString()}
                      </div>
                      <div className="mt-1 text-[11px] font-mono text-slate-500">
                        {storageReport.collections.length} {isAr ? 'مجموعات نشطة' : 'active collections'}
                      </div>
                    </div>

                    <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {isAr ? 'حجم الداتا المستخدمة' : 'Estimated Data Footprint'}
                      </div>
                      <div className="mt-2 font-display font-bold text-2xl tabular-nums text-blue-600 dark:text-blue-400">
                        {formatBytes(storageReport.totalEstimatedBytes)}
                      </div>
                      <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
                        {storageReport.totalEstimatedBytes.toLocaleString()} bytes
                      </div>
                    </div>

                    <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {isAr ? 'نسبة الاستهلاك من 1 GiB' : 'Firestore Quota Utilization'}
                      </div>
                      <div className="mt-2 font-display font-bold text-2xl tabular-nums text-slate-900 dark:text-white">
                        {quotaPct}%
                      </div>
                      <div className="mt-2 h-1.5 rounded bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-blue-600"
                          style={{ width: `${Math.max(2, quotaPct)}%` }}
                        />
                      </div>
                    </div>

                    <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {isAr ? 'أكبر شركة استهلاكاً' : 'Largest Tenant Footprint'}
                      </div>
                      <div className="mt-2 font-display font-bold text-base truncate text-slate-900 dark:text-white">
                        {largestTenant ? largestTenant.tenantName : '—'}
                      </div>
                      <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
                        {largestTenant
                          ? `${formatBytes(largestTenant.estimatedBytes)} · ${largestTenant.totalDocuments} docs`
                          : 'No tenants'}
                      </div>
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Per-Collection Breakdown */}
                <div className="lg:col-span-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <h4 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                      {isAr ? 'توزيع البيانات حسب المجموعة' : 'Storage by Firestore Collection'}
                    </h4>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-start border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          <th className="py-2.5 px-4 text-start">{isAr ? 'المجموعة' : 'Collection'}</th>
                          <th className="py-2.5 px-4 text-end">{isAr ? 'المستندات' : 'Docs'}</th>
                          <th className="py-2.5 px-4 text-end">{isAr ? 'الحجم' : 'Size'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                        {storageReport.collections.map((col) => (
                          <tr key={col.collectionName}>
                            <td className="py-2.5 px-4 font-mono text-slate-800 dark:text-slate-200">
                              {col.collectionName}
                            </td>
                            <td className="py-2.5 px-4 text-end font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              {col.documentCount.toLocaleString()}
                            </td>
                            <td className="py-2.5 px-4 text-end font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                              {formatBytes(col.estimatedBytes)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Per-Tenant Storage Ranking */}
                <div className="lg:col-span-7 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <h4 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                      {isAr ? 'حجم الداتا لكل شركة (Tenant Footprint)' : 'Per-Tenant Data Consumption Ranking'}
                    </h4>
                    <span className="text-[11px] font-mono text-slate-500">
                      {new Date(storageReport.scannedAtIso).toLocaleTimeString()}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-start border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          <th className="py-2.5 px-4 text-start">{isAr ? 'الشركة' : 'Organization'}</th>
                          <th className="py-2.5 px-4 text-start">{isAr ? 'الباقة' : 'Plan'}</th>
                          <th className="py-2.5 px-4 text-end">{isAr ? 'المستندات' : 'Documents'}</th>
                          <th className="py-2.5 px-4 text-end">{isAr ? 'الحجم المقدر' : 'Size'}</th>
                          <th className="py-2.5 px-4 text-end">{isAr ? 'معاينة' : 'Inspect'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                        {storageReport.tenants.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-8 px-4 text-center text-slate-500">
                              {isAr ? 'لا توجد شركات لفحصها حالياً.' : 'No tenant records available to scan.'}
                            </td>
                          </tr>
                        ) : (
                          storageReport.tenants.map((t) => (
                            <tr key={t.tenantId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                              <td className="py-3 px-4">
                                <div className="font-semibold text-slate-900 dark:text-white">{t.tenantName}</div>
                                <div className="text-[11px] font-mono text-slate-500">{t.slug}</div>
                              </td>
                              <td className="py-3 px-4">
                                <StatusIndicator label={t.plan} />
                              </td>
                              <td className="py-3 px-4 text-end font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                {t.totalDocuments.toLocaleString()}
                              </td>
                              <td className="py-3 px-4 text-end font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                                {formatBytes(t.estimatedBytes)}
                              </td>
                              <td className="py-3 px-4 text-end">
                                <button
                                  type="button"
                                  onClick={() => onInspectTenant(t.tenantId)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 text-[11px] font-semibold cursor-pointer"
                                >
                                  {isAr ? 'دخول' : 'Inspect'}
                                  <ArrowUpRight className="w-3 h-3" />
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
