# Security Specification — Multi-Tenant Cloud SaaS WMS

## 1. Data Invariants & Master Source of Truth
1. **Strict Tenant Boundary**: Every operational collection (`/warehouses`, `/bins`, `/inventory`, `/orders`, `/inboundPos`, `/returns`, `/transfers`, `/integrations`, `/auditLogs`) resides under `/tenants/{tenantId}` and derives authorization from `/tenants/{tenantId}/members/{request.auth.uid}` where `status == 'active'`.
2. **RBAC Role Hierarchy**:
   - `owner`: Full tenant settings, member role management, invites, storefront integrations, delete operations, and all WMS operations.
   - `manager`: Warehouse/bin setup, inventory CRUD, PO receiving, order fulfillment, integrations, stock transfers, and invites for `operator`/`viewer`.
   - `operator`: Pick/pack/ship stage updates (with atomic stock deduction), inbound receiving + put-away, inter-warehouse stock transfers, RMA return intake, and cycle count stock adjustments.
   - `viewer`: Read-only operational access inside their assigned tenant (webhook secrets restricted to manager/owner).
3. **Platform Owner & Staff Portal**: Bootstrapped strictly for verified `gadmohamedbor3y@gmail.com` (`request.auth.token.email_verified == true`) and `/admins/{uid}` grants activated atomically from owner-issued `/platformStaff/{staffId}` invitations matching the verified user's email (`request.auth.token.email`).
   - Non-admin users cannot list `/platformStaff` for other emails, cannot read `/platformMeta/directory` or `/platformMeta/gatewaySettings`, and cannot self-promote to `/admins/{uid}` without a matching pending `/platformStaff` invite.
   - `/platformMeta/publicConfig` exposes non-PII public pricing, domain names, announcement text, and enabled checkout gateway flags (`Stripe`, `Paymob`, `Tap`, `Invoice`) writable exclusively by `super_admin`.
   - `/platformMeta/gatewaySettings` stores gateway credentials and bank settlement details readable/writable strictly by platform admins (`isAdmin()` / `isSuperAdmin()`).
   - `/platformInvoices/{invoiceId}` stores SaaS subscription billing invoices; `super_admin` and `operations_admin` can issue or update any invoice, while verified tenant owners completing landing-page checkout can atomically create their initial plan-verified invoice matching `platformMeta/publicConfig` (or default prices) tied to their owned tenant.
4. **Atomic Onboarding & Invites**:
   - Creating a tenant requires atomic creation of `/tenants/{tenantId}/members/{uid}` (`role: 'owner'`) and `/users/{uid}/tenants/{tenantId}`.
   - Joining via `/tenantInvites/{inviteCode}` requires an atomic batch marking the invite `'used'` (`usedByUid == request.auth.uid`) while creating `/tenants/{tenantId}/members/{uid}` with the exact role specified in the invite.
5. **Terminal State & Immutability**:
   - `FulfillmentOrder` cannot have fulfillment fields mutated by non-admins once `stage == 'Shipped'` (only bounded `returnStatus` updates allowed for RMA intake before full return).
   - `InboundPO` cannot be mutated by non-admins once `status == 'Completed'`.
   - `AuditLog` is append-only (`update` and `delete` denied for tenant users).
   - `createdAt`, `joinedAt`, `tenantId`, `ownerUid`, and `createdByUid` are immutable after creation.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return `PERMISSION_DENIED`)
1. **Unauthenticated Read**: `GET /tenants/t1/orders/ord1` with `auth == null`.
2. **Unverified Email Write**: `CREATE /tenants/t1` with `auth.token.email_verified == false`.
3. **Cross-Tenant Read/List**: User A (member of `t1` only) executes `LIST /tenants/t2/inventory`.
4. **Privilege Self-Promotion on Join**: User B joins via invite with `role: 'operator'`, sends `role: 'owner'` in `/tenants/t1/members/{uid}`.
5. **Direct Member Injection Without Invite**: Non-owner creates `/tenants/t1/members/attackerUid` with `role: 'owner'` without an active invite.
6. **Ghost Field / Shadow Update**: Authenticated manager sends `{ ...validSku, isSystemVerified: true }` on `/tenants/t1/inventory/sku1`.
7. **ID Poisoning / Resource Exhaustion**: Sending a 1,500-character document ID on `CREATE /tenants/t1/warehouses/{1500_chars}` or a 5,000-character `title`.
8. **Timestamp Forgery**: Client sends `createdAt: Timestamp(2020-01-01)` instead of `serverTimestamp()` (`request.time`).
9. **Viewer Escalating Order Stage**: Member with `role: 'viewer'` attempts `UPDATE /tenants/t1/orders/ord1` to `stage: 'Shipped'`.
10. **Mutating Terminal Shipped Order**: Operator attempts `UPDATE /tenants/t1/orders/ord1` when existing `stage == 'Shipped'`.
11. **PII Cross-User Scrape**: User A attempts `GET /users/userB_uid` to read User B's email.
12. **Audit Log Tampering**: Tenant owner or operator attempts `UPDATE` or `DELETE` on `/tenants/t1/auditLogs/log1`.
