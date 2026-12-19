# Security Specification — BAGHA BACHAT MALL POS

## 1. Data Invariants
1. **No Unauthenticated Access**: Every read and write across all collections requires verified authentication (`request.auth != null && request.auth.token.email_verified == true`) or verified Admin/Cashier role checks.
2. **Strict Admin Allowlist & Role Integrity**: Admin privileges require `email_verified == true` and either the bootstrapped admin email (`taskeenf978@gmail.com`) or an explicit active admin record in `/users/{uid}` with `role == 'admin'`. Users cannot self-assign `role: 'admin'` or escalate permissions.
3. **PII Isolation**: Collections with PII (`users`, `customers`, `suppliers`) restrict reads to verified Admins or the document's owning user.
4. **Immutable Financial & Lending History**: `sales`, `sale_items`, `customer_payments`, `purchases`, `purchase_items`, `stock_movements`, `returns`, `expenses`, `audit_logs`, `lending_transactions`, and `delivery_orders` cannot be deleted (`allow delete: if false`).
5. **Temporal Integrity**: `createdAt` and `updatedAt` timestamps must match `request.time`, and `createdAt` is immutable on updates.
6. **Strict Schema & Size Guards**: Every document enforces `keys().hasAll(...)`, `keys().hasOnly(...)`, type checks, numeric bounds (`>= 0`), and string `.size()` limits.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read on `/products/prod-1` (`request.auth == null`) -> DENIED.
2. Unverified email claim spoofing admin email (`email: 'taskeenf978@gmail.com', email_verified: false`) -> DENIED.
3. Shadow field injection on `/products/prod-1` (`{ ..., isFeaturedHack: true }`) -> DENIED by `hasOnly`.
4. Self-escalation on `/users/user-1` creating `{ role: 'admin' }` -> DENIED.
5. Resource poisoning with oversized ID `/products/${'a'.repeat(200)}` -> DENIED by `isValidId()`.
6. Negative price injection on `/products/prod-1` (`{ sellingPrice: -100 }`) -> DENIED.
7. Deleting a sale invoice `/sales/sale-1` -> DENIED (`allow delete: if false`).
8. Deleting a lending transaction `/lending_transactions/lt-1` -> DENIED (`allow delete: if false`).
9. Forging `createdAt` timestamp on `/sales/sale-1` (`createdAt: new Date(0)`) -> DENIED (`createdAt == request.time`).
10. Blank `allow list` scraping of `/customers` by non-admin -> DENIED.
11. Mutating `createdAt` during an update on `/products/prod-1` -> DENIED.
12. Unbounded `authorizedAdminEmails` array (> 20 entries) in `/settings/mall` -> DENIED.
