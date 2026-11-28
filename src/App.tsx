import { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { ArrowLeft, Shield } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { InboundReceivingView } from './components/InboundReceivingView';
import { InventoryCatalogView, type InventoryAlertIntent } from './components/InventoryCatalogView';
import { LandingPage } from './components/LandingPage';
import { OrdersFulfillmentView } from './components/OrdersFulfillmentView';
import { OverviewView } from './components/OverviewView';
import { OwnerPortalShell } from './components/OwnerPortalShell';
import { PlatformAdminView } from './components/PlatformAdminView';
import { SettingsView } from './components/SettingsView';
import { Sidebar } from './components/Sidebar';
import { TeamRbacView } from './components/TeamRbacView';
import { TopHeader } from './components/TopHeader';
import { WarehousesView } from './components/WarehousesView';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { getCopy } from './i18n';
import {
  DEFAULT_PUBLIC_CONFIG,
  ensureUserProfile,
  fetchPlatformDirectoryTenants,
  resolvePlatformAdminSession,
  setActiveTenantPreference,
  syncPlatformDirectory,
} from './services/wmsService';
import type {
  AuditLog,
  FulfillmentOrder,
  FulfillmentRule,
  InboundPO,
  InventoryItem,
  Language,
  NavSection,
  PlatformAdminRole,
  PlatformInvoice,
  PlatformPublicConfig,
  PlatformStaff,
  ReturnRequest,
  ShipmentHoldEntry,
  ShipmentManifest,
  StockTransfer,
  SupportTicket,
  Tenant,
  TenantApiKey,
  TenantIntegration,
  TenantInvite,
  TenantMember,
  TenantRole,
  UserProfile,
  UserTenantMembership,
  Warehouse,
  WarehouseBin,
} from './types/wms';

function CloudWmsApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);

  const [adminCheckReady, setAdminCheckReady] = useState(false);
  const [adminSession, setAdminSession] = useState<{
    isPlatformAdmin: boolean;
    isSuperAdmin: boolean;
    isPrimaryOwner: boolean;
    role: PlatformAdminRole | null;
  }>({
    isPlatformAdmin: false,
    isSuperAdmin: false,
    isPrimaryOwner: false,
    role: null,
  });

  const [publicConfig, setPublicConfig] = useState<PlatformPublicConfig>(DEFAULT_PUBLIC_CONFIG);

  const isAdminDomainLocked = useMemo(() => {
    const host = window.location.hostname.toLowerCase();
    const adminTarget = publicConfig.adminDomain.trim().toLowerCase();
    const landingHost = publicConfig.landingDomain.trim().toLowerCase().split('/')[0];
    const appHost = publicConfig.appDomain.trim().toLowerCase().split('/')[0];
    if (host.startsWith('admin.')) return true;
    if (!adminTarget || adminTarget.includes('/')) return false;
    return host === adminTarget && adminTarget !== landingHost && adminTarget !== appHost;
  }, [publicConfig.adminDomain, publicConfig.landingDomain, publicConfig.appDomain]);

  const [portalSurface, setPortalSurfaceState] = useState<'owner' | 'client' | 'landing'>(() => {
    const params = new URLSearchParams(window.location.search);
    const host = window.location.hostname.toLowerCase();
    if (
      host.startsWith('admin.') ||
      window.location.pathname.startsWith('/admin') ||
      params.get('portal') === 'admin'
    ) {
      return 'owner';
    }
    if (
      host.startsWith('app.') ||
      window.location.pathname.startsWith('/app') ||
      params.get('portal') === 'app' ||
      params.get('portal') === 'client'
    ) {
      return 'client';
    }
    return 'landing';
  });

  const setPortalSurface = useCallback(
    (next: 'owner' | 'client' | 'landing') => {
      setPortalSurfaceState(next);
      if (!isAdminDomainLocked) {
        const url = new URL(window.location.href);
        url.searchParams.delete('view');
        if (next === 'owner') {
          url.searchParams.set('portal', 'admin');
        } else if (next === 'client') {
          url.searchParams.set('portal', 'app');
        } else {
          url.searchParams.delete('portal');
        }
        window.history.replaceState({}, '', url.toString());
      }
    },
    [isAdminDomainLocked]
  );

  const lang: Language = 'en';

  const [activeNav, setActiveNav] = useState<NavSection>('overview');
  const [searchQuery, setSearchQuery] = useState('');
  const [inventoryAlertIntent, setInventoryAlertIntent] = useState<InventoryAlertIntent | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showCreateOrJoin, setShowCreateOrJoin] = useState(false);

  const [memberships, setMemberships] = useState<UserTenantMembership[]>([]);
  const [membershipsLoaded, setMembershipsLoaded] = useState(false);
  const [selectedTenantId, setSelectedTenantId] = useState<string | null>(null);
  const [activeTenant, setActiveTenant] = useState<Tenant | null>(null);

  // Live tenant-isolated Firestore collections
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [bins, setBins] = useState<WarehouseBin[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [orders, setOrders] = useState<FulfillmentOrder[]>([]);
  const [inboundPos, setInboundPos] = useState<InboundPO[]>([]);
  const [returnsList, setReturnsList] = useState<ReturnRequest[]>([]);
  const [transfers, setTransfers] = useState<StockTransfer[]>([]);
  const [integrations, setIntegrations] = useState<TenantIntegration[]>([]);
  const [apiKeys, setApiKeys] = useState<TenantApiKey[]>([]);
  const [manifests, setManifests] = useState<ShipmentManifest[]>([]);
  const [holdItems, setHoldItems] = useState<ShipmentHoldEntry[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [automationRules, setAutomationRules] = useState<FulfillmentRule[]>([]);
  const [members, setMembers] = useState<TenantMember[]>([]);
  const [invites, setInvites] = useState<TenantInvite[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [allTenants, setAllTenants] = useState<Tenant[]>([]);
  const [allTenantsLoaded, setAllTenantsLoaded] = useState(false);
  const [platformStaff, setPlatformStaff] = useState<PlatformStaff[]>([]);
  const [platformInvoices, setPlatformInvoices] = useState<PlatformInvoice[]>([]);
  const [adminLandingApplied, setAdminLandingApplied] = useState(false);

  // Capture ?invite=CODE from URL
  const initialInviteCode = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return (params.get('invite') || '').trim().toUpperCase();
  }, []);

  // Follow device dark/light mode preference automatically
  useEffect(() => {
    localStorage.removeItem('gadolyo_lang');
    localStorage.removeItem('gadolyo_theme');
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const syncSystemTheme = () => {
      document.documentElement.classList.toggle('dark', mediaQuery.matches);
    };
    syncSystemTheme();
    mediaQuery.addEventListener('change', syncSystemTheme);
    return () => mediaQuery.removeEventListener('change', syncSystemTheme);
  }, []);

  // 0. Public platform configuration (gateways, custom domains, dynamic plan pricing, banners)
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'platformMeta', 'publicConfig'),
      (snap) => {
        if (snap.exists()) {
          setPublicConfig({ ...DEFAULT_PUBLIC_CONFIG, ...(snap.data() as Partial<PlatformPublicConfig>) });
        } else {
          setPublicConfig(DEFAULT_PUBLIC_CONFIG);
        }
      },
      () => {
        setPublicConfig(DEFAULT_PUBLIC_CONFIG);
      }
    );
    return () => unsub();
  }, []);

  // 1. Firebase Auth & Platform Admin Session listener
  useEffect(() => {
    let active = true;
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      if (!active) return;
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        setAdminCheckReady(false);
        const [profile, resolvedAdmin] = await Promise.all([
          ensureUserProfile(nextUser),
          resolvePlatformAdminSession(nextUser),
        ]);
        if (!active) return;
        setUserProfile(profile);
        setAdminSession(resolvedAdmin);
        setAdminCheckReady(true);
        if (profile.activeTenantId) {
          setSelectedTenantId(profile.activeTenantId);
        }
      } else {
        setUserProfile(null);
        setAdminSession({
          isPlatformAdmin: false,
          isSuperAdmin: false,
          isPrimaryOwner: false,
          role: null,
        });
        setAdminCheckReady(true);
        setMemberships([]);
        setMembershipsLoaded(false);
        setSelectedTenantId(null);
        setActiveTenant(null);
        setAllTenants([]);
        setAllTenantsLoaded(false);
        setPlatformStaff([]);
        setPlatformInvoices([]);
        setReturnsList([]);
        setTransfers([]);
        setIntegrations([]);
        setApiKeys([]);
        setManifests([]);
        setHoldItems([]);
        setSupportTickets([]);
        setAutomationRules([]);
        setAdminLandingApplied(false);
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const { isPlatformAdmin, isSuperAdmin, isPrimaryOwner, role: adminRole } = adminSession;

  // 2. Listen to user's tenant memberships (/users/{uid}/tenants)
  useEffect(() => {
    if (!authReady || !user) return;
    const path = `users/${user.uid}/tenants`;
    const unsub = onSnapshot(
      collection(db, 'users', user.uid, 'tenants'),
      (snap) => {
        const list = snap.docs
          .filter((d) => !d.metadata.hasPendingWrites)
          .map((d) => d.data() as UserTenantMembership);
        setMemberships(list);
        setMembershipsLoaded(!snap.metadata.hasPendingWrites);
        setSelectedTenantId((current) => {
          if (current && (list.some((m) => m.tenantId === current) || isPlatformAdmin)) {
            return current;
          }
          if (userProfile?.activeTenantId && list.some((m) => m.tenantId === userProfile.activeTenantId)) {
            return userProfile.activeTenantId;
          }
          return list[0]?.tenantId || null;
        });
      },
      (error) => handleFirestoreError(error, OperationType.LIST, path)
    );
    return () => unsub();
  }, [authReady, user, userProfile?.activeTenantId, isPlatformAdmin]);

  // 3. Platform Owner & Staff: load all tenants + subscribe to platformStaff
  useEffect(() => {
    if (!authReady || !user || !adminCheckReady || !isPlatformAdmin) {
      setAllTenants([]);
      setAllTenantsLoaded(false);
      setPlatformStaff([]);
      setPlatformInvoices([]);
      setAdminLandingApplied(false);
      return;
    }

    const byCreatedDesc = (a: { createdAt?: { toMillis?: () => number } }, b: { createdAt?: { toMillis?: () => number } }) =>
      (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0);

    const unsubs: (() => void)[] = [];

    if (isPrimaryOwner) {
      unsubs.push(
        onSnapshot(
          collection(db, 'tenants'),
          (snap) => {
            const list = snap.docs.map((d) => d.data() as Tenant).sort(byCreatedDesc);
            setAllTenants(list);
            setAllTenantsLoaded(true);
            setSelectedTenantId((current) => current || list[0]?.tenantId || null);
            void syncPlatformDirectory({
              tenantIds: list.map((t) => t.tenantId),
              actorUid: user.uid,
            });
          },
          (error) => handleFirestoreError(error, OperationType.LIST, 'tenants')
        )
      );

      unsubs.push(
        onSnapshot(
          collection(db, 'platformStaff'),
          (snap) => {
            const staffList = snap.docs.map((d) => d.data() as PlatformStaff).sort(byCreatedDesc);
            setPlatformStaff(staffList);
          },
          (error) => handleFirestoreError(error, OperationType.LIST, 'platformStaff')
        )
      );

      unsubs.push(
        onSnapshot(
          collection(db, 'platformInvoices'),
          (snap) => {
            const invList = snap.docs.map((d) => d.data() as PlatformInvoice).sort(byCreatedDesc);
            setPlatformInvoices(invList);
          },
          (error) => handleFirestoreError(error, OperationType.LIST, 'platformInvoices')
        )
      );
    } else {
      let mounted = true;
      void fetchPlatformDirectoryTenants().then((list) => {
        if (!mounted) return;
        const sorted = [...list].sort(byCreatedDesc);
        setAllTenants(sorted);
        setAllTenantsLoaded(true);
        setSelectedTenantId((current) => current || sorted[0]?.tenantId || null);
      });

      unsubs.push(() => {
        mounted = false;
      });

      unsubs.push(
        onSnapshot(
          query(collection(db, 'platformStaff'), where('invitedByUid', '==', user.uid)),
          (snap) => {
            const staffList = snap.docs.map((d) => d.data() as PlatformStaff).sort(byCreatedDesc);
            setPlatformStaff(staffList);
          },
          () => setPlatformStaff([])
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'platformInvoices'), where('issuedByUid', '==', user.uid)),
          (snap) => {
            const invList = snap.docs.map((d) => d.data() as PlatformInvoice).sort(byCreatedDesc);
            setPlatformInvoices(invList);
          },
          () => setPlatformInvoices([])
        )
      );
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, user, adminCheckReady, isPlatformAdmin, isPrimaryOwner]);

  // If Platform Admin opens the Client WMS route (?portal=app) with no personal workspace, route to Owner Portal
  useEffect(() => {
    if (!isPlatformAdmin || !adminCheckReady || !membershipsLoaded || !allTenantsLoaded || adminLandingApplied) return;
    if (memberships.length === 0 && portalSurface === 'client' && !selectedTenantId) {
      setPortalSurface('owner');
    }
    setAdminLandingApplied(true);
  }, [
    isPlatformAdmin,
    adminCheckReady,
    membershipsLoaded,
    allTenantsLoaded,
    memberships.length,
    selectedTenantId,
    adminLandingApplied,
    portalSurface,
    setPortalSurface,
  ]);

  // 4. Listen to active tenant root document + all tenant-scoped WMS subcollections
  useEffect(() => {
    if (!authReady || !user || !selectedTenantId) {
      setActiveTenant(null);
      setWarehouses([]);
      setBins([]);
      setInventory([]);
      setOrders([]);
      setInboundPos([]);
      setReturnsList([]);
      setTransfers([]);
      setIntegrations([]);
      setApiKeys([]);
      setManifests([]);
      setHoldItems([]);
      setSupportTickets([]);
      setAutomationRules([]);
      setMembers([]);
      setInvites([]);
      setAuditLogs([]);
      return;
    }

    const tid = selectedTenantId;
    const unsubs: (() => void)[] = [];
    const byCreatedDesc = (a: { createdAt?: { toMillis?: () => number } }, b: { createdAt?: { toMillis?: () => number } }) =>
      (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0);

    unsubs.push(
      onSnapshot(
        doc(db, 'tenants', tid),
        (snap) => {
          setActiveTenant(snap.exists() ? (snap.data() as Tenant) : null);
        },
        (error) => handleFirestoreError(error, OperationType.GET, `tenants/${tid}`)
      )
    );

    const isDirectMember = memberships.some((m) => m.tenantId === tid);
    const canListSubcollections = isDirectMember || isPrimaryOwner;

    if (!canListSubcollections) {
      setWarehouses([]);
      setBins([]);
      setInventory([]);
      setOrders([]);
      setInboundPos([]);
      setReturnsList([]);
      setTransfers([]);
      setIntegrations([]);
      setApiKeys([]);
      setManifests([]);
      setHoldItems([]);
      setSupportTickets([]);
      setAutomationRules([]);
      setMembers([]);
      setInvites([]);
      setAuditLogs([]);
      return () => {
        unsubs.forEach((u) => u());
      };
    }

    unsubs.push(
      onSnapshot(
        query(collection(db, 'tenants', tid, 'warehouses'), where('tenantId', '==', tid)),
        (snap) => setWarehouses(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Warehouse, 'id'>) }))),
        (error) => handleFirestoreError(error, OperationType.LIST, `tenants/${tid}/warehouses`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'tenants', tid, 'bins'), where('tenantId', '==', tid)),
        (snap) => setBins(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WarehouseBin, 'id'>) }))),
        (error) => handleFirestoreError(error, OperationType.LIST, `tenants/${tid}/bins`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'tenants', tid, 'inventory'), where('tenantId', '==', tid)),
        (snap) => setInventory(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InventoryItem, 'id'>) }))),
        (error) => handleFirestoreError(error, OperationType.LIST, `tenants/${tid}/inventory`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'tenants', tid, 'orders'), where('tenantId', '==', tid)),
        (snap) =>
          setOrders(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<FulfillmentOrder, 'id'>) }))
              .sort(byCreatedDesc)
          ),
        (error) => handleFirestoreError(error, OperationType.LIST, `tenants/${tid}/orders`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'tenants', tid, 'inboundPos'), where('tenantId', '==', tid)),
        (snap) =>
          setInboundPos(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<InboundPO, 'id'>) }))
              .sort(byCreatedDesc)
          ),
        (error) => handleFirestoreError(error, OperationType.LIST, `tenants/${tid}/inboundPos`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'tenants', tid, 'members'), where('tenantId', '==', tid)),
        (snap) => setMembers(snap.docs.map((d) => d.data() as TenantMember)),
        (error) => handleFirestoreError(error, OperationType.LIST, `tenants/${tid}/members`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'tenants', tid, 'auditLogs'), where('tenantId', '==', tid)),
        (snap) =>
          setAuditLogs(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }))
              .sort(byCreatedDesc)
              .slice(0, 50)
          ),
        (error) => handleFirestoreError(error, OperationType.LIST, `tenants/${tid}/auditLogs`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'tenants', tid, 'returns'), where('tenantId', '==', tid)),
        (snap) =>
          setReturnsList(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<ReturnRequest, 'id'>) }))
              .sort(byCreatedDesc)
          ),
        (error) => handleFirestoreError(error, OperationType.LIST, `tenants/${tid}/returns`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'tenants', tid, 'transfers'), where('tenantId', '==', tid)),
        (snap) =>
          setTransfers(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<StockTransfer, 'id'>) }))
              .sort(byCreatedDesc)
          ),
        (error) => handleFirestoreError(error, OperationType.LIST, `tenants/${tid}/transfers`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'tenants', tid, 'shipmentManifests'), where('tenantId', '==', tid)),
        (snap) =>
          setManifests(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<ShipmentManifest, 'id'>) }))
              .sort(byCreatedDesc)
          ),
        () => setManifests([])
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'tenants', tid, 'holdItems'), where('tenantId', '==', tid)),
        (snap) =>
          setHoldItems(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<ShipmentHoldEntry, 'id'>) }))
              .sort(byCreatedDesc)
          ),
        () => setHoldItems([])
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'tenants', tid, 'supportTickets'), where('tenantId', '==', tid)),
        (snap) =>
          setSupportTickets(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<SupportTicket, 'id'>) }))
              .sort(byCreatedDesc)
          ),
        () => setSupportTickets([])
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'tenants', tid, 'automationRules'), where('tenantId', '==', tid)),
        (snap) =>
          setAutomationRules(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<FulfillmentRule, 'id'>) }))
              .sort(byCreatedDesc)
          ),
        () => setAutomationRules([])
      )
    );

    const directRole = memberships.find((m) => m.tenantId === tid)?.role;
    const isTenantManager = isPrimaryOwner || directRole === 'owner' || directRole === 'manager';
    if (isTenantManager) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'tenants', tid, 'integrations'), where('tenantId', '==', tid)),
          (snap) =>
            setIntegrations(
              snap.docs
                .map((d) => ({ id: d.id, ...(d.data() as Omit<TenantIntegration, 'id'>) }))
                .sort(byCreatedDesc)
            ),
          () => setIntegrations([])
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'tenants', tid, 'apiKeys'), where('tenantId', '==', tid)),
          (snap) =>
            setApiKeys(
              snap.docs
                .map((d) => ({ id: d.id, ...(d.data() as Omit<TenantApiKey, 'id'>) }))
                .sort(byCreatedDesc)
            ),
          () => setApiKeys([])
        )
      );
    } else {
      setIntegrations([]);
      setApiKeys([]);
    }

    const ownerRole = directRole === 'owner';
    const inviteFilterField = isPrimaryOwner
      ? 'tenantId'
      : ownerRole
        ? 'tenantOwnerUid'
        : 'createdByUid';
    const inviteFilterValue = isPrimaryOwner ? tid : user.uid;

    unsubs.push(
      onSnapshot(
        query(collection(db, 'tenantInvites'), where(inviteFilterField, '==', inviteFilterValue)),
        (snap) => {
          const items = snap.docs
            .map((d) => d.data() as TenantInvite)
            .filter((inv) => inv.tenantId === tid);
          setInvites(items);
        },
        () => {
          setInvites([]);
        }
      )
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, user, selectedTenantId, isPrimaryOwner, memberships]);

  const t = getCopy(lang);

  async function handleSelectTenant(tenantId: string) {
    setSelectedTenantId(tenantId);
    setInventoryAlertIntent(null);
    setShowCreateOrJoin(false);
    if (user && memberships.some((m) => m.tenantId === tenantId)) {
      await setActiveTenantPreference(user.uid, tenantId);
    }
  }

  // Loading auth state
  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="text-xs font-mono text-slate-500 dark:text-slate-400">{t.loadingCloud}</div>
      </div>
    );
  }

  // Dedicated Platform Owner Portal (admin.gadolyo.com or ?portal=admin or /admin)
  if (portalSurface === 'owner' && !showCreateOrJoin) {
    return (
      <OwnerPortalShell
        user={user}
        lang={lang}
        isAdminDomainLocked={isAdminDomainLocked}
        adminCheckReady={adminCheckReady}
        isPlatformAdmin={isPlatformAdmin}
        isSuperAdmin={isSuperAdmin}
        adminRole={adminRole}
        allTenants={allTenants}
        platformStaff={platformStaff}
        platformInvoices={platformInvoices}
        publicConfig={publicConfig}
        activeTenantId={activeTenant?.tenantId || null}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onInspectTenant={(tid) => {
          setSelectedTenantId(tid);
          setPortalSurface('client');
          setActiveNav('overview');
        }}
        onCreateTenant={() => setShowCreateOrJoin(true)}
        onSwitchToClientPortal={() => setPortalSurface('client')}
        onOpenLandingPage={
          !isAdminDomainLocked
            ? () => {
                setShowCreateOrJoin(false);
                setPortalSurface('landing');
              }
            : undefined
        }
      />
    );
  }

  // Landing Page + Direct Subscription Checkout (when explicitly viewing landing, signed out, creating/joining workspace, or non-admin without a tenant)
  if (
    portalSurface === 'landing' ||
    !user ||
    showCreateOrJoin ||
    (adminCheckReady && !isPlatformAdmin && membershipsLoaded && memberships.length === 0 && !selectedTenantId)
  ) {
    const canEnterClientPortal = memberships.length > 0 || (isPlatformAdmin && allTenants.length > 0) || Boolean(selectedTenantId);
    return (
      <LandingPage
        user={user}
        lang={lang}
        isPlatformAdmin={isPlatformAdmin}
        hasExistingTenants={canEnterClientPortal}
        publicConfig={publicConfig}
        initialInviteCode={initialInviteCode}
        defaultFocus={showCreateOrJoin ? 'checkout' : initialInviteCode ? 'join' : 'hero'}
        onCheckoutComplete={(tenantId) => {
          setSelectedTenantId(tenantId);
          setShowCreateOrJoin(false);
          setPortalSurface('client');
          setActiveNav('overview');
        }}
        onJoinSuccess={(tenantId) => {
          setSelectedTenantId(tenantId);
          setShowCreateOrJoin(false);
          setPortalSurface('client');
          setActiveNav('overview');
        }}
        onOpenClientPortal={
          canEnterClientPortal
            ? () => {
                setShowCreateOrJoin(false);
                setPortalSurface('client');
              }
            : undefined
        }
        onClientLogin={() => {
          setShowCreateOrJoin(false);
          setPortalSurface('client');
        }}
        onOpenAdminDashboard={() => {
          setShowCreateOrJoin(false);
          setPortalSurface('owner');
        }}
        onCancel={
          showCreateOrJoin && (memberships.length > 0 || isPlatformAdmin)
            ? () => {
                setShowCreateOrJoin(false);
                if (isPlatformAdmin && memberships.length === 0 && !selectedTenantId) {
                  setPortalSurface('owner');
                }
              }
            : undefined
        }
      />
    );
  }

  // If Platform Admin is on client surface with zero tenants provisioned, route cleanly to Owner Portal
  if (!activeTenant && isPlatformAdmin && allTenantsLoaded && allTenants.length === 0) {
    return (
      <OwnerPortalShell
        user={user}
        lang={lang}
        isAdminDomainLocked={isAdminDomainLocked}
        adminCheckReady={adminCheckReady}
        isPlatformAdmin={isPlatformAdmin}
        isSuperAdmin={isSuperAdmin}
        adminRole={adminRole}
        allTenants={allTenants}
        platformStaff={platformStaff}
        platformInvoices={platformInvoices}
        publicConfig={publicConfig}
        activeTenantId={null}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onInspectTenant={(tid) => {
          setSelectedTenantId(tid);
          setPortalSurface('client');
          setActiveNav('overview');
        }}
        onCreateTenant={() => setShowCreateOrJoin(true)}
        onSwitchToClientPortal={() => setPortalSurface('client')}
        onOpenLandingPage={
          !isAdminDomainLocked
            ? () => {
                setShowCreateOrJoin(false);
                setPortalSurface('landing');
              }
            : undefined
        }
      />
    );
  }

  // Wait for tenant load
  if (!activeTenant || !adminCheckReady) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="text-xs font-mono text-slate-500 dark:text-slate-400">{t.loadingCloud}</div>
      </div>
    );
  }

  const currentMember = members.find((m) => m.uid === user.uid);
  const currentMembership = memberships.find((m) => m.tenantId === activeTenant.tenantId);
  const activeRole: TenantRole | null =
    currentMember?.role || currentMembership?.role || (isPlatformAdmin ? 'owner' : null);

  const canOperate = isPlatformAdmin || activeRole === 'owner' || activeRole === 'manager' || activeRole === 'operator';
  const canManage = isPlatformAdmin || activeRole === 'owner' || activeRole === 'manager';
  const canOwn = isPlatformAdmin || activeRole === 'owner';
  const actorName = user.displayName || user.email?.split('@')[0] || 'Operator';

  // Combine memberships with platform admin inspected tenants for switcher
  const switcherTenants: UserTenantMembership[] =
    isPlatformAdmin && allTenants.length > 0
      ? allTenants.map((item) => {
          const ownMembership = memberships.find((m) => m.tenantId === item.tenantId);
          return (
            ownMembership || {
              tenantId: item.tenantId,
              tenantName: item.name,
              slug: item.slug,
              role: 'owner',
              status: 'active',
              joinedAt: item.createdAt,
              updatedAt: item.updatedAt,
            }
          );
        })
      : memberships;

  function handleSelectNav(next: NavSection) {
    if (next === 'platform-admin') {
      setPortalSurface('owner');
      return;
    }
    setInventoryAlertIntent(null);
    setActiveNav(next);
  }

  return (
    <div
      dir="ltr"
      className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex"
    >
      <Sidebar
        lang={lang}
        activeNav={activeNav}
        onSelectNav={handleSelectNav}
        tenants={switcherTenants}
        activeTenant={activeTenant}
        onSelectTenant={(tid) => void handleSelectTenant(tid)}
        onOpenNewTenant={() => setShowCreateOrJoin(true)}
        isPlatformAdmin={isPlatformAdmin}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopHeader
          user={user}
          lang={lang}
          activeNav={activeNav}
          activeTenant={activeTenant}
          activeRole={activeRole}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        {isPlatformAdmin && (
          <div className="px-4 sm:px-6 py-2 bg-blue-50 dark:bg-blue-950/40 border-b border-blue-200 dark:border-blue-900 flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-blue-800 dark:text-blue-300 min-w-0">
              <Shield className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate font-medium">
                {`Platform Owner Inspection Mode — Viewing tenant: ${activeTenant.name}`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setPortalSurface('owner')}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-semibold whitespace-nowrap cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3 h-3" />
              Back to Owner Portal
            </button>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
          {activeNav === 'overview' && (
            <OverviewView
              key={activeTenant.tenantId}
              lang={lang}
              tenant={activeTenant}
              warehouses={warehouses}
              inventory={inventory}
              orders={orders}
              inboundPos={inboundPos}
              auditLogs={auditLogs}
              onNavigate={handleSelectNav}
              onInspectLowStock={(sku) => {
                setSearchQuery('');
                setInventoryAlertIntent({ filter: 'warnings', sku, nonce: Date.now() });
                setActiveNav('inventory');
              }}
            />
          )}

          {(activeNav === 'orders' || activeNav === 'shipments' || activeNav === 'support') && (
            <OrdersFulfillmentView
              key={`${activeTenant.tenantId}-${activeNav}`}
              lang={lang}
              tenantId={activeTenant.tenantId}
              tenantName={activeTenant.name}
              actorUid={user.uid}
              actorName={actorName}
              role={activeRole || 'viewer'}
              canOperate={canOperate}
              canDelete={canOwn}
              orders={orders}
              warehouses={warehouses}
              inventory={inventory}
              returnsList={returnsList}
              manifests={manifests}
              holdItems={holdItems}
              supportTickets={supportTickets}
              automationRules={automationRules}
              searchQuery={searchQuery}
              initialSubView={
                activeNav === 'shipments'
                  ? 'shipments'
                  : activeNav === 'support'
                    ? 'support'
                    : 'orders'
              }
            />
          )}

          {activeNav === 'inventory' && (
            <InventoryCatalogView
              key={activeTenant.tenantId}
              lang={lang}
              tenantId={activeTenant.tenantId}
              tenantName={activeTenant.name}
              actorUid={user.uid}
              actorName={actorName}
              canOperate={canOperate}
              canManage={canManage}
              inventory={inventory}
              warehouses={warehouses}
              auditLogs={auditLogs}
              searchQuery={searchQuery}
              alertIntent={inventoryAlertIntent}
            />
          )}

          {activeNav === 'warehouses' && (
            <WarehousesView
              key={activeTenant.tenantId}
              lang={lang}
              tenantId={activeTenant.tenantId}
              actorUid={user.uid}
              actorName={actorName}
              canOperate={canOperate}
              canManage={canManage}
              warehouses={warehouses}
              bins={bins}
              inventory={inventory}
              transfers={transfers}
              searchQuery={searchQuery}
            />
          )}

          {activeNav === 'inbound' && (
            <InboundReceivingView
              key={activeTenant.tenantId}
              lang={lang}
              tenantId={activeTenant.tenantId}
              actorUid={user.uid}
              actorName={actorName}
              canOperate={canOperate}
              canManage={canManage}
              inboundPos={inboundPos}
              warehouses={warehouses}
              inventory={inventory}
              bins={bins}
              searchQuery={searchQuery}
            />
          )}

          {activeNav === 'team' && (
            <TeamRbacView
              key={activeTenant.tenantId}
              lang={lang}
              tenant={activeTenant}
              currentUid={user.uid}
              currentName={actorName}
              canManage={canManage}
              canOwn={canOwn}
              members={members}
              invites={invites}
            />
          )}

          {activeNav === 'settings' && (
            <SettingsView
              key={activeTenant.tenantId}
              lang={lang}
              tenant={activeTenant}
              actorUid={user.uid}
              actorName={actorName}
              canOwn={canOwn}
              canManage={canManage}
              auditLogs={auditLogs}
              integrations={integrations}
              apiKeys={apiKeys}
              warehouses={warehouses}
              inventory={inventory}
              publicConfig={publicConfig}
            />
          )}

          {activeNav === 'platform-admin' && isPlatformAdmin && adminRole && (
            <PlatformAdminView
              lang={lang}
              actorUid={user.uid}
              actorEmail={user.email || ''}
              isSuperAdmin={isSuperAdmin}
              adminRole={adminRole}
              allTenants={allTenants}
              platformStaff={platformStaff}
              platformInvoices={platformInvoices}
              publicConfig={publicConfig}
              activeTenantId={activeTenant.tenantId}
              searchQuery={searchQuery}
              onInspectTenant={(tid) => {
                setSelectedTenantId(tid);
                setActiveNav('overview');
              }}
              onCreateTenant={() => setShowCreateOrJoin(true)}
            />
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <CloudWmsApp />
    </ErrorBoundary>
  );
}
