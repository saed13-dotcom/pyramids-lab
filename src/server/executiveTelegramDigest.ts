import { PRIMARY_ADMIN_EMAIL } from '../constants/auth';
import {
  PILOT_BATCH_60_UNITS,
  computeDvtSummary,
  computePilotUnitVerdict,
  type DvtTestResultEntry,
  type PilotUnitRecord,
} from '../constants/dvtTestCatalog';
import type { TelegramConfig } from '../types';

export interface ExecutiveDigestDeps {
  getCollectionData: (collectionName: string) => Promise<any[]>;
  getTelegramConfig: () => Promise<TelegramConfig>;
  saveTelegramConfig: (partial: Partial<TelegramConfig>) => Promise<any>;
  sendTelegramChunkedMessages: (botToken: string, chatId: string, html: string) => Promise<any[]>;
  getServerGeminiClient: (apiKey: string) => any;
  getCairoDateString: () => string;
}

const DEFAULT_PORTAL_URL = 'https://visible-blue-stork-25.hostingersite.com';

const NONE_BLOCKER_TOKENS = new Set([
  'none',
  'no',
  'n/a',
  'na',
  'nil',
  '-',
  'none.',
  'no blockers',
  'no blockers reported',
  'لا يوجد',
  'لايوجد',
  'لا يوجد عوائق',
  'لا توجد',
  'لا توجد عوائق',
]);

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isRealBlocker(text: unknown): boolean {
  if (typeof text !== 'string') return false;
  const cleaned = text.trim().toLowerCase();
  if (!cleaned) return false;
  if (NONE_BLOCKER_TOKENS.has(cleaned)) return false;
  if (cleaned.startsWith('none') && cleaned.length < 18) return false;
  if (cleaned.includes('لا توجد عوائق') || cleaned.includes('لا يوجد عوائق')) return false;
  return true;
}

function isP0Blocker(report: any): boolean {
  const sev = String(report?.blockerSeverity || '').toUpperCase();
  if (sev === 'P0' || sev === 'CRITICAL') return true;
  const text = String(report?.blockers || report?.obstacles || '').trim();
  return /^\[?\s*P0\s*\]?/i.test(text);
}

function normalizeEmail(email: unknown): string {
  return String(email || '').trim().toLowerCase();
}

function filterActiveEngineers(users: any[]): any[] {
  const legacyIdsToSkip = new Set<string>();
  for (const u of users) {
    if (u?.legacyUid && typeof u.legacyUid === 'string') {
      legacyIdsToSkip.add(u.legacyUid);
    }
  }

  const seenEmails = new Set<string>();
  const active: any[] = [];

  for (const u of users) {
    if (!u) continue;
    if (legacyIdsToSkip.has(u.id)) continue;
    if (u.isBlocked === true) continue;

    const email = normalizeEmail(u.email);
    const role = String(u.role || '').trim().toLowerCase();
    if (role === 'admin') continue;
    if (email === normalizeEmail(PRIMARY_ADMIN_EMAIL)) continue;
    if (email === 'design@smartpyramids.lab') continue;

    if (email) {
      if (seenEmails.has(email)) continue;
      seenEmails.add(email);
    }
    active.push(u);
  }

  return active;
}

async function generateExecutiveAiBrief(
  getServerGeminiClient: (apiKey: string) => any,
  reports: any[],
  p0Count: number,
  overdueCount: number
): Promise<string> {
  if (!reports || reports.length === 0) return '';
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return '';

  try {
    const ai = getServerGeminiClient(apiKey);
    const prompt = `You are the Operations & Engineering Intelligence AI Assistant at Smart Pyramids Co.
Write a sharp executive summary (strictly 2 to 3 concise bullet points) for the CEO based on today's engineering reports (${reports.length} submitted, ${p0Count} P0 blockers, ${overdueCount} overdue/critical tasks):
${reports
  .map(
    (r) =>
      `- ${r.userName || r.name || 'Engineer'} (${r.userRole || r.department || 'R&D'}): Done: ${(r.tasksCompleted || r.accomplishments || 'N/A').slice(0, 220)} | Blockers: ${(r.blockers || 'None').slice(0, 160)}`
  )
  .join('\n')}

Return plain text bullet points starting with "• " (no markdown bold ** or HTML tags). Focus on highest-leverage progress and any blocker requiring CEO action.`;

    const res = await ai.models.generateContent({
      model: 'gemini-3.1-flash-lite',
      contents: prompt,
    });
    return res?.text ? res.text.trim() : '';
  } catch (err: any) {
    console.warn('Failed to generate Executive Telegram AI Brief:', err?.message || err);
    return '';
  }
}

export async function buildExecutiveTelegramDigest(
  deps: ExecutiveDigestDeps,
  options: { dateStr?: string; includeAiSummary?: boolean } = {}
) {
  const todayStr = options.dateStr || deps.getCairoDateString();
  const displayDate = new Date(`${todayStr}T12:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'Africa/Cairo',
  });

  const [allReports, allUsers, allTasks, allProducts, gtmBudgets] = await Promise.all([
    deps.getCollectionData('dailyReports'),
    deps.getCollectionData('users'),
    deps.getCollectionData('tasks'),
    deps.getCollectionData('products'),
    deps.getCollectionData('gtm_budgets'),
  ]);

  const activeEngineers = filterActiveEngineers(allUsers);
  const userNameById = new Map<string, string>();
  for (const u of allUsers) {
    const label = u.name || u.displayName || u.email || u.id;
    if (u.id) userNameById.set(u.id, label);
    if (u.legacyUid) userNameById.set(u.legacyUid, label);
  }

  // Filter today's reports
  const targetReports = allReports.filter((r) => {
    const rDate = r.date || (r.createdAt ? String(r.createdAt).slice(0, 10) : '');
    return rDate === todayStr;
  });

  // Identify submitted vs missing engineers
  const submittedIds = new Set<string>();
  const submittedEmails = new Set<string>();
  const submittedNames = new Set<string>();
  for (const r of targetReports) {
    if (r.userId) submittedIds.add(String(r.userId));
    if (r.uid) submittedIds.add(String(r.uid));
    if (r.userEmail) submittedEmails.add(normalizeEmail(r.userEmail));
    if (r.email) submittedEmails.add(normalizeEmail(r.email));
    if (r.userName) submittedNames.add(String(r.userName).trim().toLowerCase());
    if (r.name) submittedNames.add(String(r.name).trim().toLowerCase());
  }

  const missingEngineers = activeEngineers.filter((u) => {
    const idMatch = submittedIds.has(u.id) || (u.legacyUid && submittedIds.has(u.legacyUid));
    const emailMatch = u.email && submittedEmails.has(normalizeEmail(u.email));
    const nameMatch =
      (u.name && submittedNames.has(String(u.name).trim().toLowerCase())) ||
      (u.displayName && submittedNames.has(String(u.displayName).trim().toLowerCase()));
    return !idMatch && !emailMatch && !nameMatch;
  });

  const submittedCount = targetReports.length;
  const expectedCount = activeEngineers.length;
  const submissionPct =
    expectedCount > 0 ? Math.min(100, Math.round((submittedCount / expectedCount) * 100)) : 100;
  const totalHours = targetReports.reduce(
    (acc, r) => acc + (Number(r.hoursWorked) || Number(r.hours) || 0),
    0
  );
  const avgConfidence =
    targetReports.length > 0
      ? (
          targetReports.reduce(
            (acc, r) => acc + (Number(r.rating) || Number(r.confidenceScore) || 5),
            0
          ) / targetReports.length
        ).toFixed(1)
      : '—';

  // Extract blockers (P0 first)
  const activeBlockers = targetReports
    .filter((r) => isRealBlocker(r.blockers || r.obstacles))
    .map((r) => ({
      engineer: r.userName || r.name || 'Engineer',
      role: r.userRole || r.department || 'R&D',
      text: String(r.blockers || r.obstacles).trim(),
      isP0: isP0Blocker(r),
    }))
    .sort((a, b) => Number(b.isP0) - Number(a.isP0));

  const p0BlockersCount = activeBlockers.filter((b) => b.isP0).length;

  // Active products & overdue / critical open tasks
  const activeProductIds = new Set(
    allProducts
      .filter((p) => String(p.status || '').toLowerCase() !== 'on hold')
      .map((p) => p.id)
  );
  const productNameById = new Map<string, string>(
    allProducts.map((p) => [p.id, p.name || p.id])
  );

  const attentionTasks = allTasks
    .filter((t) => {
      const status = String(t.status || '').toLowerCase();
      if (status === 'completed' || status === 'done') return false;
      if (activeProductIds.size > 0 && t.productId && !activeProductIds.has(t.productId)) {
        return false;
      }
      const due = typeof t.dueDate === 'string' ? t.dueDate.slice(0, 10) : '';
      const isOverdue = Boolean(due && due < todayStr);
      const isCritical =
        String(t.priority || '').toLowerCase() === 'critical' ||
        String(t.status || '').toLowerCase() === 'blocked';
      return isOverdue || isCritical;
    })
    .sort((a, b) => {
      const aCrit = String(a.priority || '').toLowerCase() === 'critical' ? 1 : 0;
      const bCrit = String(b.priority || '').toLowerCase() === 'critical' ? 1 : 0;
      if (aCrit !== bCrit) return bCrit - aCrit;
      return String(a.dueDate || '9999-12-31').localeCompare(String(b.dueDate || '9999-12-31'));
    });

  // DVT & 60-Unit Pilot Readiness
  const dvtDoc = gtmBudgets.find((d) => d.id === 'spx_dvt_test_gates_v1');
  const pilotDoc = gtmBudgets.find((d) => d.id === 'spx_pilot_batch_60_v1');
  const dvtResults: Record<string, DvtTestResultEntry> = dvtDoc?.results || {};
  const pilotUnits: Record<string, PilotUnitRecord> = pilotDoc?.units || {};
  const dvtSummary = computeDvtSummary(dvtResults);

  let pilotPassed = 0;
  let pilotFailed = 0;
  for (const unit of PILOT_BATCH_60_UNITS) {
    const verdict = computePilotUnitVerdict(pilotUnits[unit.unitCode], unit.sku);
    if (verdict === 'PASS') pilotPassed += 1;
    else if (verdict === 'FAIL') pilotFailed += 1;
  }

  // Optional AI Executive Brief
  let aiSummaryText = '';
  if (options.includeAiSummary && targetReports.length > 0) {
    aiSummaryText = await generateExecutiveAiBrief(
      deps.getServerGeminiClient,
      targetReports,
      p0BlockersCount,
      attentionTasks.length
    );
  }

  const appUrl = (process.env.APP_URL || DEFAULT_PORTAL_URL).trim().replace(/\/+$/, '');

  // Build HTML Executive Digest
  let message = `🏛️ <b>Smart Pyramids Lab | 8 PM Executive Digest</b>\n`;
  message += `📅 <b>Date:</b> ${escapeHtml(displayDate)} (${escapeHtml(todayStr)})\n`;
  message += `👥 <b>Daily Reports:</b> ${submittedCount}/${expectedCount || submittedCount} engineers (${submissionPct}%)`;
  message += ` | ⏱️ ${totalHours.toFixed(1)} hrs | ⭐ ${avgConfidence}/5\n`;
  message += `🚦 <b>Pilot Gate:</b> ${escapeHtml(dvtSummary.verdict)} — DVT <b>${dvtSummary.passed}/${dvtSummary.total}</b> (P0 open: ${dvtSummary.p0Open}) | Pilot QC <b>${pilotPassed}/${PILOT_BATCH_60_UNITS.length}</b>${pilotFailed > 0 ? ` (❌ ${pilotFailed})` : ''}\n`;

  // 1. P0 & Active Blockers right at the top
  if (activeBlockers.length > 0) {
    message += `\n🚨 <b>Active Blockers (${activeBlockers.length}${p0BlockersCount > 0 ? ` • ${p0BlockersCount} P0` : ''}):</b>\n`;
    activeBlockers.forEach((b) => {
      const tag = b.isP0 ? '🔴 <b>[P0]</b>' : '🟠 <b>[P1]</b>';
      message += `${tag} <b>${escapeHtml(b.engineer)}</b>: ${escapeHtml(b.text.slice(0, 220))}\n`;
    });
  } else if (targetReports.length > 0) {
    message += `\n✅ <b>Blockers:</b> None reported today.\n`;
  }

  // 2. Missing Daily Reports
  if (missingEngineers.length > 0) {
    const names = missingEngineers.map((u) => escapeHtml(u.name || u.displayName || u.email));
    message += `\n⏳ <b>Missing Today's Report (${missingEngineers.length}):</b> ${names.join(', ')}\n`;
  }

  // 3. Overdue & Critical Open Tasks
  if (attentionTasks.length > 0) {
    message += `\n📌 <b>Critical & Overdue Tasks (${attentionTasks.length}):</b>\n`;
    attentionTasks.slice(0, 6).forEach((t) => {
      const assignee = userNameById.get(t.assigneeId) || t.assigneeName || 'Unassigned';
      const prod = productNameById.get(t.productId) || '';
      const due = typeof t.dueDate === 'string' && t.dueDate ? t.dueDate.slice(0, 10) : 'No due';
      const overdueTag = due !== 'No due' && due < todayStr ? '⚠️ Overdue' : '🔥 Critical';
      message += `• ${overdueTag} <b>${escapeHtml(t.title)}</b> — ${escapeHtml(assignee)}${prod ? ` (${escapeHtml(prod)})` : ''} [${escapeHtml(due)}]\n`;
    });
    if (attentionTasks.length > 6) {
      message += `  <i>+${attentionTasks.length - 6} more open critical/overdue tasks in portal</i>\n`;
    }
  }

  // 4. Optional AI Executive Brief
  if (aiSummaryText) {
    message += `\n💡 <b>AI Executive Brief:</b>\n${escapeHtml(aiSummaryText)}\n`;
  }

  // 5. Concise Per-Engineer Highlights
  message += `\n━━━━━━━━━━━━━━━━━━━━━\n`;
  if (targetReports.length === 0) {
    message += `⚠️ <i>No daily reports submitted yet for ${escapeHtml(todayStr)}.</i>\n`;
  } else {
    message += `📋 <b>Engineer Submissions (${targetReports.length}):</b>\n\n`;
    targetReports.forEach((report, idx) => {
      const name = escapeHtml(report.userName || report.name || 'Team Engineer');
      const role = escapeHtml(report.userRole || report.role || report.department || 'R&D');
      const hours = Number(report.hoursWorked) || Number(report.hours) || 0;
      const rating = report.rating || report.confidenceScore || '5';
      const rawCompleted = String(
        report.tasksCompleted || report.accomplishments || report.tasks || 'Completed assigned work.'
      );
      const completedLines = rawCompleted
        .split('\n')
        .map((l) => l.trim().replace(/^[•*\-\s]+/, ''))
        .filter(Boolean)
        .slice(0, 3);
      const rawTomorrow = String(
        report.planForTomorrow || report.tomorrowGoals || report.plan || ''
      ).trim();
      const firstTomorrow = rawTomorrow
        .split('\n')
        .map((l) => l.trim().replace(/^[•*\-\s]+/, ''))
        .filter(Boolean)[0];

      message += `👤 <b>${idx + 1}. ${name}</b> | <i>${role}</i> (${hours}h • ⭐${rating}/5)\n`;
      completedLines.forEach((line) => {
        message += `  • ${escapeHtml(line.slice(0, 180))}\n`;
      });
      if (firstTomorrow) {
        message += `  🎯 <i>Next:</i> ${escapeHtml(firstTomorrow.slice(0, 160))}\n`;
      }
      if (report.gitCommitHash || report.commitUrl) {
        message += `  🔗 Commit: <code>${escapeHtml(report.gitCommitHash || report.commitUrl)}</code>\n`;
      }
      message += `─────────────────────\n`;
    });
  }

  message += `\n🌐 <a href="${appUrl}/reports">Open Reports Hub</a> • <a href="${appUrl}/">Executive Dashboard</a>\n`;
  message += `🤖 <i>Smart Pyramids Lab • Automated 8 PM Cairo Digest</i>`;

  return {
    date: todayStr,
    message,
    stats: {
      submittedCount,
      expectedCount,
      missingCount: missingEngineers.length,
      missingEngineers: missingEngineers.map((u) => u.name || u.displayName || u.email),
      p0BlockersCount,
      activeBlockersCount: activeBlockers.length,
      overdueTasksCount: attentionTasks.length,
      dvtPassed: dvtSummary.passed,
      dvtTotal: dvtSummary.total,
      dvtVerdict: dvtSummary.verdict,
      pilotPassed,
      pilotTotal: PILOT_BATCH_60_UNITS.length,
    },
  };
}

export async function generateAndSendExecutiveTelegramDigest(
  deps: ExecutiveDigestDeps,
  options: { dateStr?: string; force?: boolean } = {}
) {
  const config = await deps.getTelegramConfig();
  const targetChatId = config.chatId || config.channelId || '';
  if (!config.botToken || !targetChatId) {
    throw new Error('Telegram bot is not configured. Please set Bot Token and Chat ID.');
  }
  if (!config.enabled && !options.force) {
    console.log('Telegram daily digest is disabled in settings. Skipping.');
    return { success: false, skipped: true, message: 'Telegram daily digest is disabled.' };
  }

  const built = await buildExecutiveTelegramDigest(deps, {
    dateStr: options.dateStr,
    includeAiSummary: Boolean(config.includeAiSummary),
  });

  const results = await deps.sendTelegramChunkedMessages(
    config.botToken,
    targetChatId,
    built.message
  );

  await deps.saveTelegramConfig({
    lastSentAt: new Date().toISOString(),
    lastStatus: 'success',
    lastError: undefined,
  });

  return {
    success: true,
    date: built.date,
    reportsCount: built.stats.submittedCount,
    partsCount: results.length,
    ...built.stats,
  };
}
