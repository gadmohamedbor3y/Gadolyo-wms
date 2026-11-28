import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, PLATFORM_ADMIN_EMAIL } from '../firebase';
import {
  BLUEPRINT_LIMITS,
  PLAN_MONTHLY_PRICE_USD,
  type AdminGrant,
  type AuditEntityType,
  type AuditLog,
  type BinStatus,
  type BinType,
  type CollectionStorageMetric,
  type GatewayCode,
  type InboundStatus,
  type IntegrationProvider,
  type InventoryItem,
  type InviteRole,
  type InvoiceStatus,
  type MemberStatus,
  type OrderChannel,
  type OrderLineItem,
  type OrderPriority,
  type OrderStage,
  type PaymentMethodType,
  type PlatformAdminRole,
  type PlatformCurrency,
  type PlatformDataUsageReport,
  type PlatformDirectory,
  type PlatformGatewaySettings,
  type PlatformInvoice,
  type PlatformPublicConfig,
  type PlatformStaff,
  type PlatformStaffStatus,
  type ReturnCondition,
  type ReturnStatus,
  type Tenant,
  type TenantIntegration,
  type TenantInvite,
  type TenantPlan,
  type TenantRole,
  type TenantStorageBreakdown,
  type UserProfile,
  type Warehouse,
  type WarehouseBin,
  type WarehouseStatus,
} from '../types/wms';

export const DEFAULT_PUBLIC_CONFIG: PlatformPublicConfig = {
  appDomain: 'gadolyowms.runasp.net',
  adminDomain: 'gadolyowms.runasp.net/admin',
  landingDomain: 'gadolyowms.runasp.net',
  supportEmail: 'support@gadolyowms.runasp.net',
  defaultCurrency: 'USD',
  allowSelfSignup: true,
  maintenanceMode: false,
  announcementText: '',
  starterPriceUsd: 149,
  growthPriceUsd: 499,
  enterprisePriceUsd: 1499,
  starterQuota: 2500,
  growthQuota: 25000,
  enterpriseQuota: 250000,
  enabledGateways: ['Stripe', 'Paymob', 'Tap', 'Invoice'],
  customAddons: ['24/7 Priority SLA Support', 'Dedicated Account Onboarding'],
  updatedByUid: 'system',
};

export const DEFAULT_GATEWAY_SETTINGS: PlatformGatewaySettings = {
  stripeEnabled: true,
  stripeMode: 'test',
  stripePublishableKey: 'pk_test_gadolyo_platform',
  stripeSecretMasked: 'sk_test_••••••••••••4242',
  paymobEnabled: true,
  paymobMode: 'test',
  paymobIntegrationId: '4491020',
  paymobIframeId: '820411',
  paymobApiKeyMasked: 'ZXlK••••••••••••9912',
  tapEnabled: true,
  tapPublishableKey: 'pk_test_tap_gadolyo',
  bankTransferEnabled: true,
  bankTransferInstructions: 'Bank Wire / IBAN settlement within 14 days (Net-14). Reference your INV number.',
  updatedByUid: 'system',
};

function clip(value: string, maxLength: number): string {
  return value.trim().slice(0, maxLength);
}

function makeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${rand}`;
}

export function sanitizeSlug(input: string, fallbackId: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, BLUEPRINT_LIMITS.maxSlugLength);
  if (cleaned.length >= 2 && BLUEPRINT_LIMITS.slugPattern.test(cleaned)) {
    return cleaned;
  }
  return `org-${fallbackId.toLowerCase().replace(/[^a-z0-9]/g, '').slice(-8) || 'wms'}`;
}

function makeInviteCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let token = 'GAD-';
  for (let i = 0; i < 6; i += 1) {
    token += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return token;
}

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const path = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  let snap;
  try {
    snap = await getDoc(userRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!snap.exists()) {
    const displayName = clip(user.displayName || user.email?.split('@')[0] || 'Operator', BLUEPRINT_LIMITS.maxDisplayNameLength);
    const email = clip(user.email || `${user.uid}@user.local`, BLUEPRINT_LIMITS.maxEmailLength);
    const payload: Record<string, unknown> = {
      uid: user.uid,
      displayName,
      email,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (user.photoURL && user.photoURL.length <= BLUEPRINT_LIMITS.maxPhotoUrlLength) {
      payload.photoURL = user.photoURL;
    }

    try {
      await setDoc(userRef, payload);
      const createdSnap = await getDoc(userRef);
      return createdSnap.data() as UserProfile;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  return snap.data() as UserProfile;
}

export async function setActiveTenantPreference(uid: string, tenantId: string): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      activeTenantId: clip(tenantId, BLUEPRINT_LIMITS.maxIdLength),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function completeLandingSubscriptionCheckout(params: {
  user: User;
  organizationName: string;
  slugInput?: string;
  billingEmail: string;
  plan: TenantPlan;
  defaultRegion: string;
  paymentMethod: PaymentMethodType;
  seedDemoData?: boolean;
}): Promise<{
  tenantId: string;
  invoiceId: string;
  invoiceNumber: string;
  amountUsd: number;
  status: InvoiceStatus;
}> {
  const { user, organizationName, slugInput, billingEmail, plan, defaultRegion, paymentMethod } = params;
  await ensureUserProfile(user);

  // Sync live pricing & quotas from platformMeta/publicConfig so amountUsd matches Firestore rules
  let liveConfig = DEFAULT_PUBLIC_CONFIG;
  try {
    const cfgSnap = await getDoc(doc(db, 'platformMeta', 'publicConfig'));
    if (cfgSnap.exists()) {
      liveConfig = cfgSnap.data() as PlatformPublicConfig;
    }
  } catch {
    // Use defaults if publicConfig hasn't been created yet
  }

  const tenantId = makeId('tnt');
  const invoiceId = makeId('inv');
  const now = new Date();
  const billingPeriod = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const periodDigits = billingPeriod.replace(/[^0-9]/g, '');
  const invoiceNumber = clip(
    `INV-${periodDigits}-${Math.floor(1000 + Math.random() * 8999)}`,
    BLUEPRINT_LIMITS.maxInvoiceNumberLength
  );
  const isDeferredInvoice = paymentMethod === 'Invoice Request';
  const due = new Date(now);
  due.setDate(due.getDate() + (isDeferredInvoice ? 14 : 0));
  const dueDate = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`;

  const safeName = clip(organizationName || 'Gadolyo Organization', BLUEPRINT_LIMITS.maxTenantNameLength);
  const safeSlug = sanitizeSlug(slugInput || safeName, tenantId);
  const safeRegion = clip(defaultRegion || 'Egypt & MENA', BLUEPRINT_LIMITS.maxRegionLength);
  const displayName = clip(user.displayName || user.email?.split('@')[0] || 'Owner', BLUEPRINT_LIMITS.maxDisplayNameLength);
  const authEmail = clip(user.email || `${user.uid}@user.local`, BLUEPRINT_LIMITS.maxEmailLength);
  const safeBillingEmail = clip(
    (billingEmail || authEmail).trim().toLowerCase(),
    BLUEPRINT_LIMITS.maxEmailLength
  );
  const quotaByPlan: Record<TenantPlan, number> = {
    Starter: Number(liveConfig.starterQuota) || 2500,
    Growth: Number(liveConfig.growthQuota) || 25000,
    Enterprise: Number(liveConfig.enterpriseQuota) || 250000,
  };
  const priceByPlan: Record<TenantPlan, number> = {
    Starter: Number.isFinite(liveConfig.starterPriceUsd) ? liveConfig.starterPriceUsd : PLAN_MONTHLY_PRICE_USD.Starter,
    Growth: Number.isFinite(liveConfig.growthPriceUsd) ? liveConfig.growthPriceUsd : PLAN_MONTHLY_PRICE_USD.Growth,
    Enterprise: Number.isFinite(liveConfig.enterprisePriceUsd)
      ? liveConfig.enterprisePriceUsd
      : PLAN_MONTHLY_PRICE_USD.Enterprise,
  };
  const amountUsd = priceByPlan[plan];
  const invoiceStatus: InvoiceStatus = isDeferredInvoice ? 'Pending' : 'Paid';

  const batch1 = writeBatch(db);
  batch1.set(doc(db, 'tenants', tenantId), {
    tenantId,
    name: safeName,
    slug: safeSlug,
    plan,
    status: 'Active',
    ownerUid: user.uid,
    defaultRegion: safeRegion,
    monthlyOrderQuota: quotaByPlan[plan],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch1.set(doc(db, 'tenants', tenantId, 'members', user.uid), {
    uid: user.uid,
    tenantId,
    displayName,
    email: authEmail,
    role: 'owner',
    status: 'active',
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch1.set(doc(db, 'users', user.uid, 'tenants', tenantId), {
    tenantId,
    tenantName: safeName,
    slug: safeSlug,
    role: 'owner',
    status: 'active',
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch1.update(doc(db, 'users', user.uid), {
    activeTenantId: tenantId,
    updatedAt: serverTimestamp(),
  });

  const invoicePayload: Record<string, unknown> = {
    invoiceId,
    invoiceNumber,
    tenantId,
    tenantName: safeName,
    tenantOwnerUid: user.uid,
    plan,
    billingPeriod,
    amountUsd,
    status: invoiceStatus,
    dueDate,
    issuedByUid: user.uid,
    billingEmail: safeBillingEmail,
    paymentMethod,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (invoiceStatus === 'Paid') {
    invoicePayload.paidAt = serverTimestamp();
  }
  batch1.set(doc(db, 'platformInvoices', invoiceId), invoicePayload);

  try {
    await batch1.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `platformInvoices/${invoiceId}`);
  }

  if (params.seedDemoData ?? true) {
    const wh1Id = 'wh_cairo1';
    const batch2 = writeBatch(db);
    batch2.set(doc(db, 'tenants', tenantId, 'warehouses', wh1Id), {
      tenantId,
      code: 'MENA-HUB-1',
      name: `${safeName} Central Fulfillment Hub`,
      region: safeRegion,
      address: 'Logistics Zone A, Gate 4',
      cutoffTime: '17:00 UTC',
      totalCapacity: 15000,
      occupiedUnits: 3200,
      activeZones: 4,
      status: 'Online' as WarehouseStatus,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch2.set(doc(db, 'tenants', tenantId, 'auditLogs', makeId('log')), {
      tenantId,
      actorUid: user.uid,
      actorName: displayName,
      actionType: 'SUBSCRIPTION_CHECKOUT',
      entityType: 'Tenant',
      entityLabel: safeName,
      details: `Completed ${plan} subscription checkout ($${amountUsd}/mo, ${paymentMethod}) billed to ${safeBillingEmail} (${invoiceNumber}).`,
      createdAt: serverTimestamp(),
    });
    try {
      await batch2.commit();
    } catch {
      // Non-fatal demo node seed
    }
  }

  return {
    tenantId,
    invoiceId,
    invoiceNumber,
    amountUsd,
    status: invoiceStatus,
  };
}

export async function createTenantWorkspace(params: {
  user: User;
  name: string;
  slugInput: string;
  plan: TenantPlan;
  defaultRegion: string;
  seedDemoData: boolean;
}): Promise<string> {
  const { user, name, slugInput, plan, defaultRegion, seedDemoData } = params;
  await ensureUserProfile(user);
  const tenantId = makeId('tnt');
  const safeName = clip(name || 'Gadolyo Organization', BLUEPRINT_LIMITS.maxTenantNameLength);
  const safeSlug = sanitizeSlug(slugInput || safeName, tenantId);
  const safeRegion = clip(defaultRegion || 'North America & EMEA', BLUEPRINT_LIMITS.maxRegionLength);
  const displayName = clip(user.displayName || user.email?.split('@')[0] || 'Owner', BLUEPRINT_LIMITS.maxDisplayNameLength);
  const email = clip(user.email || `${user.uid}@user.local`, BLUEPRINT_LIMITS.maxEmailLength);
  const quotaByPlan: Record<TenantPlan, number> = {
    Starter: 2500,
    Growth: 25000,
    Enterprise: 250000,
  };

  // Batch 1: Atomically create Tenant + Owner Membership + User Membership Index + Active Tenant Pointer
  const batch1 = writeBatch(db);
  batch1.set(doc(db, 'tenants', tenantId), {
    tenantId,
    name: safeName,
    slug: safeSlug,
    plan,
    status: 'Active',
    ownerUid: user.uid,
    defaultRegion: safeRegion,
    monthlyOrderQuota: quotaByPlan[plan],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch1.set(doc(db, 'tenants', tenantId, 'members', user.uid), {
    uid: user.uid,
    tenantId,
    displayName,
    email,
    role: 'owner',
    status: 'active',
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch1.set(doc(db, 'users', user.uid, 'tenants', tenantId), {
    tenantId,
    tenantName: safeName,
    slug: safeSlug,
    role: 'owner',
    status: 'active',
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch1.update(doc(db, 'users', user.uid), {
    activeTenantId: tenantId,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch1.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `tenants/${tenantId}`);
  }

  // Batch 2: Seed starter Cloud WMS warehouses, bins, SKUs, orders, inbound POs, and initial audit log
  if (seedDemoData) {
    const wh1Id = 'wh_useast1';
    const wh2Id = 'wh_eucent1';
    const batch2 = writeBatch(db);

    batch2.set(doc(db, 'tenants', tenantId, 'warehouses', wh1Id), {
      tenantId,
      code: 'US-EAST-1',
      name: 'Newark Port Fulfillment Hub',
      region: 'US East Coast',
      address: '450 Corbin St, Newark, NJ 07114',
      cutoffTime: '17:00 EST',
      totalCapacity: 24000,
      occupiedUnits: 16420,
      activeZones: 6,
      status: 'Online',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch2.set(doc(db, 'tenants', tenantId, 'warehouses', wh2Id), {
      tenantId,
      code: 'EU-CENT-1',
      name: 'Rotterdam Euro-Gate Hub',
      region: 'Western Europe',
      address: 'Maasvlakte Plaza 12, 3199 DB Rotterdam',
      cutoffTime: '16:30 CET',
      totalCapacity: 18000,
      occupiedUnits: 9850,
      activeZones: 4,
      status: 'Online',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const starterBins = [
      { id: 'bin_a01', warehouseId: wh1Id, warehouseCode: 'US-EAST-1', zone: 'Zone A', aisle: 'A-01', binCode: 'A-01-R04', binType: 'Shelf', maxUnits: 800, currentUnits: 540, primarySku: 'GAD-AUD-101', status: 'Occupied' },
      { id: 'bin_a02', warehouseId: wh1Id, warehouseCode: 'US-EAST-1', zone: 'Zone A', aisle: 'A-02', binCode: 'A-02-R08', binType: 'Shelf', maxUnits: 600, currentUnits: 410, primarySku: 'GAD-PER-204', status: 'Occupied' },
      { id: 'bin_b01', warehouseId: wh1Id, warehouseCode: 'US-EAST-1', zone: 'Zone B', aisle: 'B-04', binCode: 'B-04-P02', binType: 'Pallet', maxUnits: 1200, currentUnits: 320, primarySku: 'GAD-HOM-309', status: 'Occupied' },
      { id: 'bin_c01', warehouseId: wh2Id, warehouseCode: 'EU-CENT-1', zone: 'Zone C', aisle: 'C-01', binCode: 'C-01-S11', binType: 'Bulk', maxUnits: 1000, currentUnits: 685, primarySku: 'GAD-TRV-412', status: 'Occupied' },
      { id: 'bin_c02', warehouseId: wh2Id, warehouseCode: 'EU-CENT-1', zone: 'Zone C', aisle: 'C-03', binCode: 'C-03-S02', binType: 'Cold', maxUnits: 500, currentUnits: 0, primarySku: '', status: 'Available' },
    ];
    for (const b of starterBins) {
      batch2.set(doc(db, 'tenants', tenantId, 'bins', b.id), {
        tenantId,
        warehouseId: b.warehouseId,
        warehouseCode: b.warehouseCode,
        zone: b.zone,
        aisle: b.aisle,
        binCode: b.binCode,
        binType: b.binType,
        maxUnits: b.maxUnits,
        currentUnits: b.currentUnits,
        primarySku: b.primarySku,
        status: b.status,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const starterSkus = [
      {
        id: 'sku_aud101',
        sku: 'GAD-AUD-101',
        title: 'Studio ANC Wireless Headphones',
        barcode: '890124001018',
        category: 'Audio Electronics',
        imageUrl: '/src/assets/images/product_wireless_headphones_1795631243329.jpg',
        warehouseId: wh1Id,
        warehouseCode: 'US-EAST-1',
        primaryBin: 'A-01-R04',
        unitCost: 68.5,
        unitPrice: 189.0,
        weightLbs: 1.4,
        onHand: 540,
        reserved: 64,
        reorderPoint: 120,
      },
      {
        id: 'sku_per204',
        sku: 'GAD-PER-204',
        title: 'Tactile Aluminum Mechanical Keyboard',
        barcode: '890124002046',
        category: 'Peripherals',
        imageUrl: '/src/assets/images/product_mechanical_keyboard_1795631244026.jpg',
        warehouseId: wh1Id,
        warehouseCode: 'US-EAST-1',
        primaryBin: 'A-02-R08',
        unitCost: 44.0,
        unitPrice: 139.0,
        weightLbs: 2.3,
        onHand: 410,
        reserved: 42,
        reorderPoint: 100,
      },
      {
        id: 'sku_hom309',
        sku: 'GAD-HOM-309',
        title: 'Matte Ceramic Gooseneck Kettle',
        barcode: '890124003098',
        category: 'Home Hardware',
        imageUrl: '/src/assets/images/product_ceramic_kettle_1795631243496.jpg',
        warehouseId: wh1Id,
        warehouseCode: 'US-EAST-1',
        primaryBin: 'B-04-P02',
        unitCost: 29.0,
        unitPrice: 94.0,
        weightLbs: 3.1,
        onHand: 78,
        reserved: 18,
        reorderPoint: 90,
      },
      {
        id: 'sku_trv412',
        sku: 'GAD-TRV-412',
        title: 'Full-Grain Leather Weekender Duffel',
        barcode: '890124004125',
        category: 'Travel Gear',
        imageUrl: '/src/assets/images/product_leather_duffel_1795631244255.jpg',
        warehouseId: wh2Id,
        warehouseCode: 'EU-CENT-1',
        primaryBin: 'C-01-S11',
        unitCost: 82.0,
        unitPrice: 245.0,
        weightLbs: 4.6,
        onHand: 685,
        reserved: 25,
        reorderPoint: 80,
      },
    ];
    for (const s of starterSkus) {
      batch2.set(doc(db, 'tenants', tenantId, 'inventory', s.id), {
        tenantId,
        sku: s.sku,
        title: s.title,
        barcode: s.barcode,
        category: s.category,
        imageUrl: s.imageUrl,
        warehouseId: s.warehouseId,
        warehouseCode: s.warehouseCode,
        primaryBin: s.primaryBin,
        unitCost: s.unitCost,
        unitPrice: s.unitPrice,
        weightLbs: s.weightLbs,
        onHand: s.onHand,
        reserved: s.reserved,
        reorderPoint: s.reorderPoint,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const starterOrders = [
      {
        id: 'ord_9041',
        orderNumber: 'ORD-9041',
        customerName: 'Nordic Retail Group',
        shippingCity: 'Stockholm',
        shippingCountry: 'Sweden',
        channel: 'B2B EDI',
        warehouseId: wh2Id,
        warehouseCode: 'EU-CENT-1',
        stage: 'Unallocated',
        priority: 'SLA Critical',
        carrier: 'DHL Express',
        trackingNumber: '',
        itemsSummary: '18x GAD-TRV-412',
        totalUnits: 18,
        totalValue: 4410,
      },
      {
        id: 'ord_9042',
        orderNumber: 'ORD-9042',
        customerName: 'Amina Al-Mansoor',
        shippingCity: 'Dubai',
        shippingCountry: 'UAE',
        channel: 'Shopify',
        warehouseId: wh1Id,
        warehouseCode: 'US-EAST-1',
        stage: 'Picking',
        priority: 'Express',
        carrier: 'FedEx Priority',
        trackingNumber: '',
        itemsSummary: '2x GAD-AUD-101, 1x GAD-PER-204',
        totalUnits: 3,
        totalValue: 517,
      },
      {
        id: 'ord_9043',
        orderNumber: 'ORD-9043',
        customerName: 'Liam Gallagher',
        shippingCity: 'Boston',
        shippingCountry: 'USA',
        channel: 'Amazon',
        warehouseId: wh1Id,
        warehouseCode: 'US-EAST-1',
        stage: 'Packed',
        priority: 'Standard',
        carrier: 'UPS Ground',
        trackingNumber: '1Z999AA101928374',
        itemsSummary: '1x GAD-HOM-309',
        totalUnits: 1,
        totalValue: 94,
      },
      {
        id: 'ord_9044',
        orderNumber: 'ORD-9044',
        customerName: 'Kaito Tanaka',
        shippingCity: 'London',
        shippingCountry: 'UK',
        channel: 'API Webhook',
        warehouseId: wh2Id,
        warehouseCode: 'EU-CENT-1',
        stage: 'Shipped',
        priority: 'Express',
        carrier: 'DHL Parcel',
        trackingNumber: 'DHL-8840192844',
        itemsSummary: '4x GAD-TRV-412',
        totalUnits: 4,
        totalValue: 980,
      },
    ];
    for (const o of starterOrders) {
      batch2.set(doc(db, 'tenants', tenantId, 'orders', o.id), {
        tenantId,
        orderNumber: o.orderNumber,
        customerName: o.customerName,
        shippingCity: o.shippingCity,
        shippingCountry: o.shippingCountry,
        channel: o.channel,
        warehouseId: o.warehouseId,
        warehouseCode: o.warehouseCode,
        stage: o.stage,
        priority: o.priority,
        carrier: o.carrier,
        trackingNumber: o.trackingNumber,
        itemsSummary: o.itemsSummary,
        totalUnits: o.totalUnits,
        totalValue: o.totalValue,
        createdByUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const starterPos = [
      {
        id: 'po_7102',
        poNumber: 'ASN-7102',
        supplierName: 'Shenzhen Acoustics Precision Ltd.',
        warehouseId: wh1Id,
        warehouseCode: 'US-EAST-1',
        expectedDate: '2026-11-28',
        itemsSummary: '300x GAD-AUD-101, 200x GAD-PER-204',
        totalUnits: 500,
        receivedUnits: 210,
        status: 'Receiving',
      },
      {
        id: 'po_7103',
        poNumber: 'ASN-7103',
        supplierName: 'Kyoto Ceramic Foundry',
        warehouseId: wh1Id,
        warehouseCode: 'US-EAST-1',
        expectedDate: '2026-12-02',
        itemsSummary: '250x GAD-HOM-309',
        totalUnits: 250,
        receivedUnits: 0,
        status: 'Expected',
      },
      {
        id: 'po_7101',
        poNumber: 'ASN-7101',
        supplierName: 'Milano Tannery Craft',
        warehouseId: wh2Id,
        warehouseCode: 'EU-CENT-1',
        expectedDate: '2026-11-21',
        itemsSummary: '180x GAD-TRV-412',
        totalUnits: 180,
        receivedUnits: 180,
        status: 'Completed',
      },
    ];
    for (const po of starterPos) {
      batch2.set(doc(db, 'tenants', tenantId, 'inboundPos', po.id), {
        tenantId,
        poNumber: po.poNumber,
        supplierName: po.supplierName,
        warehouseId: po.warehouseId,
        warehouseCode: po.warehouseCode,
        expectedDate: po.expectedDate,
        itemsSummary: po.itemsSummary,
        totalUnits: po.totalUnits,
        receivedUnits: po.receivedUnits,
        status: po.status,
        createdByUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch2.set(doc(db, 'tenants', tenantId, 'auditLogs', makeId('log')), {
      tenantId,
      actorUid: user.uid,
      actorName: displayName,
      actionType: 'WORKSPACE_PROVISIONED',
      entityType: 'Tenant',
      entityLabel: safeName,
      details: `Provisioned isolated Cloud WMS workspace (${plan}) with starter warehouses, bins, SKUs, and fulfillment orders.`,
      createdAt: serverTimestamp(),
    });

    try {
      await batch2.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `tenants/${tenantId}/seed`);
    }
  }

  return tenantId;
}

export async function createTenantInvite(params: {
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  tenantOwnerUid: string;
  role: InviteRole;
  createdByUid: string;
}): Promise<string> {
  const inviteCode = makeInviteCode();
  const path = `tenantInvites/${inviteCode}`;
  try {
    await setDoc(doc(db, 'tenantInvites', inviteCode), {
      inviteCode,
      tenantId: params.tenantId,
      tenantName: clip(params.tenantName, BLUEPRINT_LIMITS.maxTenantNameLength),
      tenantSlug: clip(params.tenantSlug, BLUEPRINT_LIMITS.maxSlugLength),
      tenantOwnerUid: params.tenantOwnerUid,
      role: params.role,
      status: 'active',
      createdByUid: params.createdByUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return inviteCode;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function revokeTenantInvite(inviteCode: string): Promise<void> {
  const path = `tenantInvites/${inviteCode}`;
  try {
    await updateDoc(doc(db, 'tenantInvites', inviteCode), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function redeemTenantInvite(params: {
  inviteCode: string;
  user: User;
}): Promise<{ tenantId: string; tenantName: string; role: TenantRole }> {
  await ensureUserProfile(params.user);
  const code = params.inviteCode.trim().toUpperCase();
  if (!BLUEPRINT_LIMITS.inviteCodePattern.test(code) || code.length < 6) {
    throw new Error('Invalid invite code format.');
  }

  const inviteRef = doc(db, 'tenantInvites', code);
  let inviteSnap;
  try {
    inviteSnap = await getDoc(inviteRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `tenantInvites/${code}`);
  }

  if (!inviteSnap.exists()) {
    throw new Error('Invite token does not exist.');
  }

  const invite = inviteSnap.data() as TenantInvite;
  if (invite.status !== 'active') {
    throw new Error(`Invite token is already ${invite.status}.`);
  }

  const displayName = clip(
    params.user.displayName || params.user.email?.split('@')[0] || 'Member',
    BLUEPRINT_LIMITS.maxDisplayNameLength
  );
  const email = clip(params.user.email || `${params.user.uid}@user.local`, BLUEPRINT_LIMITS.maxEmailLength);

  const batch = writeBatch(db);
  batch.update(inviteRef, {
    status: 'used',
    usedByUid: params.user.uid,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'tenants', invite.tenantId, 'members', params.user.uid), {
    uid: params.user.uid,
    tenantId: invite.tenantId,
    displayName,
    email,
    role: invite.role,
    status: 'active',
    inviteCode: code,
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'users', params.user.uid, 'tenants', invite.tenantId), {
    tenantId: invite.tenantId,
    tenantName: invite.tenantName,
    slug: invite.tenantSlug,
    role: invite.role,
    status: 'active',
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'users', params.user.uid), {
    activeTenantId: invite.tenantId,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `tenantInvites/${code}`);
  }

  await appendAuditLog({
    tenantId: invite.tenantId,
    actorUid: params.user.uid,
    actorName: displayName,
    actionType: 'MEMBER_JOINED',
    entityType: 'Member',
    entityLabel: displayName,
    details: `Joined workspace using invite token ${code} with role ${invite.role}.`,
  });

  return { tenantId: invite.tenantId, tenantName: invite.tenantName, role: invite.role };
}

export async function updateMemberRoleOrStatus(params: {
  tenantId: string;
  memberUid: string;
  memberName: string;
  role: 'manager' | 'operator' | 'viewer';
  status: MemberStatus;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, 'tenants', params.tenantId, 'members', params.memberUid), {
    role: params.role,
    status: params.status,
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'users', params.memberUid, 'tenants', params.tenantId), {
    role: params.role,
    status: params.status,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `tenants/${params.tenantId}/members/${params.memberUid}`);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'RBAC_UPDATED',
    entityType: 'Member',
    entityLabel: params.memberName,
    details: `Updated member access to role=${params.role}, status=${params.status}.`,
  });
}

export async function updateTenantSettings(params: {
  tenantId: string;
  name: string;
  plan: TenantPlan;
  defaultRegion: string;
  monthlyOrderQuota: number;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const path = `tenants/${params.tenantId}`;
  try {
    await updateDoc(doc(db, 'tenants', params.tenantId), {
      name: clip(params.name, BLUEPRINT_LIMITS.maxTenantNameLength),
      plan: params.plan,
      defaultRegion: clip(params.defaultRegion, BLUEPRINT_LIMITS.maxRegionLength),
      monthlyOrderQuota: Math.max(0, Math.min(10000000, Number(params.monthlyOrderQuota) || 0)),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'TENANT_UPDATED',
    entityType: 'Tenant',
    entityLabel: clip(params.name, BLUEPRINT_LIMITS.maxTenantNameLength),
    details: `Updated workspace plan=${params.plan}, region=${params.defaultRegion}, quota=${params.monthlyOrderQuota}.`,
  });
}

export async function updateTenantStatus(params: {
  tenantId: string;
  status: 'Active' | 'Suspended';
}): Promise<void> {
  const path = `tenants/${params.tenantId}`;
  try {
    await updateDoc(doc(db, 'tenants', params.tenantId), {
      status: params.status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateTenantPlanAndQuota(params: {
  tenantId: string;
  plan: TenantPlan;
  monthlyOrderQuota: number;
}): Promise<void> {
  const path = `tenants/${params.tenantId}`;
  try {
    await updateDoc(doc(db, 'tenants', params.tenantId), {
      plan: params.plan,
      monthlyOrderQuota: Math.max(0, Math.min(10000000, Number(params.monthlyOrderQuota) || 0)),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function syncPlatformDirectory(params: {
  tenantIds: string[];
  actorUid: string;
}): Promise<void> {
  const boundedIds = params.tenantIds
    .map((id) => clip(id, BLUEPRINT_LIMITS.maxIdLength))
    .filter((id) => BLUEPRINT_LIMITS.idPattern.test(id))
    .slice(0, 500);
  try {
    await setDoc(doc(db, 'platformMeta', 'directory'), {
      tenantIds: boundedIds,
      updatedByUid: params.actorUid,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal sync
  }
}

export async function fetchPlatformDirectoryTenants(): Promise<Tenant[]> {
  try {
    const dirSnap = await getDoc(doc(db, 'platformMeta', 'directory'));
    if (!dirSnap.exists()) return [];
    const dir = dirSnap.data() as PlatformDirectory;
    const ids = Array.isArray(dir.tenantIds) ? dir.tenantIds.slice(0, 200) : [];
    const results = await Promise.all(
      ids.map(async (tid) => {
        try {
          const snap = await getDoc(doc(db, 'tenants', tid));
          return snap.exists() ? (snap.data() as Tenant) : null;
        } catch {
          return null;
        }
      })
    );
    return results.filter((t): t is Tenant => t !== null);
  } catch {
    return [];
  }
}

export async function resolvePlatformAdminSession(user: User): Promise<{
  isPlatformAdmin: boolean;
  isSuperAdmin: boolean;
  isPrimaryOwner: boolean;
  role: PlatformAdminRole | null;
}> {
  const email = (user.email || '').trim().toLowerCase();
  if (email === PLATFORM_ADMIN_EMAIL.toLowerCase() && user.emailVerified) {
    return {
      isPlatformAdmin: true,
      isSuperAdmin: true,
      isPrimaryOwner: true,
      role: 'super_admin',
    };
  }

  if (!user.emailVerified || !email) {
    return { isPlatformAdmin: false, isSuperAdmin: false, isPrimaryOwner: false, role: null };
  }

  // 1. Check existing /admins/{uid} grant
  try {
    const adminSnap = await getDoc(doc(db, 'admins', user.uid));
    if (adminSnap.exists()) {
      const grant = adminSnap.data() as AdminGrant;
      if (grant.staffId) {
        const staffSnap = await getDoc(doc(db, 'platformStaff', grant.staffId));
        if (staffSnap.exists()) {
          const staff = staffSnap.data() as PlatformStaff;
          if (staff.status === 'revoked') {
            return { isPlatformAdmin: false, isSuperAdmin: false, isPrimaryOwner: false, role: null };
          }
          const resolvedRole = staff.role || grant.role || 'operations_admin';
          return {
            isPlatformAdmin: true,
            isSuperAdmin: resolvedRole === 'super_admin',
            isPrimaryOwner: false,
            role: resolvedRole,
          };
        }
      }
      const role = grant.role || 'operations_admin';
      return {
        isPlatformAdmin: true,
        isSuperAdmin: role === 'super_admin',
        isPrimaryOwner: false,
        role,
      };
    }
  } catch {
    // Continue to check pending invite
  }

  // 2. Check pending /platformStaff invite matching user's verified email
  try {
    const q = query(collection(db, 'platformStaff'), where('email', '==', email));
    const snap = await getDocs(q);
    const pendingInvite = snap.docs
      .map((d) => d.data() as PlatformStaff)
      .find((item) => item.status === 'pending' || item.status === 'active');

    if (pendingInvite) {
      const displayName = clip(
        user.displayName || pendingInvite.displayName || email.split('@')[0] || 'Admin',
        BLUEPRINT_LIMITS.maxDisplayNameLength
      );
      const batch = writeBatch(db);
      batch.set(doc(db, 'admins', user.uid), {
        uid: user.uid,
        email: clip(email, BLUEPRINT_LIMITS.maxEmailLength),
        role: pendingInvite.role,
        staffId: pendingInvite.staffId,
        grantedAt: serverTimestamp(),
      });
      if (pendingInvite.status === 'pending') {
        batch.update(doc(db, 'platformStaff', pendingInvite.staffId), {
          uid: user.uid,
          displayName,
          status: 'active' as PlatformStaffStatus,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      return {
        isPlatformAdmin: true,
        isSuperAdmin: pendingInvite.role === 'super_admin',
        isPrimaryOwner: false,
        role: pendingInvite.role,
      };
    }
  } catch {
    // Not invited
  }

  return { isPlatformAdmin: false, isSuperAdmin: false, isPrimaryOwner: false, role: null };
}

export async function addPlatformStaff(params: {
  email: string;
  displayName: string;
  role: PlatformAdminRole;
  actorUid: string;
  actorEmail: string;
}): Promise<void> {
  const normalizedEmail = clip(params.email.trim().toLowerCase(), BLUEPRINT_LIMITS.maxEmailLength);
  if (!normalizedEmail || !normalizedEmail.includes('@')) {
    throw new Error('Please enter a valid email address.');
  }
  if (normalizedEmail === PLATFORM_ADMIN_EMAIL.toLowerCase()) {
    throw new Error('Primary Platform Owner already has permanent super_admin access.');
  }
  const staffId = makeId('stf');
  const path = `platformStaff/${staffId}`;
  try {
    await setDoc(doc(db, 'platformStaff', staffId), {
      staffId,
      email: normalizedEmail,
      displayName: clip(params.displayName || normalizedEmail.split('@')[0], BLUEPRINT_LIMITS.maxDisplayNameLength),
      role: params.role,
      status: 'pending' as PlatformStaffStatus,
      invitedByUid: params.actorUid,
      invitedByEmail: clip(params.actorEmail.toLowerCase(), BLUEPRINT_LIMITS.maxEmailLength),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updatePlatformStaff(params: {
  staff: PlatformStaff;
  role: PlatformAdminRole;
  status: PlatformStaffStatus;
}): Promise<void> {
  const path = `platformStaff/${params.staff.staffId}`;
  const batch = writeBatch(db);
  batch.update(doc(db, 'platformStaff', params.staff.staffId), {
    role: params.role,
    status: params.status,
    updatedAt: serverTimestamp(),
  });

  if (params.staff.uid) {
    const adminRef = doc(db, 'admins', params.staff.uid);
    if (params.status === 'revoked') {
      batch.delete(adminRef);
    } else if (params.status === 'active') {
      batch.set(adminRef, {
        uid: params.staff.uid,
        email: params.staff.email,
        role: params.role,
        staffId: params.staff.staffId,
        grantedAt: serverTimestamp(),
      });
    }
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deletePlatformStaff(staff: PlatformStaff): Promise<void> {
  const path = `platformStaff/${staff.staffId}`;
  const batch = writeBatch(db);
  batch.delete(doc(db, 'platformStaff', staff.staffId));
  if (staff.uid) {
    batch.delete(doc(db, 'admins', staff.uid));
  }
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function issuePlatformInvoice(params: {
  tenant: Tenant;
  billingPeriod: string;
  amountUsd?: number;
  dueDate: string;
  issuedByUid: string;
  status?: InvoiceStatus;
}): Promise<string> {
  const invoiceId = makeId('inv');
  const periodDigits = params.billingPeriod.replace(/[^0-9]/g, '').slice(0, 6) || '202611';
  const suffix = Math.floor(1000 + Math.random() * 8999);
  const invoiceNumber = clip(`INV-${periodDigits}-${suffix}`, BLUEPRINT_LIMITS.maxInvoiceNumberLength);
  const amount = Math.max(
    0,
    Math.min(1000000, Number(params.amountUsd ?? PLAN_MONTHLY_PRICE_USD[params.tenant.plan]) || 0)
  );
  const status: InvoiceStatus = params.status ?? 'Pending';
  const path = `platformInvoices/${invoiceId}`;

  const payload: Record<string, unknown> = {
    invoiceId,
    invoiceNumber,
    tenantId: params.tenant.tenantId,
    tenantName: clip(params.tenant.name, BLUEPRINT_LIMITS.maxTenantNameLength),
    tenantOwnerUid: params.tenant.ownerUid,
    plan: params.tenant.plan,
    billingPeriod: clip(params.billingPeriod, BLUEPRINT_LIMITS.maxBillingPeriodLength),
    amountUsd: amount,
    status,
    dueDate: clip(params.dueDate, BLUEPRINT_LIMITS.maxCutoffLength),
    issuedByUid: params.issuedByUid,
    paymentMethod: 'Admin Issued' as PaymentMethodType,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (status === 'Paid') {
    payload.paidAt = serverTimestamp();
  }

  try {
    await setDoc(doc(db, 'platformInvoices', invoiceId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  return invoiceId;
}

export async function generateBillingCycleInvoices(params: {
  tenants: Tenant[];
  existingInvoices: PlatformInvoice[];
  billingPeriod: string;
  dueDate: string;
  issuedByUid: string;
  planPrices?: Record<TenantPlan, number>;
}): Promise<number> {
  const activeTenants = params.tenants.filter((t) => t.status === 'Active');
  const alreadyBilledTenantIds = new Set(
    params.existingInvoices
      .filter((inv) => inv.billingPeriod === params.billingPeriod && inv.status !== 'Void')
      .map((inv) => inv.tenantId)
  );

  const targets = activeTenants.filter((t) => !alreadyBilledTenantIds.has(t.tenantId));
  if (targets.length === 0) return 0;

  const prices = params.planPrices ?? PLAN_MONTHLY_PRICE_USD;
  const periodDigits = params.billingPeriod.replace(/[^0-9]/g, '').slice(0, 6) || '202611';
  const batch = writeBatch(db);

  targets.slice(0, 100).forEach((tenant, idx) => {
    const invoiceId = makeId('inv');
    const suffix = String(1000 + ((idx * 137 + Math.floor(Math.random() * 900)) % 8999));
    const invoiceNumber = clip(`INV-${periodDigits}-${suffix}`, BLUEPRINT_LIMITS.maxInvoiceNumberLength);
    batch.set(doc(db, 'platformInvoices', invoiceId), {
      invoiceId,
      invoiceNumber,
      tenantId: tenant.tenantId,
      tenantName: clip(tenant.name, BLUEPRINT_LIMITS.maxTenantNameLength),
      tenantOwnerUid: tenant.ownerUid,
      plan: tenant.plan,
      billingPeriod: clip(params.billingPeriod, BLUEPRINT_LIMITS.maxBillingPeriodLength),
      amountUsd: prices[tenant.plan],
      status: 'Pending' as InvoiceStatus,
      dueDate: clip(params.dueDate, BLUEPRINT_LIMITS.maxCutoffLength),
      issuedByUid: params.issuedByUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'platformInvoices');
  }

  return Math.min(100, targets.length);
}

export async function updatePlatformInvoiceStatus(params: {
  invoiceId: string;
  status: InvoiceStatus;
}): Promise<void> {
  const path = `platformInvoices/${params.invoiceId}`;
  const updates: Record<string, unknown> = {
    status: params.status,
    updatedAt: serverTimestamp(),
  };
  if (params.status === 'Paid') {
    updates.paidAt = serverTimestamp();
  }
  try {
    await updateDoc(doc(db, 'platformInvoices', params.invoiceId), updates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deletePlatformInvoice(invoiceId: string): Promise<void> {
  const path = `platformInvoices/${invoiceId}`;
  try {
    await deleteDoc(doc(db, 'platformInvoices', invoiceId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createWarehouse(params: {
  tenantId: string;
  code: string;
  name: string;
  region: string;
  address: string;
  cutoffTime: string;
  totalCapacity: number;
  activeZones: number;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const id = makeId('wh');
  const path = `tenants/${params.tenantId}/warehouses/${id}`;
  const code = clip(params.code.toUpperCase(), BLUEPRINT_LIMITS.maxWarehouseCodeLength);
  try {
    await setDoc(doc(db, 'tenants', params.tenantId, 'warehouses', id), {
      tenantId: params.tenantId,
      code,
      name: clip(params.name, BLUEPRINT_LIMITS.maxTenantNameLength),
      region: clip(params.region, BLUEPRINT_LIMITS.maxRegionLength),
      address: clip(params.address, BLUEPRINT_LIMITS.maxAddressLength),
      cutoffTime: clip(params.cutoffTime, BLUEPRINT_LIMITS.maxCutoffLength),
      totalCapacity: Math.max(100, Number(params.totalCapacity) || 1000),
      occupiedUnits: 0,
      activeZones: Math.max(1, Math.min(500, Number(params.activeZones) || 1)),
      status: 'Online' as WarehouseStatus,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'WAREHOUSE_CREATED',
    entityType: 'Warehouse',
    entityLabel: code,
    details: `Registered warehouse node ${params.name} (${params.region}).`,
  });
}

export async function updateWarehouseStatus(params: {
  tenantId: string;
  warehouseId: string;
  code: string;
  status: WarehouseStatus;
  occupiedUnits: number;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const path = `tenants/${params.tenantId}/warehouses/${params.warehouseId}`;
  try {
    await updateDoc(doc(db, 'tenants', params.tenantId, 'warehouses', params.warehouseId), {
      status: params.status,
      occupiedUnits: Math.max(0, Number(params.occupiedUnits) || 0),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'WAREHOUSE_UPDATED',
    entityType: 'Warehouse',
    entityLabel: params.code,
    details: `Updated status to ${params.status} (occupied: ${params.occupiedUnits}).`,
  });
}

export async function createWarehouseBin(params: {
  tenantId: string;
  warehouseId: string;
  warehouseCode: string;
  zone: string;
  aisle: string;
  binCode: string;
  binType: BinType;
  maxUnits: number;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const id = makeId('bin');
  const path = `tenants/${params.tenantId}/bins/${id}`;
  const binCode = clip(params.binCode.toUpperCase(), BLUEPRINT_LIMITS.maxBinCodeLength);
  try {
    await setDoc(doc(db, 'tenants', params.tenantId, 'bins', id), {
      tenantId: params.tenantId,
      warehouseId: params.warehouseId,
      warehouseCode: clip(params.warehouseCode, BLUEPRINT_LIMITS.maxWarehouseCodeLength),
      zone: clip(params.zone, BLUEPRINT_LIMITS.maxZoneLength),
      aisle: clip(params.aisle, BLUEPRINT_LIMITS.maxZoneLength),
      binCode,
      binType: params.binType,
      maxUnits: Math.max(1, Number(params.maxUnits) || 100),
      currentUnits: 0,
      primarySku: '',
      status: 'Available' as BinStatus,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'BIN_CREATED',
    entityType: 'Bin',
    entityLabel: binCode,
    details: `Added ${params.binType} bin in ${params.warehouseCode} (${params.zone}/${params.aisle}).`,
  });
}

export async function updateBinState(params: {
  tenantId: string;
  binId: string;
  binCode: string;
  status: BinStatus;
  currentUnits: number;
  primarySku: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const path = `tenants/${params.tenantId}/bins/${params.binId}`;
  try {
    await updateDoc(doc(db, 'tenants', params.tenantId, 'bins', params.binId), {
      status: params.status,
      currentUnits: Math.max(0, Number(params.currentUnits) || 0),
      primarySku: clip(params.primarySku.toUpperCase(), BLUEPRINT_LIMITS.maxSkuLength),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'BIN_UPDATED',
    entityType: 'Bin',
    entityLabel: params.binCode,
    details: `Updated bin status=${params.status}, units=${params.currentUnits}.`,
  });
}

export async function createInventoryItem(params: {
  tenantId: string;
  sku: string;
  title: string;
  barcode: string;
  category: string;
  imageUrl: string;
  warehouseId: string;
  warehouseCode: string;
  primaryBin: string;
  unitCost: number;
  unitPrice: number;
  weightLbs: number;
  onHand: number;
  reorderPoint: number;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const id = makeId('sku');
  const path = `tenants/${params.tenantId}/inventory/${id}`;
  const sku = clip(params.sku.toUpperCase(), BLUEPRINT_LIMITS.maxSkuLength);
  try {
    await setDoc(doc(db, 'tenants', params.tenantId, 'inventory', id), {
      tenantId: params.tenantId,
      sku,
      title: clip(params.title, BLUEPRINT_LIMITS.maxTitleLength),
      barcode: clip(params.barcode, BLUEPRINT_LIMITS.maxBarcodeLength),
      category: clip(params.category, BLUEPRINT_LIMITS.maxCategoryLength),
      imageUrl: clip(params.imageUrl, BLUEPRINT_LIMITS.maxImageUrlLength),
      warehouseId: params.warehouseId,
      warehouseCode: clip(params.warehouseCode, BLUEPRINT_LIMITS.maxWarehouseCodeLength),
      primaryBin: clip(params.primaryBin.toUpperCase(), BLUEPRINT_LIMITS.maxBinCodeLength),
      unitCost: Math.max(0, Number(params.unitCost) || 0),
      unitPrice: Math.max(0, Number(params.unitPrice) || 0),
      weightLbs: Math.max(0, Number(params.weightLbs) || 0),
      onHand: Math.max(0, Number(params.onHand) || 0),
      reserved: 0,
      reorderPoint: Math.max(0, Number(params.reorderPoint) || 0),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'SKU_CREATED',
    entityType: 'Inventory',
    entityLabel: sku,
    details: `Registered SKU ${params.title} at ${params.warehouseCode} (${params.primaryBin}), qty=${params.onHand}.`,
  });
}

export async function adjustInventoryStock(params: {
  tenantId: string;
  itemId: string;
  sku: string;
  onHand: number;
  reserved: number;
  primaryBin: string;
  barcode?: string;
  reorderPoint?: number;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const path = `tenants/${params.tenantId}/inventory/${params.itemId}`;
  const payload: Record<string, unknown> = {
    onHand: Math.max(0, Math.min(10000000, Number(params.onHand) || 0)),
    reserved: Math.max(0, Math.min(10000000, Number(params.reserved) || 0)),
    primaryBin: clip(params.primaryBin.toUpperCase(), BLUEPRINT_LIMITS.maxBinCodeLength),
    updatedAt: serverTimestamp(),
  };

  if (typeof params.barcode === 'string') {
    const cleanBarcode = clip(params.barcode, BLUEPRINT_LIMITS.maxBarcodeLength);
    if (cleanBarcode.length >= 2) {
      payload.barcode = cleanBarcode;
    }
  }

  if (typeof params.reorderPoint === 'number' && Number.isFinite(params.reorderPoint)) {
    payload.reorderPoint = Math.max(0, Math.min(10000000, Math.round(params.reorderPoint)));
  }

  try {
    await updateDoc(doc(db, 'tenants', params.tenantId, 'inventory', params.itemId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  const detailParts = [
    `onHand=${payload.onHand}`,
    `reserved=${payload.reserved}`,
    `bin=${payload.primaryBin}`,
  ];
  if (typeof payload.barcode === 'string') {
    detailParts.push(`barcode=${payload.barcode}`);
  }
  if (typeof payload.reorderPoint === 'number') {
    detailParts.push(`minThreshold=${payload.reorderPoint}`);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'CYCLE_COUNT',
    entityType: 'Inventory',
    entityLabel: params.sku,
    details: `Inventory updated ${detailParts.join(', ')}.`,
  });
}

export async function applyGlobalInventoryThreshold(params: {
  tenantId: string;
  itemIds: string[];
  reorderPoint: number;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  if (params.itemIds.length === 0) return;
  const safeThreshold = Math.max(0, Math.min(10000000, Math.round(Number(params.reorderPoint) || 0)));
  const batch = writeBatch(db);
  for (const itemId of params.itemIds.slice(0, 450)) {
    batch.update(doc(db, 'tenants', params.tenantId, 'inventory', itemId), {
      reorderPoint: safeThreshold,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `tenants/${params.tenantId}/inventory`);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'THRESHOLD_POLICY_APPLIED',
    entityType: 'Inventory',
    entityLabel: `${params.itemIds.length} SKUs`,
    details: `Updated minimum stock threshold to ${safeThreshold} units across ${params.itemIds.length} SKUs.`,
  });
}

export async function deleteInventoryItem(params: {
  tenantId: string;
  itemId: string;
  sku: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const path = `tenants/${params.tenantId}/inventory/${params.itemId}`;
  try {
    await deleteDoc(doc(db, 'tenants', params.tenantId, 'inventory', params.itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'SKU_DELETED',
    entityType: 'Inventory',
    entityLabel: params.sku,
    details: `Removed SKU ${params.sku} from tenant catalog.`,
  });
}

export async function createOrder(params: {
  tenantId: string;
  customerName: string;
  shippingCity: string;
  shippingCountry: string;
  channel: OrderChannel;
  warehouseId: string;
  warehouseCode: string;
  priority: OrderPriority;
  carrier: string;
  itemsSummary: string;
  lineItems?: OrderLineItem[];
  inventory?: InventoryItem[];
  totalUnits: number;
  totalValue: number;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const id = makeId('ord');
  const orderNumber = `ORD-${Math.floor(1000 + Math.random() * 8999)}`;
  const path = `tenants/${params.tenantId}/orders/${id}`;

  const cleanLines = (params.lineItems || [])
    .filter((line) => line.sku && line.quantity >= 1)
    .slice(0, 20)
    .map((line) => ({
      inventoryItemId: clip(line.inventoryItemId, BLUEPRINT_LIMITS.maxIdLength),
      sku: clip(line.sku.toUpperCase(), BLUEPRINT_LIMITS.maxSkuLength),
      title: clip(line.title || line.sku, BLUEPRINT_LIMITS.maxTitleLength),
      quantity: Math.max(1, Math.round(Number(line.quantity) || 1)),
      unitPrice: Math.max(0, Number(line.unitPrice) || 0),
    }));

  const batch = writeBatch(db);
  const orderPayload: Record<string, unknown> = {
    tenantId: params.tenantId,
    orderNumber: clip(orderNumber, BLUEPRINT_LIMITS.maxOrderNumberLength),
    customerName: clip(params.customerName, BLUEPRINT_LIMITS.maxCustomerNameLength),
    shippingCity: clip(params.shippingCity, BLUEPRINT_LIMITS.maxCityLength),
    shippingCountry: clip(params.shippingCountry, BLUEPRINT_LIMITS.maxCountryLength),
    channel: params.channel,
    warehouseId: params.warehouseId,
    warehouseCode: clip(params.warehouseCode, BLUEPRINT_LIMITS.maxWarehouseCodeLength),
    stage: 'Unallocated' as OrderStage,
    priority: params.priority,
    carrier: clip(params.carrier, BLUEPRINT_LIMITS.maxCarrierLength),
    trackingNumber: '',
    itemsSummary: clip(params.itemsSummary, BLUEPRINT_LIMITS.maxSummaryLength),
    totalUnits: Math.max(1, Number(params.totalUnits) || 1),
    totalValue: Math.max(0, Number(params.totalValue) || 0),
    createdByUid: params.actorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (cleanLines.length > 0) {
    orderPayload.lineItems = cleanLines;
  }
  batch.set(doc(db, 'tenants', params.tenantId, 'orders', id), orderPayload);

  // Reserve inventory stock atomically for matched SKU line items
  if (cleanLines.length > 0 && params.inventory && params.inventory.length > 0) {
    for (const line of cleanLines) {
      const matched = params.inventory.find(
        (item) => item.id === line.inventoryItemId || item.sku.toUpperCase() === line.sku.toUpperCase()
      );
      if (matched) {
        batch.update(doc(db, 'tenants', params.tenantId, 'inventory', matched.id), {
          reserved: Math.min(10000000, matched.reserved + line.quantity),
          updatedAt: serverTimestamp(),
        });
      }
    }
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'ORDER_CREATED',
    entityType: 'Order',
    entityLabel: orderNumber,
    details: `Created ${params.priority} order for ${params.customerName} (${params.totalUnits} units) routed to ${params.warehouseCode}${
      cleanLines.length > 0 ? ` with ${cleanLines.length} reserved SKU lines` : ''
    }.`,
  });
}

export async function advanceOrderStage(params: {
  tenantId: string;
  orderId: string;
  orderNumber: string;
  nextStage: OrderStage;
  carrier: string;
  trackingNumber: string;
  lineItems?: OrderLineItem[];
  inventory?: InventoryItem[];
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const path = `tenants/${params.tenantId}/orders/${params.orderId}`;
  const tracking =
    params.nextStage === 'Shipped' && !params.trackingNumber
      ? `GDY-${Math.floor(10000000 + Math.random() * 89999999)}`
      : params.trackingNumber;

  const batch = writeBatch(db);
  batch.update(doc(db, 'tenants', params.tenantId, 'orders', params.orderId), {
    stage: params.nextStage,
    carrier: clip(params.carrier, BLUEPRINT_LIMITS.maxCarrierLength),
    trackingNumber: clip(tracking, BLUEPRINT_LIMITS.maxTrackingLength),
    updatedAt: serverTimestamp(),
  });

  // Atomically deduct onHand and release reserved units when shipping orders with SKU lines
  let deductedLines = 0;
  if (params.nextStage === 'Shipped' && params.lineItems && params.lineItems.length > 0 && params.inventory) {
    for (const line of params.lineItems) {
      const matched = params.inventory.find(
        (item) => item.id === line.inventoryItemId || item.sku.toUpperCase() === line.sku.toUpperCase()
      );
      if (matched) {
        deductedLines += 1;
        batch.update(doc(db, 'tenants', params.tenantId, 'inventory', matched.id), {
          onHand: Math.max(0, matched.onHand - line.quantity),
          reserved: Math.max(0, matched.reserved - line.quantity),
          updatedAt: serverTimestamp(),
        });
      }
    }
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'ORDER_STAGE_CHANGED',
    entityType: 'Order',
    entityLabel: params.orderNumber,
    details: `Moved order to ${params.nextStage}${tracking ? ` (Tracking: ${tracking})` : ''}${
      deductedLines > 0 ? ` and deducted ${deductedLines} SKU stock balances` : ''
    }.`,
  });
}

export async function deleteOrder(params: {
  tenantId: string;
  orderId: string;
  orderNumber: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const path = `tenants/${params.tenantId}/orders/${params.orderId}`;
  try {
    await deleteDoc(doc(db, 'tenants', params.tenantId, 'orders', params.orderId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'ORDER_DELETED',
    entityType: 'Order',
    entityLabel: params.orderNumber,
    details: `Deleted order ${params.orderNumber}.`,
  });
}

export async function createInboundPO(params: {
  tenantId: string;
  supplierName: string;
  warehouseId: string;
  warehouseCode: string;
  expectedDate: string;
  itemsSummary: string;
  targetSku?: string;
  targetBin?: string;
  totalUnits: number;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const id = makeId('po');
  const poNumber = `ASN-${Math.floor(7200 + Math.random() * 2700)}`;
  const path = `tenants/${params.tenantId}/inboundPos/${id}`;
  const payload: Record<string, unknown> = {
    tenantId: params.tenantId,
    poNumber: clip(poNumber, BLUEPRINT_LIMITS.maxOrderNumberLength),
    supplierName: clip(params.supplierName, BLUEPRINT_LIMITS.maxCustomerNameLength),
    warehouseId: params.warehouseId,
    warehouseCode: clip(params.warehouseCode, BLUEPRINT_LIMITS.maxWarehouseCodeLength),
    expectedDate: clip(params.expectedDate, BLUEPRINT_LIMITS.maxCutoffLength),
    itemsSummary: clip(params.itemsSummary, BLUEPRINT_LIMITS.maxSummaryLength),
    totalUnits: Math.max(1, Number(params.totalUnits) || 1),
    receivedUnits: 0,
    status: 'Expected' as InboundStatus,
    createdByUid: params.actorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.targetSku?.trim()) {
    payload.targetSku = clip(params.targetSku.trim().toUpperCase(), BLUEPRINT_LIMITS.maxSkuLength);
  }
  if (params.targetBin?.trim()) {
    payload.targetBin = clip(params.targetBin.trim().toUpperCase(), BLUEPRINT_LIMITS.maxBinCodeLength);
  }

  try {
    await setDoc(doc(db, 'tenants', params.tenantId, 'inboundPos', id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'ASN_CREATED',
    entityType: 'InboundPO',
    entityLabel: poNumber,
    details: `Scheduled inbound ASN from ${params.supplierName} (${params.totalUnits} units) to ${params.warehouseCode}.`,
  });
}

export async function receiveInboundUnits(params: {
  tenantId: string;
  poId: string;
  poNumber: string;
  receivedUnits: number;
  previousReceivedUnits?: number;
  totalUnits: number;
  targetSku?: string;
  targetBin?: string;
  matchedInventory?: InventoryItem;
  matchedBin?: WarehouseBin;
  matchedWarehouse?: Warehouse;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const path = `tenants/${params.tenantId}/inboundPos/${params.poId}`;
  const clamped = Math.max(0, Math.min(params.totalUnits, Number(params.receivedUnits) || 0));
  const delta = Math.max(0, clamped - Math.max(0, Number(params.previousReceivedUnits) || 0));
  const status: InboundStatus = clamped >= params.totalUnits ? 'Completed' : clamped > 0 ? 'Receiving' : 'Expected';

  const batch = writeBatch(db);
  const poUpdates: Record<string, unknown> = {
    receivedUnits: clamped,
    status,
    updatedAt: serverTimestamp(),
  };
  if (params.targetSku?.trim()) {
    poUpdates.targetSku = clip(params.targetSku.trim().toUpperCase(), BLUEPRINT_LIMITS.maxSkuLength);
  }
  if (params.targetBin?.trim()) {
    poUpdates.targetBin = clip(params.targetBin.trim().toUpperCase(), BLUEPRINT_LIMITS.maxBinCodeLength);
  }
  batch.update(doc(db, 'tenants', params.tenantId, 'inboundPos', params.poId), poUpdates);

  if (delta > 0) {
    if (params.matchedInventory) {
      const invUpdate: Record<string, unknown> = {
        onHand: Math.min(10000000, params.matchedInventory.onHand + delta),
        updatedAt: serverTimestamp(),
      };
      if (params.targetBin?.trim()) {
        invUpdate.primaryBin = clip(params.targetBin.trim().toUpperCase(), BLUEPRINT_LIMITS.maxBinCodeLength);
      }
      batch.update(doc(db, 'tenants', params.tenantId, 'inventory', params.matchedInventory.id), invUpdate);
    }
    if (params.matchedBin) {
      const nextBinUnits = Math.min(params.matchedBin.maxUnits, params.matchedBin.currentUnits + delta);
      batch.update(doc(db, 'tenants', params.tenantId, 'bins', params.matchedBin.id), {
        currentUnits: nextBinUnits,
        primarySku: clip(
          (params.targetSku || params.matchedBin.primarySku || '').toUpperCase(),
          BLUEPRINT_LIMITS.maxSkuLength
        ),
        status: (params.matchedBin.status === 'Locked' ? 'Locked' : nextBinUnits > 0 ? 'Occupied' : 'Available') as BinStatus,
        updatedAt: serverTimestamp(),
      });
    }
    if (params.matchedWarehouse) {
      batch.update(doc(db, 'tenants', params.tenantId, 'warehouses', params.matchedWarehouse.id), {
        occupiedUnits: Math.min(10000000, params.matchedWarehouse.occupiedUnits + delta),
        updatedAt: serverTimestamp(),
      });
    }
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'DOCK_RECEIVING',
    entityType: 'InboundPO',
    entityLabel: params.poNumber,
    details: `Dock scan recorded ${clamped}/${params.totalUnits} units (${status})${
      delta > 0 && params.matchedInventory ? ` · put away +${delta} into ${params.matchedInventory.sku}` : ''
    }.`,
  });
}

export async function appendAuditLog(params: {
  tenantId: string;
  actorUid: string;
  actorName: string;
  actionType: string;
  entityType: AuditEntityType;
  entityLabel: string;
  details: string;
}): Promise<void> {
  const id = makeId('log');
  const path = `tenants/${params.tenantId}/auditLogs/${id}`;
  try {
    await setDoc(doc(db, 'tenants', params.tenantId, 'auditLogs', id), {
      tenantId: params.tenantId,
      actorUid: params.actorUid,
      actorName: clip(params.actorName, BLUEPRINT_LIMITS.maxDisplayNameLength),
      actionType: clip(params.actionType, 48),
      entityType: params.entityType,
      entityLabel: clip(params.entityLabel, BLUEPRINT_LIMITS.maxTitleLength),
      details: clip(params.details, BLUEPRINT_LIMITS.maxDetailsLength),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchSkuAuditLogs(tenantId: string, sku: string): Promise<AuditLog[]> {
  const path = `tenants/${tenantId}/auditLogs`;
  try {
    const snap = await getDocs(
      query(collection(db, 'tenants', tenantId, 'auditLogs'), where('tenantId', '==', tenantId))
    );
    const normalizedSku = sku.trim().toUpperCase();
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }))
      .filter(
        (log) =>
          log.entityType === 'Inventory' &&
          (log.entityLabel.trim().toUpperCase() === normalizedSku ||
            log.actionType === 'THRESHOLD_POLICY_APPLIED')
      )
      .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function processOrderReturn(params: {
  tenantId: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  warehouseId: string;
  sku: string;
  quantity: number;
  reason: string;
  condition: ReturnCondition;
  restockable: boolean;
  returnStatus: 'Partial' | 'Returned';
  matchedInventory?: InventoryItem;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const id = makeId('rma');
  const rmaNumber = `RMA-${Math.floor(4000 + Math.random() * 5999)}`;
  const path = `tenants/${params.tenantId}/returns/${id}`;
  const cleanQty = Math.max(1, Math.round(Number(params.quantity) || 1));
  const cleanSku = clip(params.sku.toUpperCase(), BLUEPRINT_LIMITS.maxSkuLength);
  const restocked = Boolean(params.restockable && params.condition === 'Restockable' && params.matchedInventory);

  const batch = writeBatch(db);
  batch.set(doc(db, 'tenants', params.tenantId, 'returns', id), {
    tenantId: params.tenantId,
    rmaNumber: clip(rmaNumber, 40),
    orderId: params.orderId,
    orderNumber: clip(params.orderNumber, BLUEPRINT_LIMITS.maxOrderNumberLength),
    customerName: clip(params.customerName, BLUEPRINT_LIMITS.maxCustomerNameLength),
    sku: cleanSku,
    warehouseId: params.warehouseId,
    quantity: cleanQty,
    reason: clip(params.reason, 200),
    condition: params.condition,
    restocked,
    status: 'Completed' as ReturnStatus,
    createdByUid: params.actorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'tenants', params.tenantId, 'orders', params.orderId), {
    returnStatus: params.returnStatus,
    updatedAt: serverTimestamp(),
  });
  if (restocked && params.matchedInventory) {
    batch.update(doc(db, 'tenants', params.tenantId, 'inventory', params.matchedInventory.id), {
      onHand: Math.min(10000000, params.matchedInventory.onHand + cleanQty),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'RMA_PROCESSED',
    entityType: 'Return',
    entityLabel: rmaNumber,
    details: `Processed ${params.condition} return of ${cleanQty}x ${cleanSku} from ${params.orderNumber}${
      restocked ? ' (restocked into inventory)' : ' (logged non-restockable)'
    }.`,
  });
}

export async function executeStockTransfer(params: {
  tenantId: string;
  sourceItem: InventoryItem;
  destinationExistingItem?: InventoryItem;
  fromWarehouse: Warehouse;
  toWarehouse: Warehouse;
  destinationBin?: WarehouseBin;
  toBinCode: string;
  quantity: number;
  notes: string;
  canCreateDestinationSku: boolean;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const cleanQty = Math.max(1, Math.round(Number(params.quantity) || 1));
  const available = Math.max(0, params.sourceItem.onHand - params.sourceItem.reserved);
  if (cleanQty > available) {
    throw new Error(`Insufficient available units (${available}) for ${params.sourceItem.sku}.`);
  }
  if (!params.destinationExistingItem && !params.canCreateDestinationSku) {
    throw new Error('Target warehouse needs this SKU initialized by a manager before operator transfer.');
  }

  const transferId = makeId('trf');
  const transferNumber = `TRF-${Math.floor(5000 + Math.random() * 4999)}`;
  const cleanBin = clip(params.toBinCode.trim().toUpperCase(), BLUEPRINT_LIMITS.maxBinCodeLength);
  const path = `tenants/${params.tenantId}/transfers/${transferId}`;

  const batch = writeBatch(db);
  batch.set(doc(db, 'tenants', params.tenantId, 'transfers', transferId), {
    tenantId: params.tenantId,
    transferNumber,
    sku: clip(params.sourceItem.sku, BLUEPRINT_LIMITS.maxSkuLength),
    productTitle: clip(params.sourceItem.title, BLUEPRINT_LIMITS.maxTitleLength),
    fromWarehouseId: params.fromWarehouse.id,
    fromWarehouseCode: clip(params.fromWarehouse.code, BLUEPRINT_LIMITS.maxWarehouseCodeLength),
    toWarehouseId: params.toWarehouse.id,
    toWarehouseCode: clip(params.toWarehouse.code, BLUEPRINT_LIMITS.maxWarehouseCodeLength),
    toBinCode: cleanBin,
    quantity: cleanQty,
    status: 'Completed',
    notes: clip(params.notes || '', 200),
    createdByUid: params.actorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Deduct source SKU & source warehouse occupancy
  batch.update(doc(db, 'tenants', params.tenantId, 'inventory', params.sourceItem.id), {
    onHand: Math.max(0, params.sourceItem.onHand - cleanQty),
    updatedAt: serverTimestamp(),
  });

  if (params.fromWarehouse.id !== params.toWarehouse.id) {
    batch.update(doc(db, 'tenants', params.tenantId, 'warehouses', params.fromWarehouse.id), {
      occupiedUnits: Math.max(0, params.fromWarehouse.occupiedUnits - cleanQty),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'tenants', params.tenantId, 'warehouses', params.toWarehouse.id), {
      occupiedUnits: Math.min(10000000, params.toWarehouse.occupiedUnits + cleanQty),
      updatedAt: serverTimestamp(),
    });
  }

  // Increment or create destination SKU record
  if (params.destinationExistingItem) {
    batch.update(doc(db, 'tenants', params.tenantId, 'inventory', params.destinationExistingItem.id), {
      onHand: Math.min(10000000, params.destinationExistingItem.onHand + cleanQty),
      primaryBin: cleanBin,
      updatedAt: serverTimestamp(),
    });
  } else {
    const newSkuId = makeId('sku');
    batch.set(doc(db, 'tenants', params.tenantId, 'inventory', newSkuId), {
      tenantId: params.tenantId,
      sku: clip(params.sourceItem.sku, BLUEPRINT_LIMITS.maxSkuLength),
      title: clip(params.sourceItem.title, BLUEPRINT_LIMITS.maxTitleLength),
      barcode: clip(params.sourceItem.barcode, BLUEPRINT_LIMITS.maxBarcodeLength),
      category: clip(params.sourceItem.category, BLUEPRINT_LIMITS.maxCategoryLength),
      imageUrl: clip(params.sourceItem.imageUrl, BLUEPRINT_LIMITS.maxImageUrlLength),
      warehouseId: params.toWarehouse.id,
      warehouseCode: clip(params.toWarehouse.code, BLUEPRINT_LIMITS.maxWarehouseCodeLength),
      primaryBin: cleanBin,
      unitCost: params.sourceItem.unitCost,
      unitPrice: params.sourceItem.unitPrice,
      weightLbs: params.sourceItem.weightLbs,
      onHand: cleanQty,
      reserved: 0,
      reorderPoint: params.sourceItem.reorderPoint,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (params.destinationBin) {
    const nextUnits = Math.min(params.destinationBin.maxUnits, params.destinationBin.currentUnits + cleanQty);
    batch.update(doc(db, 'tenants', params.tenantId, 'bins', params.destinationBin.id), {
      currentUnits: nextUnits,
      primarySku: clip(params.sourceItem.sku, BLUEPRINT_LIMITS.maxSkuLength),
      status: (params.destinationBin.status === 'Locked' ? 'Locked' : 'Occupied') as BinStatus,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'STOCK_TRANSFER',
    entityType: 'Transfer',
    entityLabel: transferNumber,
    details: `Transferred ${cleanQty}x ${params.sourceItem.sku} from ${params.fromWarehouse.code} to ${params.toWarehouse.code} (${cleanBin}).`,
  });
}

export async function saveTenantIntegration(params: {
  tenantId: string;
  provider: IntegrationProvider;
  storeName: string;
  storeUrl: string;
  webhookUrl: string;
  webhookSecret: string;
  autoSyncOrders: boolean;
  autoDeductStock: boolean;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const id = makeId('int');
  const path = `tenants/${params.tenantId}/integrations/${id}`;
  const cleanSecret =
    params.webhookSecret.trim().length >= 8
      ? clip(params.webhookSecret.trim(), 128)
      : `whsec_${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 8)}`;

  try {
    await setDoc(doc(db, 'tenants', params.tenantId, 'integrations', id), {
      tenantId: params.tenantId,
      provider: params.provider,
      storeName: clip(params.storeName, 80),
      storeUrl: clip(params.storeUrl, 200),
      webhookUrl: clip(params.webhookUrl, 240),
      webhookSecret: cleanSecret,
      autoSyncOrders: Boolean(params.autoSyncOrders),
      autoDeductStock: Boolean(params.autoDeductStock),
      status: 'Connected',
      createdByUid: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'INTEGRATION_CONNECTED',
    entityType: 'Integration',
    entityLabel: clip(params.storeName, 80),
    details: `Connected ${params.provider} storefront webhook (${params.storeUrl}).`,
  });
}

export async function toggleTenantIntegration(params: {
  tenantId: string;
  integration: TenantIntegration;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const nextStatus = params.integration.status === 'Connected' ? 'Paused' : 'Connected';
  const path = `tenants/${params.tenantId}/integrations/${params.integration.id}`;
  try {
    await updateDoc(doc(db, 'tenants', params.tenantId, 'integrations', params.integration.id), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'INTEGRATION_TOGGLED',
    entityType: 'Integration',
    entityLabel: params.integration.storeName,
    details: `Changed ${params.integration.provider} integration status to ${nextStatus}.`,
  });
}

export async function deleteTenantIntegration(params: {
  tenantId: string;
  integration: TenantIntegration;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const path = `tenants/${params.tenantId}/integrations/${params.integration.id}`;
  try {
    await deleteDoc(doc(db, 'tenants', params.tenantId, 'integrations', params.integration.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'INTEGRATION_REMOVED',
    entityType: 'Integration',
    entityLabel: params.integration.storeName,
    details: `Removed ${params.integration.provider} integration.`,
  });
}

export async function fetchPlatformPublicConfig(): Promise<PlatformPublicConfig> {
  try {
    const snap = await getDoc(doc(db, 'platformMeta', 'publicConfig'));
    if (snap.exists()) {
      return { ...DEFAULT_PUBLIC_CONFIG, ...(snap.data() as Partial<PlatformPublicConfig>) };
    }
  } catch {
    // Fallback to defaults
  }
  return DEFAULT_PUBLIC_CONFIG;
}

export async function savePlatformPublicConfig(params: {
  config: Omit<PlatformPublicConfig, 'updatedByUid' | 'updatedAt'>;
  actorUid: string;
}): Promise<void> {
  const path = 'platformMeta/publicConfig';
  const c = params.config;
  const cleanGateways: GatewayCode[] = (c.enabledGateways || [])
    .filter((g): g is GatewayCode => ['Stripe', 'Paymob', 'Tap', 'Invoice'].includes(g))
    .slice(0, 6);
  const cleanAddons = (c.customAddons || [])
    .map((item) => clip(String(item), 120))
    .filter(Boolean)
    .slice(0, 12);

  const payload = {
    appDomain: clip(c.appDomain || DEFAULT_PUBLIC_CONFIG.appDomain, 120),
    adminDomain: clip(c.adminDomain || DEFAULT_PUBLIC_CONFIG.adminDomain, 120),
    landingDomain: clip(c.landingDomain || DEFAULT_PUBLIC_CONFIG.landingDomain, 120),
    supportEmail: clip(c.supportEmail || DEFAULT_PUBLIC_CONFIG.supportEmail, 160),
    defaultCurrency: (['USD', 'EGP', 'SAR', 'AED'].includes(c.defaultCurrency)
      ? c.defaultCurrency
      : 'USD') as PlatformCurrency,
    allowSelfSignup: Boolean(c.allowSelfSignup),
    maintenanceMode: Boolean(c.maintenanceMode),
    announcementText: clip(c.announcementText || '', 240),
    starterPriceUsd: Math.max(0, Math.min(100000, Number(c.starterPriceUsd) || 0)),
    growthPriceUsd: Math.max(0, Math.min(100000, Number(c.growthPriceUsd) || 0)),
    enterprisePriceUsd: Math.max(0, Math.min(100000, Number(c.enterprisePriceUsd) || 0)),
    starterQuota: Math.max(100, Math.min(10000000, Number(c.starterQuota) || 2500)),
    growthQuota: Math.max(100, Math.min(10000000, Number(c.growthQuota) || 25000)),
    enterpriseQuota: Math.max(100, Math.min(10000000, Number(c.enterpriseQuota) || 250000)),
    enabledGateways: cleanGateways,
    customAddons: cleanAddons,
    updatedByUid: params.actorUid,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'platformMeta', 'publicConfig'), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchPlatformGatewaySettings(): Promise<PlatformGatewaySettings> {
  try {
    const snap = await getDoc(doc(db, 'platformMeta', 'gatewaySettings'));
    if (snap.exists()) {
      return { ...DEFAULT_GATEWAY_SETTINGS, ...(snap.data() as Partial<PlatformGatewaySettings>) };
    }
  } catch {
    // Fallback to defaults if unreadable or not yet created
  }
  return DEFAULT_GATEWAY_SETTINGS;
}

export async function savePlatformGatewaySettings(params: {
  settings: Omit<PlatformGatewaySettings, 'updatedByUid' | 'updatedAt'>;
  actorUid: string;
}): Promise<void> {
  const path = 'platformMeta/gatewaySettings';
  const s = params.settings;
  const payload = {
    stripeEnabled: Boolean(s.stripeEnabled),
    stripeMode: s.stripeMode === 'live' ? 'live' : 'test',
    stripePublishableKey: clip(s.stripePublishableKey || '', 160),
    stripeSecretMasked: clip(s.stripeSecretMasked || '', 160),
    paymobEnabled: Boolean(s.paymobEnabled),
    paymobMode: s.paymobMode === 'live' ? 'live' : 'test',
    paymobIntegrationId: clip(s.paymobIntegrationId || '', 64),
    paymobIframeId: clip(s.paymobIframeId || '', 64),
    paymobApiKeyMasked: clip(s.paymobApiKeyMasked || '', 160),
    tapEnabled: Boolean(s.tapEnabled),
    tapPublishableKey: clip(s.tapPublishableKey || '', 160),
    bankTransferEnabled: Boolean(s.bankTransferEnabled),
    bankTransferInstructions: clip(s.bankTransferInstructions || '', 400),
    updatedByUid: params.actorUid,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'platformMeta', 'gatewaySettings'), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

function estimateDocumentBytes(data: unknown): number {
  try {
    const json = JSON.stringify(data ?? {});
    const utf8Bytes = new TextEncoder().encode(json).length;
    // Include approximate Firestore per-document index & key overhead (~64 bytes)
    return utf8Bytes + 64;
  } catch {
    return 256;
  }
}

export async function computePlatformDataUsage(params: {
  tenants: Tenant[];
  platformStaff: PlatformStaff[];
  platformInvoices: PlatformInvoice[];
}): Promise<PlatformDataUsageReport> {
  const collectionTotals = new Map<string, { count: number; bytes: number }>();

  const addMetric = (name: string, count: number, bytes: number) => {
    const prev = collectionTotals.get(name) ?? { count: 0, bytes: 0 };
    collectionTotals.set(name, {
      count: prev.count + count,
      bytes: prev.bytes + bytes,
    });
  };

  // Root collections already loaded
  addMetric(
    'tenants',
    params.tenants.length,
    params.tenants.reduce((sum, item) => sum + estimateDocumentBytes(item), 0)
  );
  addMetric(
    'platformStaff',
    params.platformStaff.length,
    params.platformStaff.reduce((sum, item) => sum + estimateDocumentBytes(item), 0)
  );
  addMetric(
    'platformInvoices',
    params.platformInvoices.length,
    params.platformInvoices.reduce((sum, item) => sum + estimateDocumentBytes(item), 0)
  );

  // Sample / read platformMeta documents
  let metaCount = 0;
  let metaBytes = 0;
  for (const docId of ['directory', 'publicConfig', 'gatewaySettings']) {
    try {
      const snap = await getDoc(doc(db, 'platformMeta', docId));
      if (snap.exists()) {
        metaCount += 1;
        metaBytes += estimateDocumentBytes(snap.data());
      }
    } catch {
      // Skip unreadable meta doc
    }
  }
  addMetric('platformMeta', metaCount, metaBytes);

  const tenantSubcollections = [
    'warehouses',
    'bins',
    'inventory',
    'orders',
    'inboundPos',
    'returns',
    'transfers',
    'integrations',
    'auditLogs',
    'members',
  ] as const;

  const tenantBreakdowns: TenantStorageBreakdown[] = await Promise.all(
    params.tenants.map(async (tenant) => {
      let tenantDocs = 1; // Tenant root doc
      let tenantBytes = estimateDocumentBytes(tenant);

      await Promise.all(
        tenantSubcollections.map(async (subName) => {
          try {
            const snap = await getDocs(
              query(collection(db, 'tenants', tenant.tenantId, subName), where('tenantId', '==', tenant.tenantId))
            );
            let subBytes = 0;
            snap.docs.forEach((d) => {
              subBytes += estimateDocumentBytes(d.data());
            });
            tenantDocs += snap.size;
            tenantBytes += subBytes;
            addMetric(`tenants/*/${subName}`, snap.size, subBytes);
          } catch {
            // Non-fatal if a subcollection isn't readable by non-primary admin role
          }
        })
      );

      return {
        tenantId: tenant.tenantId,
        tenantName: tenant.name,
        slug: tenant.slug,
        plan: tenant.plan,
        totalDocuments: tenantDocs,
        estimatedBytes: tenantBytes,
      };
    })
  );

  const collections: CollectionStorageMetric[] = Array.from(collectionTotals.entries())
    .map(([collectionName, stats]) => ({
      collectionName,
      documentCount: stats.count,
      estimatedBytes: stats.bytes,
    }))
    .sort((a, b) => b.estimatedBytes - a.estimatedBytes);

  const totalDocuments = collections.reduce((sum, c) => sum + c.documentCount, 0);
  const totalEstimatedBytes = collections.reduce((sum, c) => sum + c.estimatedBytes, 0);

  return {
    scannedAtIso: new Date().toISOString(),
    totalDocuments,
    totalEstimatedBytes,
    quotaLimitBytes: 1024 * 1024 * 1024, // 1 GiB Spark Firestore tier limit
    collections,
    tenants: tenantBreakdowns.sort((a, b) => b.estimatedBytes - a.estimatedBytes),
  };
}

