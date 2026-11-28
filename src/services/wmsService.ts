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
  type ApiKeyScope,
  type AuditEntityType,
  type AuditLog,
  type BinStatus,
  type BinType,
  type CollectionStorageMetric,
  type DomainDnsDiagnostic,
  type FulfillmentOrder,
  type FulfillmentRule,
  type GatewayCode,
  type HoldCategory,
  type InboundLineItem,
  type InboundStatus,
  type IntegrationProvider,
  type InventoryItem,
  type InviteRole,
  type InvoiceStatus,
  type ManifestBlockedAttempt,
  type ManifestScannedItem,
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
  type RuleActionType,
  type RuleConditionField,
  type ShipmentHoldEntry,
  type ShipmentManifest,
  type SupportCategory,
  type SupportPriority,
  type SupportResolution,
  type SupportStatus,
  type SupportTicket,
  type SupportTicketNote,
  type Tenant,
  type TenantApiKey,
  type TenantIntegration,
  type TenantInvite,
  type TenantPlan,
  type TenantRole,
  type TenantStorageBreakdown,
  type UserProfile,
  type Warehouse,
  type WarehouseBin,
  type WarehouseStatus,
  type WebhookDispatchDiagnostic,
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
  imageFileName?: string;
  location?: string;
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
  const payload: Record<string, unknown> = {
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
  };
  if (params.location?.trim()) {
    payload.location = clip(params.location, BLUEPRINT_LIMITS.maxLocationLength);
  }
  if (params.imageFileName?.trim()) {
    payload.imageFileName = clip(params.imageFileName, BLUEPRINT_LIMITS.maxImageFileNameLength);
  }

  try {
    await setDoc(doc(db, 'tenants', params.tenantId, 'inventory', id), payload);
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
    details: `Registered SKU ${params.title} at ${params.warehouseCode} (${params.primaryBin}${params.location?.trim() ? ` · ${params.location.trim()}` : ''}), qty=${params.onHand}.`,
  });
}

export async function adjustInventoryStock(params: {
  tenantId: string;
  itemId: string;
  sku: string;
  onHand: number;
  reserved: number;
  primaryBin: string;
  location?: string;
  imageFileName?: string;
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

  if (typeof params.location === 'string') {
    payload.location = clip(params.location, BLUEPRINT_LIMITS.maxLocationLength);
  }

  if (typeof params.imageFileName === 'string') {
    payload.imageFileName = clip(params.imageFileName, BLUEPRINT_LIMITS.maxImageFileNameLength);
  }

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
  if (typeof payload.location === 'string' && payload.location) {
    detailParts.push(`location=${payload.location}`);
  }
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

export interface BulkInventoryRowInput {
  sku: string;
  title: string;
  barcode?: string;
  category?: string;
  warehouseCode?: string;
  primaryBin?: string;
  location?: string;
  unitCost?: number;
  unitPrice?: number;
  weightLbs?: number;
  onHand: number;
  reorderPoint?: number;
  imageFileName?: string;
}

export async function bulkUpsertInventoryItems(params: {
  tenantId: string;
  rows: BulkInventoryRowInput[];
  existingInventory: InventoryItem[];
  warehouses: Warehouse[];
  actorUid: string;
  actorName: string;
}): Promise<{ createdCount: number; updatedCount: number }> {
  const defaultWh = params.warehouses[0];
  if (!defaultWh) {
    throw new Error('Create at least one warehouse before importing bulk inventory.');
  }
  const existingBySku = new Map<string, InventoryItem>();
  for (const item of params.existingInventory) {
    existingBySku.set(item.sku.trim().toUpperCase(), item);
  }
  const whByCode = new Map<string, Warehouse>();
  for (const w of params.warehouses) {
    whByCode.set(w.code.trim().toUpperCase(), w);
  }

  const cleanRows = params.rows
    .map((r) => ({ ...r, sku: clip(r.sku.trim().toUpperCase(), BLUEPRINT_LIMITS.maxSkuLength) }))
    .filter((r) => r.sku.length >= 2 && (r.title.trim().length >= 2 || existingBySku.has(r.sku)));

  if (cleanRows.length === 0) {
    throw new Error('No valid SKU rows found to import.');
  }

  let createdCount = 0;
  let updatedCount = 0;
  const chunkSize = 400;

  for (let i = 0; i < cleanRows.length; i += chunkSize) {
    const chunk = cleanRows.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    for (const row of chunk) {
      const existing = existingBySku.get(row.sku);
      const targetWh = (row.warehouseCode && whByCode.get(row.warehouseCode.trim().toUpperCase())) || defaultWh;
      const safeOnHand = Math.max(0, Math.min(10000000, Math.round(Number(row.onHand) || 0)));

      if (existing) {
        const updates: Record<string, unknown> = {
          onHand: safeOnHand,
          updatedAt: serverTimestamp(),
        };
        if (row.title?.trim() && row.title.trim().length >= 2) {
          updates.title = clip(row.title.trim(), BLUEPRINT_LIMITS.maxTitleLength);
        }
        if (row.barcode?.trim() && row.barcode.trim().length >= 2) {
          updates.barcode = clip(row.barcode.trim(), BLUEPRINT_LIMITS.maxBarcodeLength);
        }
        if (row.category?.trim() && row.category.trim().length >= 2) {
          updates.category = clip(row.category.trim(), BLUEPRINT_LIMITS.maxCategoryLength);
        }
        if (row.primaryBin?.trim() && row.primaryBin.trim().length >= 2) {
          updates.primaryBin = clip(row.primaryBin.trim().toUpperCase(), BLUEPRINT_LIMITS.maxBinCodeLength);
        }
        if (typeof row.location === 'string' && row.location.trim()) {
          updates.location = clip(row.location.trim(), BLUEPRINT_LIMITS.maxLocationLength);
        }
        if (typeof row.imageFileName === 'string' && row.imageFileName.trim()) {
          updates.imageFileName = clip(row.imageFileName.trim(), BLUEPRINT_LIMITS.maxImageFileNameLength);
        }
        if (row.warehouseCode?.trim() && whByCode.has(row.warehouseCode.trim().toUpperCase())) {
          updates.warehouseId = targetWh.id;
          updates.warehouseCode = clip(targetWh.code, BLUEPRINT_LIMITS.maxWarehouseCodeLength);
        }
        if (typeof row.unitCost === 'number' && Number.isFinite(row.unitCost)) {
          updates.unitCost = Math.max(0, Math.min(1000000, row.unitCost));
        }
        if (typeof row.unitPrice === 'number' && Number.isFinite(row.unitPrice)) {
          updates.unitPrice = Math.max(0, Math.min(1000000, row.unitPrice));
        }
        if (typeof row.reorderPoint === 'number' && Number.isFinite(row.reorderPoint)) {
          updates.reorderPoint = Math.max(0, Math.min(10000000, Math.round(row.reorderPoint)));
        }
        batch.update(doc(db, 'tenants', params.tenantId, 'inventory', existing.id), updates);
        updatedCount += 1;
      } else {
        const newId = makeId('sku');
        const payload: Record<string, unknown> = {
          tenantId: params.tenantId,
          sku: row.sku,
          title: clip(row.title.trim(), BLUEPRINT_LIMITS.maxTitleLength),
          barcode: clip(
            row.barcode?.trim() || `890${Math.floor(100000000 + Math.random() * 899999999)}`,
            BLUEPRINT_LIMITS.maxBarcodeLength
          ),
          category: clip(row.category?.trim() || 'General', BLUEPRINT_LIMITS.maxCategoryLength),
          imageUrl: '',
          warehouseId: targetWh.id,
          warehouseCode: clip(targetWh.code, BLUEPRINT_LIMITS.maxWarehouseCodeLength),
          primaryBin: clip((row.primaryBin || 'A-01-R01').toUpperCase(), BLUEPRINT_LIMITS.maxBinCodeLength),
          unitCost: Math.max(0, Math.min(1000000, Number(row.unitCost) || 0)),
          unitPrice: Math.max(0, Math.min(1000000, Number(row.unitPrice) || 0)),
          weightLbs: Math.max(0, Math.min(100000, Number(row.weightLbs) || 1)),
          onHand: safeOnHand,
          reserved: 0,
          reorderPoint: Math.max(0, Math.min(10000000, Math.round(Number(row.reorderPoint) || 25))),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (row.location?.trim()) {
          payload.location = clip(row.location.trim(), BLUEPRINT_LIMITS.maxLocationLength);
        }
        if (row.imageFileName?.trim()) {
          payload.imageFileName = clip(row.imageFileName.trim(), BLUEPRINT_LIMITS.maxImageFileNameLength);
        }
        batch.set(doc(db, 'tenants', params.tenantId, 'inventory', newId), payload);
        createdCount += 1;
      }
    }

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `tenants/${params.tenantId}/inventory`);
    }
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'BULK_INVENTORY_IMPORT',
    entityType: 'Inventory',
    entityLabel: `${createdCount + updatedCount} SKUs`,
    details: `Bulk inventory upsert: ${createdCount} created, ${updatedCount} updated.`,
  });

  return { createdCount, updatedCount };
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
  fromParty?: string;
  toParty?: string;
  warehouseId: string;
  warehouseCode: string;
  expectedDate: string;
  itemsSummary: string;
  lineItems?: InboundLineItem[];
  targetSku?: string;
  targetBin?: string;
  totalUnits: number;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const id = makeId('po');
  const poNumber = `ASN-${Math.floor(7200 + Math.random() * 2700)}`;
  const path = `tenants/${params.tenantId}/inboundPos/${id}`;
  const cleanLineItems = (params.lineItems || [])
    .slice(0, 30)
    .filter((li) => li.sku.trim().length >= 2 && Number(li.quantity) >= 1)
    .map((li) => ({
      sku: clip(li.sku.trim().toUpperCase(), BLUEPRINT_LIMITS.maxSkuLength),
      title: clip(li.title.trim() || li.sku, BLUEPRINT_LIMITS.maxTitleLength),
      barcode: clip((li.barcode || '').trim(), BLUEPRINT_LIMITS.maxBarcodeLength),
      quantity: Math.max(1, Math.min(1000000, Math.round(Number(li.quantity) || 1))),
      receivedQty: Math.max(0, Math.min(1000000, Math.round(Number(li.receivedQty) || 0))),
      targetBin: clip((li.targetBin || '').trim().toUpperCase(), BLUEPRINT_LIMITS.maxBinCodeLength),
      location: clip((li.location || '').trim(), BLUEPRINT_LIMITS.maxLocationLength),
    }));

  const computedTotal =
    cleanLineItems.length > 0
      ? cleanLineItems.reduce((sum, li) => sum + li.quantity, 0)
      : Math.max(1, Number(params.totalUnits) || 1);

  const computedSummary =
    params.itemsSummary.trim() ||
    (cleanLineItems.length > 0
      ? cleanLineItems.map((li) => `${li.quantity}x ${li.sku}`).join(', ')
      : 'Inbound Shipment');

  const firstLine = cleanLineItems[0];

  const payload: Record<string, unknown> = {
    tenantId: params.tenantId,
    poNumber: clip(poNumber, BLUEPRINT_LIMITS.maxOrderNumberLength),
    supplierName: clip(params.fromParty || params.supplierName, BLUEPRINT_LIMITS.maxCustomerNameLength),
    warehouseId: params.warehouseId,
    warehouseCode: clip(params.warehouseCode, BLUEPRINT_LIMITS.maxWarehouseCodeLength),
    expectedDate: clip(params.expectedDate, BLUEPRINT_LIMITS.maxCutoffLength),
    itemsSummary: clip(computedSummary, BLUEPRINT_LIMITS.maxSummaryLength),
    totalUnits: computedTotal,
    receivedUnits: 0,
    status: 'Expected' as InboundStatus,
    createdByUid: params.actorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if ((params.fromParty || params.supplierName)?.trim()) {
    payload.fromParty = clip((params.fromParty || params.supplierName).trim(), BLUEPRINT_LIMITS.maxPartyNameLength);
  }
  if (params.toParty?.trim()) {
    payload.toParty = clip(params.toParty.trim(), BLUEPRINT_LIMITS.maxPartyNameLength);
  }
  if (cleanLineItems.length > 0) {
    payload.lineItems = cleanLineItems;
  }
  const effectiveTargetSku = params.targetSku?.trim() || firstLine?.sku;
  const effectiveTargetBin = params.targetBin?.trim() || firstLine?.targetBin;
  if (effectiveTargetSku) {
    payload.targetSku = clip(effectiveTargetSku.toUpperCase(), BLUEPRINT_LIMITS.maxSkuLength);
  }
  if (effectiveTargetBin) {
    payload.targetBin = clip(effectiveTargetBin.toUpperCase(), BLUEPRINT_LIMITS.maxBinCodeLength);
  }

  try {
    await setDoc(doc(db, 'tenants', params.tenantId, 'inboundPos', id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  const fromLabel = params.fromParty?.trim() || params.supplierName;
  const toLabel = params.toParty?.trim() ? `${params.warehouseCode} (${params.toParty.trim()})` : params.warehouseCode;
  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'ASN_CREATED',
    entityType: 'InboundPO',
    entityLabel: poNumber,
    details: `Scheduled inbound ASN from ${fromLabel} → ${toLabel} (${computedTotal} units).`,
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
  lineItems?: InboundLineItem[];
  itemPutAways?: Array<{
    sku: string;
    delta: number;
    targetBin?: string;
    matchedInventory?: InventoryItem;
    matchedBin?: WarehouseBin;
  }>;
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
  if (params.lineItems && params.lineItems.length > 0) {
    poUpdates.lineItems = params.lineItems.slice(0, 30).map((li) => ({
      sku: clip(li.sku.trim().toUpperCase(), BLUEPRINT_LIMITS.maxSkuLength),
      title: clip(li.title.trim() || li.sku, BLUEPRINT_LIMITS.maxTitleLength),
      barcode: clip((li.barcode || '').trim(), BLUEPRINT_LIMITS.maxBarcodeLength),
      quantity: Math.max(1, Math.min(1000000, Math.round(Number(li.quantity) || 1))),
      receivedQty: Math.max(0, Math.min(1000000, Math.round(Number(li.receivedQty) || 0))),
      targetBin: clip((li.targetBin || '').trim().toUpperCase(), BLUEPRINT_LIMITS.maxBinCodeLength),
      location: clip((li.location || '').trim(), BLUEPRINT_LIMITS.maxLocationLength),
    }));
  }
  batch.update(doc(db, 'tenants', params.tenantId, 'inboundPos', params.poId), poUpdates);

  const putAwayAuditParts: string[] = [];
  let totalDeltaApplied = 0;

  if (params.itemPutAways && params.itemPutAways.length > 0) {
    for (const pa of params.itemPutAways) {
      if (pa.delta <= 0) continue;
      totalDeltaApplied += pa.delta;
      if (pa.matchedInventory) {
        const invUpdate: Record<string, unknown> = {
          onHand: Math.min(10000000, pa.matchedInventory.onHand + pa.delta),
          updatedAt: serverTimestamp(),
        };
        if (pa.targetBin?.trim()) {
          invUpdate.primaryBin = clip(pa.targetBin.trim().toUpperCase(), BLUEPRINT_LIMITS.maxBinCodeLength);
        }
        batch.update(doc(db, 'tenants', params.tenantId, 'inventory', pa.matchedInventory.id), invUpdate);
        putAwayAuditParts.push(`+${pa.delta} ${pa.sku}`);
      }
      if (pa.matchedBin) {
        const nextBinUnits = Math.min(pa.matchedBin.maxUnits, pa.matchedBin.currentUnits + pa.delta);
        batch.update(doc(db, 'tenants', params.tenantId, 'bins', pa.matchedBin.id), {
          currentUnits: nextBinUnits,
          primarySku: clip((pa.sku || pa.matchedBin.primarySku || '').toUpperCase(), BLUEPRINT_LIMITS.maxSkuLength),
          status: (pa.matchedBin.status === 'Locked' ? 'Locked' : nextBinUnits > 0 ? 'Occupied' : 'Available') as BinStatus,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } else if (delta > 0) {
    totalDeltaApplied = delta;
    if (params.matchedInventory) {
      const invUpdate: Record<string, unknown> = {
        onHand: Math.min(10000000, params.matchedInventory.onHand + delta),
        updatedAt: serverTimestamp(),
      };
      if (params.targetBin?.trim()) {
        invUpdate.primaryBin = clip(params.targetBin.trim().toUpperCase(), BLUEPRINT_LIMITS.maxBinCodeLength);
      }
      batch.update(doc(db, 'tenants', params.tenantId, 'inventory', params.matchedInventory.id), invUpdate);
      putAwayAuditParts.push(`+${delta} ${params.matchedInventory.sku}`);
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
  }

  if (totalDeltaApplied > 0 && params.matchedWarehouse) {
    batch.update(doc(db, 'tenants', params.tenantId, 'warehouses', params.matchedWarehouse.id), {
      occupiedUnits: Math.min(10000000, params.matchedWarehouse.occupiedUnits + totalDeltaApplied),
      updatedAt: serverTimestamp(),
    });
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
      putAwayAuditParts.length > 0 ? ` · put away ${putAwayAuditParts.join(', ')}` : ''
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

async function sha256Hex(raw: string): Promise<string> {
  const bytes = new TextEncoder().encode(raw);
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateSecureBrandSecret(): { rawKey: string; keyPrefix: string } {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const token = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const rawKey = `gdl_live_${token}`;
  return {
    rawKey,
    keyPrefix: rawKey.slice(0, 17),
  };
}

export async function createTenantApiKey(params: {
  tenantId: string;
  name: string;
  brandName: string;
  scopes: ApiKeyScope[];
  webhookCallbackUrl?: string;
  actorUid: string;
  actorName: string;
}): Promise<{ keyId: string; rawKey: string }> {
  const keyId = makeId('key');
  const path = `tenants/${params.tenantId}/apiKeys/${keyId}`;
  const { rawKey, keyPrefix } = generateSecureBrandSecret();
  const keyHash = await sha256Hex(rawKey);
  const cleanScopes = (params.scopes.length > 0 ? params.scopes : (['inventory:read'] as ApiKeyScope[])).slice(0, 8);

  const payload: Record<string, unknown> = {
    tenantId: params.tenantId,
    name: clip(params.name, 80),
    brandName: clip(params.brandName, 80),
    keyPrefix,
    keyHash,
    scopes: cleanScopes,
    status: 'Active',
    createdByUid: params.actorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.webhookCallbackUrl?.trim()) {
    payload.webhookCallbackUrl = clip(params.webhookCallbackUrl.trim(), 240);
  }

  try {
    await setDoc(doc(db, 'tenants', params.tenantId, 'apiKeys', keyId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'API_KEY_CREATED',
    entityType: 'ApiKey',
    entityLabel: clip(params.brandName, 80),
    details: `Issued Brand API key ${keyPrefix}... (${cleanScopes.join(', ')}).`,
  });

  return { keyId, rawKey };
}

export async function toggleTenantApiKeyStatus(params: {
  tenantId: string;
  apiKey: TenantApiKey;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const nextStatus = params.apiKey.status === 'Active' ? 'Revoked' : 'Active';
  const path = `tenants/${params.tenantId}/apiKeys/${params.apiKey.id}`;
  try {
    await updateDoc(doc(db, 'tenants', params.tenantId, 'apiKeys', params.apiKey.id), {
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
    actionType: 'API_KEY_UPDATED',
    entityType: 'ApiKey',
    entityLabel: params.apiKey.brandName,
    details: `Changed API key ${params.apiKey.keyPrefix}... status to ${nextStatus}.`,
  });
}

export async function deleteTenantApiKey(params: {
  tenantId: string;
  apiKey: TenantApiKey;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const path = `tenants/${params.tenantId}/apiKeys/${params.apiKey.id}`;
  try {
    await deleteDoc(doc(db, 'tenants', params.tenantId, 'apiKeys', params.apiKey.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'API_KEY_DELETED',
    entityType: 'ApiKey',
    entityLabel: params.apiKey.brandName,
    details: `Deleted API key ${params.apiKey.keyPrefix}...`,
  });
}

export type BrandApiEndpoint =
  | 'GET /v1/inventory'
  | 'POST /v1/inventory/bulk'
  | 'POST /v1/orders'
  | 'POST /v1/inbound';

export async function executeBrandApiRequest(params: {
  tenantId: string;
  rawApiKey: string;
  endpoint: BrandApiEndpoint;
  bodyJson?: string;
  apiKeys: TenantApiKey[];
  inventory: InventoryItem[];
  warehouses: Warehouse[];
  actorUid: string;
  actorName: string;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  const cleanKey = params.rawApiKey.trim();
  if (!cleanKey.startsWith('gdl_live_')) {
    return {
      status: 401,
      body: { error: 'Unauthorized', message: 'Provide a valid Brand API key starting with gdl_live_.' },
    };
  }
  const incomingHash = await sha256Hex(cleanKey);
  const matchedKey = params.apiKeys.find((k) => k.keyHash === incomingHash);
  if (!matchedKey) {
    return {
      status: 401,
      body: { error: 'Unauthorized', message: 'API key did not match any key in this workspace.' },
    };
  }
  if (matchedKey.status !== 'Active') {
    return {
      status: 403,
      body: { error: 'Forbidden', message: `API key ${matchedKey.keyPrefix}... is currently Revoked.` },
    };
  }

  const requiredScopeMap: Record<BrandApiEndpoint, ApiKeyScope> = {
    'GET /v1/inventory': 'inventory:read',
    'POST /v1/inventory/bulk': 'inventory:write',
    'POST /v1/orders': 'orders:write',
    'POST /v1/inbound': 'inbound:write',
  };
  const neededScope = requiredScopeMap[params.endpoint];
  if (!matchedKey.scopes.includes(neededScope)) {
    return {
      status: 403,
      body: {
        error: 'Insufficient Scope',
        message: `Key '${matchedKey.name}' requires '${neededScope}' permission.`,
      },
    };
  }

  if (params.endpoint === 'GET /v1/inventory') {
    return {
      status: 200,
      body: {
        ok: true,
        brand: matchedKey.brandName,
        count: params.inventory.length,
        items: params.inventory.map((i) => ({
          sku: i.sku,
          title: i.title,
          barcode: i.barcode,
          warehouseCode: i.warehouseCode,
          primaryBin: i.primaryBin,
          location: i.location || '',
          onHand: i.onHand,
          reserved: i.reserved,
          available: Math.max(0, i.onHand - i.reserved),
          unitPrice: i.unitPrice,
        })),
      },
    };
  }

  let parsedBody: Record<string, unknown> = {};
  try {
    parsedBody = params.bodyJson?.trim() ? (JSON.parse(params.bodyJson) as Record<string, unknown>) : {};
  } catch {
    return {
      status: 400,
      body: { error: 'Bad Request', message: 'Invalid JSON request payload.' },
    };
  }

  const wh =
    params.warehouses.find((w) => w.code === String(parsedBody.warehouseCode || '').toUpperCase()) ||
    params.warehouses[0];
  if (!wh) {
    return {
      status: 422,
      body: { error: 'Unprocessable Entity', message: 'No warehouse exists in this tenant.' },
    };
  }

  if (params.endpoint === 'POST /v1/inventory/bulk') {
    const rawItems = Array.isArray(parsedBody.items) ? (parsedBody.items as BulkInventoryRowInput[]) : [];
    const result = await bulkUpsertInventoryItems({
      tenantId: params.tenantId,
      rows: rawItems,
      existingInventory: params.inventory,
      warehouses: params.warehouses,
      actorUid: params.actorUid,
      actorName: `${matchedKey.brandName} (API)`,
    });
    return {
      status: 200,
      body: { ok: true, endpoint: params.endpoint, ...result },
    };
  }

  if (params.endpoint === 'POST /v1/orders') {
    const sku = String(parsedBody.sku || params.inventory[0]?.sku || '').trim().toUpperCase();
    const qty = Math.max(1, Number(parsedBody.quantity) || 1);
    const matchedSku = params.inventory.find((i) => i.sku.toUpperCase() === sku);
    await createOrder({
      tenantId: params.tenantId,
      customerName: String(parsedBody.customerName || `${matchedKey.brandName} Customer`),
      shippingCity: String(parsedBody.shippingCity || 'Cairo'),
      shippingCountry: String(parsedBody.shippingCountry || 'Egypt'),
      channel: 'API Webhook',
      warehouseId: wh.id,
      warehouseCode: wh.code,
      priority: 'Express',
      carrier: String(parsedBody.carrier || 'Aramex'),
      itemsSummary: matchedSku ? `${qty}x ${matchedSku.sku}` : String(parsedBody.itemsSummary || 'API Order'),
      lineItems: matchedSku
        ? [
            {
              inventoryItemId: matchedSku.id,
              sku: matchedSku.sku,
              title: matchedSku.title,
              quantity: qty,
              unitPrice: matchedSku.unitPrice,
            },
          ]
        : undefined,
      inventory: params.inventory,
      totalUnits: qty,
      totalValue: Number(parsedBody.totalValue) || (matchedSku ? matchedSku.unitPrice * qty : 100),
      actorUid: params.actorUid,
      actorName: `${matchedKey.brandName} (API)`,
    });
    return {
      status: 201,
      body: { ok: true, endpoint: params.endpoint, sku: matchedSku?.sku || null, units: qty, warehouseCode: wh.code },
    };
  }

  // POST /v1/inbound
  const inboundItems = Array.isArray(parsedBody.lineItems)
    ? (parsedBody.lineItems as InboundLineItem[])
    : [];
  const total =
    inboundItems.length > 0
      ? inboundItems.reduce((s, li) => s + Math.max(1, Number(li.quantity) || 1), 0)
      : Math.max(1, Number(parsedBody.totalUnits) || 10);

  await createInboundPO({
    tenantId: params.tenantId,
    supplierName: String(parsedBody.fromParty || matchedKey.brandName),
    fromParty: String(parsedBody.fromParty || matchedKey.brandName),
    toParty: String(parsedBody.toParty || wh.name),
    warehouseId: wh.id,
    warehouseCode: wh.code,
    expectedDate: String(parsedBody.expectedDate || new Date().toISOString().slice(0, 10)),
    itemsSummary: String(parsedBody.itemsSummary || ''),
    lineItems: inboundItems,
    totalUnits: total,
    actorUid: params.actorUid,
    actorName: `${matchedKey.brandName} (API)`,
  });
  return {
    status: 201,
    body: {
      ok: true,
      endpoint: params.endpoint,
      fromParty: String(parsedBody.fromParty || matchedKey.brandName),
      warehouseCode: wh.code,
      totalUnits: total,
    },
  };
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
    'apiKeys',
    'shipmentManifests',
    'holdItems',
    'supportTickets',
    'automationRules',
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

// ============================================================================
// COMMERCIAL SHIPMENTS, HOLD LIST, CUSTOMER SUPPORT & AUTOMATION RULES
// ============================================================================

export function evaluateFulfillmentRules(params: {
  rules: FulfillmentRule[];
  warehouses: Warehouse[];
  shippingCountry: string;
  channel: OrderChannel;
  priority: OrderPriority;
  totalValue: number;
  totalUnits: number;
  defaultCarrier: string;
  defaultWarehouse: Warehouse;
}): {
  carrier: string;
  warehouse: Warehouse;
  requireSignature: boolean;
  autoHoldReason: string | null;
  matchedRuleNames: string[];
} {
  let carrier = params.defaultCarrier;
  let warehouse = params.defaultWarehouse;
  let requireSignature = false;
  let autoHoldReason: string | null = null;
  const matchedRuleNames: string[] = [];

  for (const rule of params.rules) {
    if (!rule.enabled) continue;
    const cond = rule.conditionValue.trim().toLowerCase();
    let matches = false;

    if (rule.conditionField === 'country') {
      matches = params.shippingCountry.trim().toLowerCase().includes(cond);
    } else if (rule.conditionField === 'channel') {
      matches = params.channel.trim().toLowerCase() === cond;
    } else if (rule.conditionField === 'priority') {
      matches = params.priority.trim().toLowerCase() === cond;
    } else if (rule.conditionField === 'minValue') {
      const minV = Number(rule.conditionValue);
      matches = Number.isFinite(minV) && params.totalValue >= minV;
    } else if (rule.conditionField === 'minUnits') {
      const minU = Number(rule.conditionValue);
      matches = Number.isFinite(minU) && params.totalUnits >= minU;
    }

    if (!matches) continue;
    matchedRuleNames.push(rule.name);

    if (rule.actionType === 'assign_carrier' && rule.actionValue.trim()) {
      carrier = rule.actionValue.trim();
    } else if (rule.actionType === 'assign_warehouse') {
      const targetWh = params.warehouses.find(
        (w) => w.code.trim().toUpperCase() === rule.actionValue.trim().toUpperCase()
      );
      if (targetWh) warehouse = targetWh;
    } else if (rule.actionType === 'require_signature') {
      requireSignature = true;
    } else if (rule.actionType === 'auto_hold') {
      autoHoldReason = rule.actionValue.trim() || `Triggered automation rule: ${rule.name}`;
    }
  }

  return { carrier, warehouse, requireSignature, autoHoldReason, matchedRuleNames };
}

export async function createShipmentManifest(params: {
  tenantId: string;
  scanDate: string;
  carrierCompany: string;
  courierRepName?: string;
  courierRepPhone?: string;
  actorUid: string;
  actorName: string;
}): Promise<string> {
  const id = makeId('man');
  const datePart = (params.scanDate || new Date().toISOString().slice(0, 10)).replace(/-/g, '').slice(2);
  const manifestNumber = clip(`MAN-${datePart}-${Math.floor(100 + Math.random() * 899)}`, 40);
  const path = `tenants/${params.tenantId}/shipmentManifests/${id}`;

  try {
    await setDoc(doc(db, 'tenants', params.tenantId, 'shipmentManifests', id), {
      tenantId: params.tenantId,
      manifestNumber,
      scanDate: clip(params.scanDate || new Date().toISOString().slice(0, 10), 20),
      carrierCompany: clip(params.carrierCompany || 'Aramex', 80),
      courierRepName: clip(params.courierRepName || '', 100),
      courierRepPhone: clip(params.courierRepPhone || '', 40),
      signatureDataUrl: '',
      status: 'Scanning',
      scannedItems: [],
      blockedAttempts: [],
      totalPackages: 0,
      handedOverAtIso: '',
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
    actionType: 'MANIFEST_OPENED',
    entityType: 'Shipment',
    entityLabel: manifestNumber,
    details: `Opened dispatch scan sheet for ${params.carrierCompany} on ${params.scanDate}.`,
  });

  return id;
}

export async function recordManifestScan(params: {
  tenantId: string;
  manifest: ShipmentManifest;
  scannedItem: ManifestScannedItem;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const path = `tenants/${params.tenantId}/shipmentManifests/${params.manifest.id}`;
  const cleanTracking = clip(params.scannedItem.trackingNumber.trim().toUpperCase(), 64);
  const nextItems: ManifestScannedItem[] = [
    {
      trackingNumber: cleanTracking,
      orderId: clip(params.scannedItem.orderId || '', 128),
      orderNumber: clip(params.scannedItem.orderNumber || cleanTracking, 40),
      customerName: clip(params.scannedItem.customerName || 'Walk-in / External', 100),
      city: clip(params.scannedItem.city || '-', 80),
      units: Math.max(1, Math.round(Number(params.scannedItem.units) || 1)),
      weightLbs: Math.max(0, Number(params.scannedItem.weightLbs) || 1),
      scannedAtIso: params.scannedItem.scannedAtIso || new Date().toISOString(),
    },
    ...params.manifest.scannedItems,
  ].slice(0, 150);

  try {
    await updateDoc(doc(db, 'tenants', params.tenantId, 'shipmentManifests', params.manifest.id), {
      scannedItems: nextItems,
      totalPackages: nextItems.length,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'PACKAGE_SCANNED',
    entityType: 'Shipment',
    entityLabel: params.manifest.manifestNumber,
    details: `Scanned ${cleanTracking} (${params.scannedItem.orderNumber}) into ${params.manifest.carrierCompany} manifest.`,
  });
}

export async function removeManifestScannedItem(params: {
  tenantId: string;
  manifest: ShipmentManifest;
  trackingNumber: string;
}): Promise<void> {
  const path = `tenants/${params.tenantId}/shipmentManifests/${params.manifest.id}`;
  const target = params.trackingNumber.trim().toUpperCase();
  const nextItems = params.manifest.scannedItems.filter(
    (item) => item.trackingNumber.trim().toUpperCase() !== target
  );
  try {
    await updateDoc(doc(db, 'tenants', params.tenantId, 'shipmentManifests', params.manifest.id), {
      scannedItems: nextItems,
      totalPackages: nextItems.length,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recordBlockedHoldScan(params: {
  tenantId: string;
  manifest: ShipmentManifest;
  trackingNumber: string;
  holdEntry: ShipmentHoldEntry;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const path = `tenants/${params.tenantId}/shipmentManifests/${params.manifest.id}`;
  const attempt: ManifestBlockedAttempt = {
    trackingNumber: clip(params.trackingNumber.trim().toUpperCase(), 64),
    holdCategory: params.holdEntry.category,
    holdReason: clip(params.holdEntry.reason, 240),
    attemptedAtIso: new Date().toISOString(),
  };
  const nextBlocked = [attempt, ...params.manifest.blockedAttempts].slice(0, 60);

  try {
    await updateDoc(doc(db, 'tenants', params.tenantId, 'shipmentManifests', params.manifest.id), {
      blockedAttempts: nextBlocked,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'DISPATCH_HOLD_BLOCKED',
    entityType: 'Hold',
    entityLabel: attempt.trackingNumber,
    details: `Blocked dispatch scan on ${params.manifest.manifestNumber}: [${params.holdEntry.category}] ${params.holdEntry.reason}`,
  });
}

export async function completeManifestHandover(params: {
  tenantId: string;
  manifest: ShipmentManifest;
  carrierCompany: string;
  courierRepName: string;
  courierRepPhone: string;
  signatureDataUrl: string;
  orders: FulfillmentOrder[];
  inventory: InventoryItem[];
  actorUid: string;
  actorName: string;
}): Promise<{ shippedOrdersCount: number }> {
  const path = `tenants/${params.tenantId}/shipmentManifests/${params.manifest.id}`;
  if (params.signatureDataUrl.length > BLUEPRINT_LIMITS.maxSignatureLength) {
    throw new Error('Signature image exceeds allowed storage budget. Please sign again cleanly.');
  }

  const cleanCarrier = clip(params.carrierCompany.trim(), 80);
  const cleanRepName = clip(params.courierRepName.trim(), 100);
  const cleanRepPhone = clip(params.courierRepPhone.trim(), 40);
  const handedOverAtIso = new Date().toISOString();

  const batch = writeBatch(db);
  batch.update(doc(db, 'tenants', params.tenantId, 'shipmentManifests', params.manifest.id), {
    carrierCompany: cleanCarrier,
    courierRepName: cleanRepName,
    courierRepPhone: cleanRepPhone,
    signatureDataUrl: params.signatureDataUrl,
    status: 'Handed Over',
    handedOverAtIso,
    updatedAt: serverTimestamp(),
  });

  let shippedOrdersCount = 0;
  const invAdjustments = new Map<string, { item: InventoryItem; qty: number }>();
  const matchedOrderIds = new Set<string>();

  for (const scan of params.manifest.scannedItems) {
    const matchedOrder = params.orders.find(
      (o) =>
        (scan.orderId && o.id === scan.orderId) ||
        o.orderNumber.toUpperCase() === scan.orderNumber.toUpperCase() ||
        (o.trackingNumber && o.trackingNumber.toUpperCase() === scan.trackingNumber.toUpperCase())
    );
    if (matchedOrder && matchedOrder.stage !== 'Shipped' && !matchedOrderIds.has(matchedOrder.id)) {
      matchedOrderIds.add(matchedOrder.id);
      shippedOrdersCount += 1;
      batch.update(doc(db, 'tenants', params.tenantId, 'orders', matchedOrder.id), {
        stage: 'Shipped',
        carrier: clip(cleanCarrier, BLUEPRINT_LIMITS.maxCarrierLength),
        trackingNumber: clip(scan.trackingNumber, BLUEPRINT_LIMITS.maxTrackingLength),
        updatedAt: serverTimestamp(),
      });

      if (matchedOrder.lineItems && matchedOrder.lineItems.length > 0) {
        for (const line of matchedOrder.lineItems) {
          const invItem = params.inventory.find(
            (item) => item.id === line.inventoryItemId || item.sku.toUpperCase() === line.sku.toUpperCase()
          );
          if (invItem) {
            const prev = invAdjustments.get(invItem.id) ?? { item: invItem, qty: 0 };
            prev.qty += line.quantity;
            invAdjustments.set(invItem.id, prev);
          }
        }
      }
    }
  }

  for (const { item, qty } of invAdjustments.values()) {
    batch.update(doc(db, 'tenants', params.tenantId, 'inventory', item.id), {
      onHand: Math.max(0, item.onHand - qty),
      reserved: Math.max(0, item.reserved - qty),
      updatedAt: serverTimestamp(),
    });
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
    actionType: 'MANIFEST_HANDED_OVER',
    entityType: 'Shipment',
    entityLabel: params.manifest.manifestNumber,
    details: `Handed over ${params.manifest.totalPackages} packages to ${cleanCarrier} (Rep: ${cleanRepName}); marked ${shippedOrdersCount} orders Shipped.`,
  });

  return { shippedOrdersCount };
}

export async function reopenShipmentManifest(params: {
  tenantId: string;
  manifest: ShipmentManifest;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const path = `tenants/${params.tenantId}/shipmentManifests/${params.manifest.id}`;
  try {
    await updateDoc(doc(db, 'tenants', params.tenantId, 'shipmentManifests', params.manifest.id), {
      status: 'Scanning',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'MANIFEST_REOPENED',
    entityType: 'Shipment',
    entityLabel: params.manifest.manifestNumber,
    details: `Reopened manifest ${params.manifest.manifestNumber} (${params.manifest.scanDate}) for additional dispatch scans.`,
  });
}

export async function addTrackingToHoldList(params: {
  tenantId: string;
  trackingNumber: string;
  orderId?: string;
  orderNumber?: string;
  category: HoldCategory;
  reason: string;
  actorUid: string;
  actorName: string;
}): Promise<string> {
  const id = makeId('hold');
  const cleanTracking = clip(params.trackingNumber.trim().toUpperCase(), 64);
  const path = `tenants/${params.tenantId}/holdItems/${id}`;

  try {
    await setDoc(doc(db, 'tenants', params.tenantId, 'holdItems', id), {
      tenantId: params.tenantId,
      trackingNumber: cleanTracking,
      orderId: clip(params.orderId || '', 128),
      orderNumber: clip((params.orderNumber || '').toUpperCase(), 40),
      category: params.category,
      reason: clip(params.reason, BLUEPRINT_LIMITS.maxHoldReasonLength),
      status: 'Active',
      createdByUid: params.actorUid,
      createdByName: clip(params.actorName, BLUEPRINT_LIMITS.maxDisplayNameLength),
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
    actionType: 'HOLD_CREATED',
    entityType: 'Hold',
    entityLabel: cleanTracking,
    details: `Placed ${cleanTracking} on dispatch Hold List [${params.category}]: ${params.reason}`,
  });

  return id;
}

export async function releaseHoldEntry(params: {
  tenantId: string;
  holdEntry: ShipmentHoldEntry;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const path = `tenants/${params.tenantId}/holdItems/${params.holdEntry.id}`;
  const nextStatus = params.holdEntry.status === 'Active' ? 'Released' : 'Active';
  try {
    await updateDoc(doc(db, 'tenants', params.tenantId, 'holdItems', params.holdEntry.id), {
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
    actionType: nextStatus === 'Released' ? 'HOLD_RELEASED' : 'HOLD_REACTIVATED',
    entityType: 'Hold',
    entityLabel: params.holdEntry.trackingNumber,
    details: `Changed hold status for ${params.holdEntry.trackingNumber} to ${nextStatus}.`,
  });
}

export async function deleteHoldEntry(params: {
  tenantId: string;
  holdEntry: ShipmentHoldEntry;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const path = `tenants/${params.tenantId}/holdItems/${params.holdEntry.id}`;
  try {
    await deleteDoc(doc(db, 'tenants', params.tenantId, 'holdItems', params.holdEntry.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'HOLD_DELETED',
    entityType: 'Hold',
    entityLabel: params.holdEntry.trackingNumber,
    details: `Removed ${params.holdEntry.trackingNumber} from Hold List.`,
  });
}

export async function createSupportTicket(params: {
  tenantId: string;
  orderId?: string;
  orderNumber?: string;
  trackingNumber?: string;
  customerName: string;
  customerContact?: string;
  category: SupportCategory;
  priority: SupportPriority;
  subject: string;
  initialNote: string;
  actorUid: string;
  actorName: string;
}): Promise<string> {
  const id = makeId('tkt');
  const ticketNumber = clip(`TKT-${Math.floor(3000 + Math.random() * 6999)}`, 40);
  const path = `tenants/${params.tenantId}/supportTickets/${id}`;
  const notes: SupportTicketNote[] = params.initialNote.trim()
    ? [
        {
          authorName: clip(params.actorName, 80),
          text: clip(params.initialNote.trim(), 300),
          createdAtIso: new Date().toISOString(),
        },
      ]
    : [];

  try {
    await setDoc(doc(db, 'tenants', params.tenantId, 'supportTickets', id), {
      tenantId: params.tenantId,
      ticketNumber,
      orderId: clip(params.orderId || '', 128),
      orderNumber: clip((params.orderNumber || '').toUpperCase(), 40),
      trackingNumber: clip((params.trackingNumber || '').toUpperCase(), 64),
      customerName: clip(params.customerName, 100),
      customerContact: clip(params.customerContact || '', 120),
      category: params.category,
      priority: params.priority,
      status: 'Open',
      resolution: 'None',
      subject: clip(params.subject, BLUEPRINT_LIMITS.maxTicketSubjectLength),
      notes,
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
    actionType: 'SUPPORT_TICKET_OPENED',
    entityType: 'Support',
    entityLabel: ticketNumber,
    details: `Opened ${params.priority} support ticket (${params.category}) for ${params.customerName}: ${params.subject}`,
  });

  return id;
}

export async function addSupportTicketNote(params: {
  tenantId: string;
  ticket: SupportTicket;
  noteText: string;
  nextStatus?: SupportStatus;
  nextResolution?: SupportResolution;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const path = `tenants/${params.tenantId}/supportTickets/${params.ticket.id}`;
  const nextNotes: SupportTicketNote[] = params.noteText.trim()
    ? [
        ...params.ticket.notes,
        {
          authorName: clip(params.actorName, 80),
          text: clip(params.noteText.trim(), 300),
          createdAtIso: new Date().toISOString(),
        },
      ].slice(-40)
    : params.ticket.notes;

  const updates: Record<string, unknown> = {
    notes: nextNotes,
    updatedAt: serverTimestamp(),
  };
  if (params.nextStatus) updates.status = params.nextStatus;
  if (params.nextResolution) updates.resolution = params.nextResolution;

  try {
    await updateDoc(doc(db, 'tenants', params.tenantId, 'supportTickets', params.ticket.id), updates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actionType: 'SUPPORT_TICKET_UPDATED',
    entityType: 'Support',
    entityLabel: params.ticket.ticketNumber,
    details: `Updated ticket ${params.ticket.ticketNumber} (${params.nextStatus || params.ticket.status}, ${params.nextResolution || params.ticket.resolution}).`,
  });
}

export async function triggerTicketReshipOrder(params: {
  tenantId: string;
  ticket: SupportTicket;
  sourceOrder: FulfillmentOrder;
  inventory: InventoryItem[];
  actorUid: string;
  actorName: string;
}): Promise<void> {
  await createOrder({
    tenantId: params.tenantId,
    customerName: `${params.sourceOrder.customerName} (Reship)`,
    shippingCity: params.sourceOrder.shippingCity,
    shippingCountry: params.sourceOrder.shippingCountry,
    channel: 'Manual',
    warehouseId: params.sourceOrder.warehouseId,
    warehouseCode: params.sourceOrder.warehouseCode,
    priority: 'SLA Critical',
    carrier: params.sourceOrder.carrier,
    itemsSummary: `Reship (${params.ticket.ticketNumber}): ${params.sourceOrder.itemsSummary}`,
    lineItems: params.sourceOrder.lineItems,
    inventory: params.inventory,
    totalUnits: params.sourceOrder.totalUnits,
    totalValue: 0,
    actorUid: params.actorUid,
    actorName: params.actorName,
  });

  await addSupportTicketNote({
    tenantId: params.tenantId,
    ticket: params.ticket,
    noteText: `Created SLA Critical replacement reshipment for original order ${params.sourceOrder.orderNumber}.`,
    nextStatus: 'Resolved',
    nextResolution: 'Reshipped',
    actorUid: params.actorUid,
    actorName: params.actorName,
  });
}

export async function createFulfillmentRule(params: {
  tenantId: string;
  name: string;
  conditionField: RuleConditionField;
  conditionValue: string;
  actionType: RuleActionType;
  actionValue: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const id = makeId('rule');
  const path = `tenants/${params.tenantId}/automationRules/${id}`;
  try {
    await setDoc(doc(db, 'tenants', params.tenantId, 'automationRules', id), {
      tenantId: params.tenantId,
      name: clip(params.name, BLUEPRINT_LIMITS.maxRuleNameLength),
      enabled: true,
      conditionField: params.conditionField,
      conditionValue: clip(params.conditionValue, 80),
      actionType: params.actionType,
      actionValue: clip(params.actionValue, 80),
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
    actionType: 'AUTOMATION_RULE_CREATED',
    entityType: 'Rule',
    entityLabel: clip(params.name, 80),
    details: `Created rule: IF ${params.conditionField} matches "${params.conditionValue}" THEN ${params.actionType} -> "${params.actionValue}".`,
  });
}

export async function toggleFulfillmentRule(params: {
  tenantId: string;
  rule: FulfillmentRule;
}): Promise<void> {
  const path = `tenants/${params.tenantId}/automationRules/${params.rule.id}`;
  try {
    await updateDoc(doc(db, 'tenants', params.tenantId, 'automationRules', params.rule.id), {
      enabled: !params.rule.enabled,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteFulfillmentRule(params: {
  tenantId: string;
  rule: FulfillmentRule;
}): Promise<void> {
  const path = `tenants/${params.tenantId}/automationRules/${params.rule.id}`;
  try {
    await deleteDoc(doc(db, 'tenants', params.tenantId, 'automationRules', params.rule.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// REAL LIVE NETWORK DIAGNOSTICS (DNS-over-HTTPS & HMAC-SHA256 WEBHOOK TEST)
// ============================================================================

export async function verifyDomainDnsLive(rawDomainInput: string): Promise<DomainDnsDiagnostic> {
  const cleanedHost = rawDomainInput
    .trim()
    .replace(/^https?:\/\//i, '')
    .split('/')[0]
    .trim();

  const checkedAtIso = new Date().toISOString();
  if (!cleanedHost) {
    return {
      hostname: '(empty)',
      checkedAtIso,
      aRecords: [],
      cnameRecords: [],
      dnsStatus: 'Lookup Error',
      httpReachable: false,
      httpLatencyMs: 0,
      httpNote: 'No domain hostname provided.',
    };
  }

  let aRecords: string[] = [];
  let cnameRecords: string[] = [];
  let dnsStatus: DomainDnsDiagnostic['dnsStatus'] = 'NXDOMAIN / Missing';

  try {
    const [aRes, cnameRes] = await Promise.all([
      fetch(`https://dns.google/resolve?name=${encodeURIComponent(cleanedHost)}&type=A`),
      fetch(`https://dns.google/resolve?name=${encodeURIComponent(cleanedHost)}&type=CNAME`),
    ]);
    const aJson = (await aRes.json()) as { Status?: number; Answer?: Array<{ type: number; data: string }> };
    const cnameJson = (await cnameRes.json()) as { Status?: number; Answer?: Array<{ type: number; data: string }> };

    aRecords = (aJson.Answer || []).filter((r) => r.type === 1).map((r) => r.data);
    cnameRecords = (cnameJson.Answer || []).filter((r) => r.type === 5).map((r) => r.data);

    if (aRecords.length > 0 || cnameRecords.length > 0 || aJson.Status === 0) {
      dnsStatus = aRecords.length > 0 || cnameRecords.length > 0 ? 'Resolved' : 'NXDOMAIN / Missing';
    }
  } catch (err) {
    dnsStatus = 'Lookup Error';
    return {
      hostname: cleanedHost,
      checkedAtIso,
      aRecords: [],
      cnameRecords: [],
      dnsStatus,
      httpReachable: false,
      httpLatencyMs: 0,
      httpNote: err instanceof Error ? err.message : 'DNS lookup request failed.',
    };
  }

  const t0 = performance.now();
  let httpReachable = false;
  let httpNote = '';
  try {
    await fetch(`https://${cleanedHost}`, { mode: 'no-cors', cache: 'no-store' });
    httpReachable = true;
    httpNote = 'HTTPS TLS handshake succeeded (opaque browser no-cors probe).';
  } catch (err) {
    httpReachable = false;
    httpNote = err instanceof Error ? `HTTPS probe failed: ${err.message}` : 'Host unreachable over HTTPS.';
  }
  const httpLatencyMs = Math.round(performance.now() - t0);

  return {
    hostname: cleanedHost,
    checkedAtIso,
    aRecords,
    cnameRecords,
    dnsStatus,
    httpReachable,
    httpLatencyMs,
    httpNote,
  };
}

export async function dispatchSignedWebhookTest(params: {
  url: string;
  secret: string;
  payload: Record<string, unknown>;
}): Promise<WebhookDispatchDiagnostic> {
  const sentAtIso = new Date().toISOString();
  const bodyString = JSON.stringify({ ...params.payload, sentAtIso });

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(params.secret || 'gadolyo_webhook_secret'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, encoder.encode(bodyString));
  const sigHex = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const signatureHeader = `sha256=${sigHex}`;

  const t0 = performance.now();
  try {
    const res = await fetch(params.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Gadolyo-Signature': signatureHeader,
        'X-Gadolyo-Event': String(params.payload.event || 'wms.ping'),
      },
      body: bodyString,
    });
    const latencyMs = Math.round(performance.now() - t0);
    let preview = '';
    try {
      preview = (await res.text()).slice(0, 240);
    } catch {
      preview = '(no response body)';
    }
    return {
      url: params.url,
      sentAtIso,
      signatureHeader,
      delivered: res.ok,
      httpStatus: res.status,
      latencyMs,
      responsePreview: preview || `HTTP ${res.status} ${res.statusText}`,
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - t0);
    return {
      url: params.url,
      sentAtIso,
      signatureHeader,
      delivered: false,
      httpStatus: null,
      latencyMs,
      responsePreview:
        err instanceof Error
          ? `${err.message} (Check endpoint HTTPS availability and CORS headers on the receiving server)`
          : 'Network error dispatching webhook.',
    };
  }
}


