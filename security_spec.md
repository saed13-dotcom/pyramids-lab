# Security Spec for Chat Collaboration Features

## 1. Data Invariants
- A message cannot have a parentId that does not exist.
- A message cannot be pinned by anyone other than an admin or the room owner (for now, assume creator/admin role).
- Reactions must be authorized (user ID in reaction must match auth UID).

## 2. Dirty Dozen Payloads
1. Create message with valid `parentId` but invalid user UID.
2. Update message to change its `parentId` (must be immutable).
3. React to message with different UID than auth UID.
4. Pin message as a non-admin.
5. Create message with `pinned: true` as standard user.

## 3. Test Runner (firestore.rules.test.ts)
```typescript
// Skeleton for security testing
// Will be populated and run to verify permissions
```
