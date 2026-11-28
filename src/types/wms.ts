import type { Timestamp } from 'firebase/firestore';

export type TenantPlan = 'Starter' | 'Growth' | 'Enterprise';
export type TenantStatus = 'Active' | 'Suspended';
export type TenantRole = 'owner' | 'manager' | 'operator' | 'viewer';
export type MemberStatus = 'active' | 'suspended';
export type InviteRole = 'manager' | 'operator' | 'viewer';
export type InviteStatus = 'active' | 'used' | 'revoked';
export type PlatformAdminRole = 'super_admin' | 'operations_admin' | 'support_agent';
export type PlatformStaffStatus = 'pending' | 'active' | 'revoked';
export type InvoiceStatus = 'Pending' | 'Paid' | 'Overdue' | 'Void';
export type PaymentMethodType = 'Card Checkout' | 'Invoice Request' | 'Admin Issued' | 'Stripe' | 'Paymob' | 'Tap';

export const PLAN_MONTHLY_PRICE_USD: Record<TenantPlan, number> = {
  Starter: 149,
  Growth: 499,
  Enterprise: 1499,
};

export type WarehouseStatus = 'Online' | 'Maintenance' | 'At Capacity';
export type BinType = 'Pallet' | 'Shelf' | 'Cold' | 'Bulk';
export type BinStatus = 'Available' | 'Occupied' | 'Locked';
export type OrderChannel = 'Shopify' | 'Amazon' | 'B2B EDI' | 'Manual' | 'API Webhook';
export type OrderStage = 'Unallocated' | 'Picking' | 'Packed' | 'Shipped';
export type OrderPriority = 'Standard' | 'Express' | 'SLA Critical';
export type InboundStatus = 'Expected' | 'Receiving' | 'Completed';
export type ReturnCondition = 'Restockable' | 'Damaged';
export type ReturnStatus = 'Requested' | 'Inspected' | 'Completed';
export type IntegrationProvider = 'Shopify' | 'Salla' | 'Zid' | 'WooCommerce' | 'Custom Webhook';
export type PlatformCurrency = 'USD' | 'EGP' | 'SAR' | 'AED';
export type GatewayCode = 'Stripe' | 'Paymob' | 'Tap' | 'Invoice';
export type AuditEntityType =
  | 'Tenant'
  | 'Member'
  | 'Warehouse'
  | 'Bin'
  | 'Inventory'
  | 'Order'
  | 'InboundPO'
  | 'Return'
  | 'Transfer'
  | 'Integration'
  | 'ApiKey'
  | 'Shipment'
  | 'Hold'
  | 'Support'
  | 'Rule';

export type ManifestStatus = 'Scanning' | 'Handed Over';
export type HoldCategory = 'Fraud' | 'Address' | 'Cancelled' | 'Payment' | 'Damage' | 'CS Request';
export type HoldStatus = 'Active' | 'Released';
export type SupportCategory =
  | 'Lost in Transit'
  | 'Damaged'
  | 'Wrong Item'
  | 'Late Delivery'
  | 'Address Hold'
  | 'Refund / Reship';
export type SupportPriority = 'Normal' | 'High' | 'Urgent';
export type SupportStatus = 'Open' | 'Investigating' | 'Waiting Carrier' | 'Resolved' | 'Closed';
export type SupportResolution = 'None' | 'Put On Hold' | 'Reshipped' | 'Refunded' | 'Carrier Claim';
export type RuleConditionField = 'country' | 'channel' | 'priority' | 'minValue' | 'minUnits';
export type RuleActionType = 'assign_carrier' | 'assign_warehouse' | 'require_signature' | 'auto_hold';

export interface AdminGrant {
  uid: string;
  email: string;
  role?: PlatformAdminRole;
  staffId?: string;
  grantedAt: Timestamp;
}

export interface PlatformStaff {
  staffId: string;
  email: string;
  displayName: string;
  role: PlatformAdminRole;
  status: PlatformStaffStatus;
  uid?: string;
  invitedByUid: string;
  invitedByEmail: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface PlatformDirectory {
  tenantIds: string[];
  updatedByUid: string;
  updatedAt: Timestamp;
}

export interface PlatformInvoice {
  invoiceId: string;
  invoiceNumber: string;
  tenantId: string;
  tenantName: string;
  tenantOwnerUid: string;
  plan: TenantPlan;
  billingPeriod: string;
  amountUsd: number;
  status: InvoiceStatus;
  dueDate: string;
  issuedByUid: string;
  billingEmail?: string;
  paymentMethod?: PaymentMethodType;
  paidAt?: Timestamp;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type NavSection =
  | 'overview'
  | 'orders'
  | 'shipments'
  | 'inventory'
  | 'warehouses'
  | 'inbound'
  | 'support'
  | 'team'
  | 'settings'
  | 'platform-admin';

export type Language = 'en' | 'ar';
export type ThemeMode = 'light' | 'dark';

// Verbatim volumetric boundaries & regex patterns mirrored from firebase-blueprint.json
export const BLUEPRINT_LIMITS = {
  idPattern: /^[a-zA-Z0-9_-]+$/,
  slugPattern: /^[a-z0-9-]+$/,
  inviteCodePattern: /^[A-Z0-9-]+$/,
  maxIdLength: 128,
  maxDisplayNameLength: 80,
  maxEmailLength: 160,
  maxPhotoUrlLength: 500,
  maxTenantNameLength: 100,
  maxSlugLength: 64,
  maxInviteCodeLength: 32,
  maxRegionLength: 80,
  maxWarehouseCodeLength: 24,
  maxAddressLength: 200,
  maxCutoffLength: 24,
  maxZoneLength: 24,
  maxBinCodeLength: 32,
  maxSkuLength: 48,
  maxTitleLength: 120,
  maxBarcodeLength: 64,
  maxCategoryLength: 48,
  maxImageUrlLength: 300,
  maxImageFileNameLength: 160,
  maxLocationLength: 120,
  maxPartyNameLength: 100,
  maxOrderNumberLength: 40,
  maxCustomerNameLength: 100,
  maxCityLength: 80,
  maxCountryLength: 60,
  maxCarrierLength: 48,
  maxTrackingLength: 64,
  maxSummaryLength: 200,
  maxDetailsLength: 300,
  maxInvoiceNumberLength: 40,
  maxBillingPeriodLength: 32,
  maxSignatureLength: 35000,
  maxHoldReasonLength: 240,
  maxTicketSubjectLength: 140,
  maxRuleNameLength: 80,
} as const;

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  activeTenantId?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface UserTenantMembership {
  tenantId: string;
  tenantName: string;
  slug: string;
  role: TenantRole;
  status: MemberStatus;
  joinedAt: Timestamp;
  updatedAt: Timestamp;
}

export interface Tenant {
  tenantId: string;
  name: string;
  slug: string;
  plan: TenantPlan;
  status: TenantStatus;
  ownerUid: string;
  defaultRegion: string;
  monthlyOrderQuota: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface TenantInvite {
  inviteCode: string;
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  tenantOwnerUid: string;
  role: InviteRole;
  status: InviteStatus;
  createdByUid: string;
  usedByUid?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface TenantMember {
  uid: string;
  tenantId: string;
  displayName: string;
  email: string;
  role: TenantRole;
  status: MemberStatus;
  inviteCode?: string;
  joinedAt: Timestamp;
  updatedAt: Timestamp;
}

export interface Warehouse {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  region: string;
  address: string;
  cutoffTime: string;
  totalCapacity: number;
  occupiedUnits: number;
  activeZones: number;
  status: WarehouseStatus;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface WarehouseBin {
  id: string;
  tenantId: string;
  warehouseId: string;
  warehouseCode: string;
  zone: string;
  aisle: string;
  binCode: string;
  binType: BinType;
  maxUnits: number;
  currentUnits: number;
  primarySku: string;
  status: BinStatus;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface InventoryItem {
  id: string;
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
  reserved: number;
  reorderPoint: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface OrderLineItem {
  inventoryItemId: string;
  sku: string;
  title: string;
  quantity: number;
  unitPrice: number;
}

export interface FulfillmentOrder {
  id: string;
  tenantId: string;
  orderNumber: string;
  customerName: string;
  shippingCity: string;
  shippingCountry: string;
  channel: OrderChannel;
  warehouseId: string;
  warehouseCode: string;
  stage: OrderStage;
  priority: OrderPriority;
  carrier: string;
  trackingNumber: string;
  itemsSummary: string;
  lineItems?: OrderLineItem[];
  returnStatus?: 'None' | 'Partial' | 'Returned';
  totalUnits: number;
  totalValue: number;
  createdByUid: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface InboundLineItem {
  sku: string;
  title: string;
  barcode?: string;
  quantity: number;
  receivedQty: number;
  targetBin?: string;
  location?: string;
}

export interface InboundPO {
  id: string;
  tenantId: string;
  poNumber: string;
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
  receivedUnits: number;
  status: InboundStatus;
  createdByUid: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface ReturnRequest {
  id: string;
  tenantId: string;
  rmaNumber: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  sku: string;
  warehouseId: string;
  quantity: number;
  reason: string;
  condition: ReturnCondition;
  restocked: boolean;
  status: ReturnStatus;
  createdByUid: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface StockTransfer {
  id: string;
  tenantId: string;
  transferNumber: string;
  sku: string;
  productTitle: string;
  fromWarehouseId: string;
  fromWarehouseCode: string;
  toWarehouseId: string;
  toWarehouseCode: string;
  toBinCode: string;
  quantity: number;
  status: 'Completed' | 'In Transit';
  notes: string;
  createdByUid: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface TenantIntegration {
  id: string;
  tenantId: string;
  provider: IntegrationProvider;
  storeName: string;
  storeUrl: string;
  webhookUrl: string;
  webhookSecret: string;
  autoSyncOrders: boolean;
  autoDeductStock: boolean;
  status: 'Connected' | 'Paused';
  createdByUid: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type ApiKeyScope =
  | 'inventory:read'
  | 'inventory:write'
  | 'orders:read'
  | 'orders:write'
  | 'inbound:write'
  | 'webhooks:receive';

export interface TenantApiKey {
  id: string;
  tenantId: string;
  name: string;
  brandName: string;
  keyPrefix: string;
  keyHash: string;
  scopes: ApiKeyScope[];
  webhookCallbackUrl?: string;
  status: 'Active' | 'Revoked';
  createdByUid: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface PlatformPublicConfig {
  appDomain: string;
  adminDomain: string;
  landingDomain: string;
  supportEmail: string;
  defaultCurrency: PlatformCurrency;
  allowSelfSignup: boolean;
  maintenanceMode: boolean;
  announcementText: string;
  starterPriceUsd: number;
  growthPriceUsd: number;
  enterprisePriceUsd: number;
  starterQuota: number;
  growthQuota: number;
  enterpriseQuota: number;
  enabledGateways: GatewayCode[];
  customAddons: string[];
  updatedByUid: string;
  updatedAt?: Timestamp;
}

export interface PlatformGatewaySettings {
  stripeEnabled: boolean;
  stripeMode: 'test' | 'live';
  stripePublishableKey: string;
  stripeSecretMasked: string;
  paymobEnabled: boolean;
  paymobMode: 'test' | 'live';
  paymobIntegrationId: string;
  paymobIframeId: string;
  paymobApiKeyMasked: string;
  tapEnabled: boolean;
  tapPublishableKey: string;
  bankTransferEnabled: boolean;
  bankTransferInstructions: string;
  updatedByUid: string;
  updatedAt?: Timestamp;
}

export interface CollectionStorageMetric {
  collectionName: string;
  documentCount: number;
  estimatedBytes: number;
}

export interface TenantStorageBreakdown {
  tenantId: string;
  tenantName: string;
  slug: string;
  plan: TenantPlan;
  totalDocuments: number;
  estimatedBytes: number;
}

export interface PlatformDataUsageReport {
  scannedAtIso: string;
  totalDocuments: number;
  totalEstimatedBytes: number;
  quotaLimitBytes: number;
  collections: CollectionStorageMetric[];
  tenants: TenantStorageBreakdown[];
}

export interface ManifestScannedItem {
  trackingNumber: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  city: string;
  units: number;
  weightLbs: number;
  scannedAtIso: string;
}

export interface ManifestBlockedAttempt {
  trackingNumber: string;
  holdCategory: HoldCategory;
  holdReason: string;
  attemptedAtIso: string;
}

export interface ShipmentManifest {
  id: string;
  tenantId: string;
  manifestNumber: string;
  scanDate: string; // YYYY-MM-DD
  carrierCompany: string;
  courierRepName: string;
  courierRepPhone: string;
  signatureDataUrl: string;
  status: ManifestStatus;
  scannedItems: ManifestScannedItem[];
  blockedAttempts: ManifestBlockedAttempt[];
  totalPackages: number;
  handedOverAtIso: string;
  createdByUid: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface ShipmentHoldEntry {
  id: string;
  tenantId: string;
  trackingNumber: string;
  orderId: string;
  orderNumber: string;
  category: HoldCategory;
  reason: string;
  status: HoldStatus;
  createdByUid: string;
  createdByName: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface SupportTicketNote {
  authorName: string;
  text: string;
  createdAtIso: string;
}

export interface SupportTicket {
  id: string;
  tenantId: string;
  ticketNumber: string;
  orderId: string;
  orderNumber: string;
  trackingNumber: string;
  customerName: string;
  customerContact: string;
  category: SupportCategory;
  priority: SupportPriority;
  status: SupportStatus;
  resolution: SupportResolution;
  subject: string;
  notes: SupportTicketNote[];
  createdByUid: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface FulfillmentRule {
  id: string;
  tenantId: string;
  name: string;
  enabled: boolean;
  conditionField: RuleConditionField;
  conditionValue: string;
  actionType: RuleActionType;
  actionValue: string;
  createdByUid: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface DomainDnsDiagnostic {
  hostname: string;
  checkedAtIso: string;
  aRecords: string[];
  cnameRecords: string[];
  dnsStatus: 'Resolved' | 'NXDOMAIN / Missing' | 'Lookup Error';
  httpReachable: boolean;
  httpLatencyMs: number;
  httpNote: string;
}

export interface WebhookDispatchDiagnostic {
  url: string;
  sentAtIso: string;
  signatureHeader: string;
  delivered: boolean;
  httpStatus: number | null;
  latencyMs: number;
  responsePreview: string;
}

export interface AuditLog {
  id: string;
  tenantId: string;
  actorUid: string;
  actorName: string;
  actionType: string;
  entityType: AuditEntityType;
  entityLabel: string;
  details: string;
  createdAt: Timestamp;
}
