# DhartiPutra.tech Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **User Profile PII Isolation**: Users can only read (`get`) and update their own `/users/{userId}` document. Non-admins cannot list `/users`, cannot modify `role`, `uid`, `email`, or `createdAt`, and must initialize `role: "farmer"`.
2. **Verified Identity Enforcement**: All client writes require `request.auth != null` and `request.auth.token.email_verified == true`.
3. **Owner-Scoped Resources**: `/farms/{farmId}`, `/disease_scans/{scanId}`, and `/khata_entries/{entryId}` strictly bind `ownerId == request.auth.uid` on create and read/list (unless `isAdmin()`), and freeze `ownerId` and `createdAt` across updates.
4. **Admin-Only Catalog & Broadcast Control**: `/mandi_rates/{rateId}`, `/gov_schemes/{schemeId}`, and `/advisories/{advisoryId}` only allow `get`/`list` when `resource.data.isActive == true` or `isAdmin()`, and strictly restrict `create`/`update`/`delete` to `isAdmin()`.
5. **Bootstrapped Admin Privilege**: `mandipsinhj57@gmail.com` (`email_verified == true`) is the bootstrapped admin; only the bootstrapped admin may grant/revoke `/admins/{adminId}` documents.
6. **Temporal Integrity & Size Bounds**: Every `createdAt` on create and `updatedAt` on create/update must equal `request.time`. All string fields and document IDs are strictly bounded in size (`isValidId` <= 128 chars matching `^[a-zA-Z0-9_-]+$`).

## 2. The Dirty Dozen Adversarial Payloads
1. **Self-Admin Escalation on Signup**: Creating `/users/attacker` with `{ role: "admin" }` -> `PERMISSION_DENIED`.
2. **Role Mutation on Profile Update**: Updating `/users/farmer1` with `{ role: "admin" }` -> `PERMISSION_DENIED`.
3. **PII Cross-User Read**: Farmer A reading `/users/farmerB` -> `PERMISSION_DENIED`.
4. **Blanket User List Scraping**: Non-admin running `getDocs(collection(db, "users"))` -> `PERMISSION_DENIED`.
5. **Unverified Email Write**: User with `email_verified: false` creating `/farms/farm1` -> `PERMISSION_DENIED`.
6. **Shadow Ghost Field Injection**: Creating `/farms/farm1` with an extra undeclared `{ isVerified: true }` field -> `PERMISSION_DENIED`.
7. **Owner Spoofing on Create**: User A creating `/khata_entries/e1` with `{ ownerId: "userB" }` -> `PERMISSION_DENIED`.
8. **Owner Hijack on Update**: User A updating `/farms/farmA` with `{ ownerId: "userB" }` -> `PERMISSION_DENIED`.
9. **Terminal Status Bypass**: Farmer updating `/disease_scans/s1` after `status == "resolved"` -> `PERMISSION_DENIED`.
10. **Unauthorized Mandi Price Tampering**: Non-admin creating or updating `/mandi_rates/r1` -> `PERMISSION_DENIED`.
11. **Backdated Timestamp Spoofing**: Creating `/khata_entries/e1` with client-supplied past timestamp instead of `request.time` -> `PERMISSION_DENIED`.
12. **ID Poisoning / Resource Exhaustion**: Creating `/farms/<2000-char-invalid-id>` -> `PERMISSION_DENIED`.
