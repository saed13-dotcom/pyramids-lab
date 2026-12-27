export interface BasicUserRecord {
  id?: string;
  uid?: string;
  legacyUid?: string;
  aliasIds?: string[];
  name?: string;
  displayName?: string;
  email?: string;
  role?: string;
  photoURL?: string;
  photoUrl?: string;
  lastSeen?: string;
  updatedAt?: string;
  createdAt?: string;
  isBlocked?: boolean;
  canViewAllReports?: boolean;
  specialization?: string;
  timezone?: string;
  availability?: string;
  statusMessage?: string;
  [key: string]: any;
}

export interface ReportEmployeeOption {
  id: string;
  uid: string;
  name: string;
  email?: string;
  role?: string;
  isDeleted: boolean;
  reportCount: number;
  aliasIds?: string[];
}

/**
 * Checks whether a string looks like a raw Firebase Auth UID or auto-generated doc ID
 * so we never display raw random IDs as employee names in the UI.
 */
export function looksLikeRawUid(value?: string | null): boolean {
  if (!value || typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes(' ') || trimmed.includes('@')) return false;
  // Firebase Auth UIDs are typically 28 alphanumeric chars; Firestore auto IDs are 20 chars
  return /^[A-Za-z0-9_-]{20,}$/.test(trimmed);
}

/**
 * Returns true if a Firestore user document is an incomplete ghost record
 * (e.g., created solely by a `{ lastSeen }` write with no name or email).
 */
export function isGhostUserRecord(u?: BasicUserRecord | null): boolean {
  if (!u) return true;
  const hasName = Boolean(typeof u.name === 'string' && u.name.trim().length > 0 && !looksLikeRawUid(u.name));
  const hasDisplayName = Boolean(typeof u.displayName === 'string' && u.displayName.trim().length > 0 && !looksLikeRawUid(u.displayName));
  const hasEmail = Boolean(typeof u.email === 'string' && u.email.trim().length > 0);
  return !hasName && !hasDisplayName && !hasEmail;
}

/**
 * Checks whether a user record matches a given uid, doc id, legacyUid, aliasId, or email.
 */
export function matchesUserRecord(
  u: BasicUserRecord | null | undefined,
  uidOrId?: string | null
): boolean {
  if (!u || !uidOrId) return false;
  const target = String(uidOrId).trim();
  if (!target) return false;
  if (u.id === target || u.uid === target || u.legacyUid === target) return true;
  if (Array.isArray(u.aliasIds) && u.aliasIds.includes(target)) return true;
  if (u.email && u.email.trim().toLowerCase() === target.toLowerCase()) return true;
  return false;
}

function scoreUserRecord(u: BasicUserRecord): number {
  let score = 0;
  if (u.legacyUid) score += 20;
  if (u.uid && u.id && u.uid === u.id && looksLikeRawUid(u.id)) score += 10;
  if (u.photoURL || u.photoUrl) score += 8;
  if (u.lastSeen) score += 6;
  if (u.name && !looksLikeRawUid(u.name)) score += 5;
  if (u.role && u.role !== 'hardware') score += 3;
  if (u.email) score += 2;
  return score;
}

function pickNewerIso(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return new Date(a).getTime() >= new Date(b).getTime() ? a : b;
}

/**
 * Filters out broken `{ lastSeen }`-only ghost user documents and merges
 * duplicate accounts linked by `legacyUid` or identical normalized email.
 */
export function normalizeAndDeduplicateUsers<T extends BasicUserRecord>(rawUsers: T[]): T[] {
  const validUsers = (rawUsers || []).filter((u) => !isGhostUserRecord(u));
  if (validUsers.length === 0) return [];

  // Build union-find or group key per user so duplicates sharing email or legacyUid merge cleanly
  const groups: T[][] = [];

  for (const user of validUsers) {
    const emailLower = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
    const candidateIds = new Set(
      [user.id, user.uid, user.legacyUid, ...(Array.isArray(user.aliasIds) ? user.aliasIds : [])]
        .filter((v): v is string => Boolean(v))
    );

    const existingGroup = groups.find((grp) =>
      grp.some((member) => {
        const memberEmail = typeof member.email === 'string' ? member.email.trim().toLowerCase() : '';
        if (emailLower && memberEmail && emailLower === memberEmail) return true;
        const memberIds = [
          member.id,
          member.uid,
          member.legacyUid,
          ...(Array.isArray(member.aliasIds) ? member.aliasIds : []),
        ].filter((v): v is string => Boolean(v));
        return memberIds.some((id) => candidateIds.has(id));
      })
    );

    if (existingGroup) {
      existingGroup.push(user);
    } else {
      groups.push([user]);
    }
  }

  return groups.map((grp) => {
    const sorted = [...grp].sort((a, b) => {
      const scoreDiff = scoreUserRecord(b) - scoreUserRecord(a);
      if (scoreDiff !== 0) return scoreDiff;
      const aTime = a.lastSeen ? new Date(a.lastSeen).getTime() : 0;
      const bTime = b.lastSeen ? new Date(b.lastSeen).getTime() : 0;
      return bTime - aTime;
    });

    const primary = { ...sorted[0] };
    const aliasSet = new Set<string>();

    for (const item of sorted) {
      if (item.id) aliasSet.add(item.id);
      if (item.uid) aliasSet.add(item.uid);
      if (item.legacyUid) aliasSet.add(item.legacyUid);
      if (Array.isArray(item.aliasIds)) {
        item.aliasIds.forEach((aid) => aid && aliasSet.add(aid));
      }

      // Backfill any missing fields from secondary records
      if ((!primary.name || looksLikeRawUid(primary.name)) && item.name && !looksLikeRawUid(item.name)) {
        primary.name = item.name;
      }
      if (!primary.displayName && item.displayName && !looksLikeRawUid(item.displayName)) {
        primary.displayName = item.displayName;
      }
      if (!primary.email && item.email) primary.email = item.email;
      if (!primary.photoURL && item.photoURL) primary.photoURL = item.photoURL;
      if (!primary.photoUrl && item.photoUrl) primary.photoUrl = item.photoUrl;
      if (!primary.specialization && item.specialization) primary.specialization = item.specialization;
      if (!primary.timezone && item.timezone) primary.timezone = item.timezone;
      if (!primary.statusMessage && item.statusMessage) primary.statusMessage = item.statusMessage;
      if (!primary.availability && item.availability) primary.availability = item.availability;
      if ((!primary.role || primary.role === 'hardware') && item.role) primary.role = item.role;
      primary.lastSeen = pickNewerIso(primary.lastSeen, item.lastSeen);
      if (item.isBlocked) primary.isBlocked = true;
      if (item.canViewAllReports) primary.canViewAllReports = true;
    }

    const safeName =
      (primary.name && !looksLikeRawUid(primary.name) ? primary.name.trim() : '') ||
      (primary.displayName && !looksLikeRawUid(primary.displayName) ? primary.displayName.trim() : '') ||
      (primary.email ? primary.email.trim() : '') ||
      'Team Member';

    return {
      ...primary,
      name: safeName,
      aliasIds: Array.from(aliasSet),
    };
  });
}

/**
 * Resolves a human-readable user display name from a users list by uid, id, legacyUid, or email.
 * Never returns a raw random UID string as an employee name.
 */
export function getUserName(
  users: BasicUserRecord[],
  uidOrId?: string | null,
  fallback = 'Unassigned'
): string {
  if (!uidOrId) return fallback;
  const found = users.find((u) => matchesUserRecord(u, uidOrId));
  if (found) {
    const candidate = found.name || found.displayName || found.email;
    if (candidate && !looksLikeRawUid(candidate)) {
      return candidate;
    }
    if (found.email) return found.email;
    return fallback;
  }
  return looksLikeRawUid(uidOrId) ? fallback : uidOrId;
}

/**
 * Checks whether a report author uid no longer exists in the active users list.
 */
export function isDeletedEmployee(
  users: BasicUserRecord[],
  uid?: string | null
): boolean {
  if (!uid) return false;
  return !users.some((u) => matchesUserRecord(u, uid));
}

/**
 * Resolves the best available display name for a report author, preserving
 * snapshotted metadata on reports when an employee has been removed from users.
 */
export function resolveReportAuthorName(
  users: BasicUserRecord[],
  uidOrReport?: string | Record<string, any> | null,
  allReports?: any[],
  fallback = 'Former Employee'
): string {
  if (!uidOrReport) return fallback;

  const isObj = typeof uidOrReport === 'object';
  const uid = isObj ? (uidOrReport.uid || uidOrReport.userId || '') : uidOrReport;
  const directReport = isObj ? uidOrReport : null;
  const reportEmail = directReport?.userEmail || directReport?.email || '';

  if (uid || reportEmail) {
    const active = users.find(
      (u) => matchesUserRecord(u, uid) || (reportEmail && matchesUserRecord(u, reportEmail))
    );
    if (active) {
      const candidate = active.name || active.displayName || active.email;
      if (candidate && !looksLikeRawUid(candidate)) {
        return candidate;
      }
      if (active.email) return active.email;
    }
  }

  const pickSnapshotName = (rep: any): string | null => {
    if (!rep) return null;
    const candidates = [
      rep.userName,
      rep.employeeName,
      rep.authorName,
      rep.name,
      rep.userEmail,
      rep.email,
    ];
    for (const c of candidates) {
      if (typeof c === 'string' && c.trim().length > 0 && !looksLikeRawUid(c.trim())) {
        return c.trim();
      }
    }
    return null;
  };

  const directName = pickSnapshotName(directReport);
  if (directName) return directName;

  if (uid && Array.isArray(allReports)) {
    const matching = allReports.find((r) => r?.uid === uid && pickSnapshotName(r));
    const snapshotName = pickSnapshotName(matching);
    if (snapshotName) return snapshotName;
  }

  return uid ? `${fallback} (${String(uid).slice(0, 6)})` : fallback;
}

/**
 * Builds a complete employee list combining all active team members plus any
 * former/deleted employees who have submitted historical reports.
 */
export function buildAllReportEmployees(
  users: BasicUserRecord[],
  reports: any[]
): ReportEmployeeOption[] {
  const reportCounts = new Map<string, number>();
  const formerMeta = new Map<
    string,
    { name?: string; email?: string; role?: string }
  >();

  for (const r of reports || []) {
    const uid = r?.uid;
    if (!uid) continue;
    reportCounts.set(uid, (reportCounts.get(uid) || 0) + 1);

    const existing = formerMeta.get(uid) || {};
    const rawCandidateName = r.userName || r.employeeName || r.authorName || r.name;
    const cleanName =
      typeof rawCandidateName === 'string' && !looksLikeRawUid(rawCandidateName)
        ? rawCandidateName
        : undefined;

    formerMeta.set(uid, {
      name: existing.name || cleanName,
      email: existing.email || r.userEmail || r.email || undefined,
      role: existing.role || r.userRole || r.role || undefined,
    });
  }

  const activeSet = new Set<string>();
  const result: ReportEmployeeOption[] = [];

  for (const u of users || []) {
    if (isGhostUserRecord(u)) continue;
    const uid = u.uid || u.id;
    if (!uid || activeSet.has(uid)) continue;

    const allIdsForUser = Array.from(
      new Set(
        [uid, u.id, u.legacyUid, ...(Array.isArray(u.aliasIds) ? u.aliasIds : [])].filter(
          (v): v is string => Boolean(v)
        )
      )
    );
    allIdsForUser.forEach((id) => activeSet.add(id));

    const totalReportsForUser = allIdsForUser.reduce(
      (sum, id) => sum + (reportCounts.get(id) || 0),
      0
    );

    const displayName =
      (u.name && !looksLikeRawUid(u.name) ? u.name : '') ||
      (u.displayName && !looksLikeRawUid(u.displayName) ? u.displayName : '') ||
      u.email ||
      'Team Member';

    result.push({
      id: u.id || uid,
      uid,
      name: displayName,
      email: u.email,
      role: u.role,
      isDeleted: false,
      reportCount: totalReportsForUser,
      aliasIds: allIdsForUser,
    });
  }

  const formerList: ReportEmployeeOption[] = [];
  for (const [uid, count] of reportCounts.entries()) {
    if (activeSet.has(uid)) continue;
    const meta = formerMeta.get(uid);
    formerList.push({
      id: uid,
      uid,
      name:
        (meta?.name && !looksLikeRawUid(meta.name) ? meta.name : '') ||
        meta?.email ||
        `Former Employee (${String(uid).slice(0, 6)})`,
      email: meta?.email,
      role: meta?.role || 'Former Member',
      isDeleted: true,
      reportCount: count,
    });
  }

  formerList.sort((a, b) => b.reportCount - a.reportCount);
  return [...result, ...formerList];
}
