import { Task, DailyReport, User, DeliverableItem, DeliverableDocument, DeliverableApprovalStatus } from '../types';

/**
 * Normalizes Arabic and English text for accurate keyword matching.
 */
function normalizeText(text: string): string {
  if (!text) return '';
  return text
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/[ة]/g, 'ه')
    .replace(/[ى]/g, 'ي')
    .replace(/[\u064B-\u065F]/g, '') // strip tashkeel
    .replace(/[^\p{L}\p{N}\s]/gu, ' ') // keep letters and numbers
    .replace(/\s+/g, ' ')
    .trim();
}

const STOPWORDS = new Set([
  'في', 'من', 'على', 'إلى', 'الى', 'عن', 'مع', 'هذا', 'هذه', 'تم', 'تمت', 'يتم', 'كان', 'كانت',
  'عمل', 'العمل', 'مهام', 'مهمة', 'تقرير', 'يوم', 'اليوم', 'اليومي', 'فريق', 'مهندس', 'انجاز',
  'انجازات', 'تطوير', 'تعديل', 'متابعة', 'the', 'a', 'an', 'and', 'or', 'in', 'on', 'at', 'to',
  'for', 'of', 'with', 'by', 'is', 'was', 'are', 'been', 'task', 'report', 'done', 'work'
]);

function extractKeywords(text: string): string[] {
  const norm = normalizeText(text);
  const words = norm.split(' ');
  return words.filter(w => w.length > 2 && !STOPWORDS.has(w));
}

/**
 * Calculates Levenshtein edit distance between two strings.
 */
export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const row: number[] = [];
  for (let j = 0; j <= b.length; j++) row[j] = j;

  for (let i = 1; i <= a.length; i++) {
    let prev = i;
    for (let j = 1; j <= b.length; j++) {
      let val: number;
      if (a[i - 1] === b[j - 1]) {
        val = row[j - 1];
      } else {
        val = Math.min(row[j - 1] + 1, prev + 1, row[j] + 1);
      }
      row[j - 1] = prev;
      prev = val;
    }
    row[b.length] = prev;
  }
  return row[b.length];
}

/**
 * Returns fuzzy similarity ratio between 0.0 and 1.0 based on edit distance.
 */
export function fuzzyStringSimilarity(a: string, b: string): number {
  if (!a && !b) return 1.0;
  if (!a || !b) return 0.0;
  const s1 = a.toLowerCase();
  const s2 = b.toLowerCase();
  if (s1 === s2) return 1.0;
  const maxLen = Math.max(s1.length, s2.length);
  if (maxLen === 0) return 1.0;
  const dist = levenshteinDistance(s1, s2);
  return Math.max(0, 1 - dist / maxLen);
}

/**
 * Strips common Arabic prefixes (الـ، كالـ، بالـ، فالـ، للـ، وـ) for root/token matching.
 */
export function stripArabicPrefixes(word: string): string {
  if (!word || word.length <= 3) return word;
  if (word.startsWith('ال') && word.length > 3) return word.slice(2);
  if ((word.startsWith('كال') || word.startsWith('بال') || word.startsWith('فال')) && word.length > 4) {
    return word.slice(3);
  }
  if (word.startsWith('لل') && word.length > 3) return word.slice(2);
  if ((word.startsWith('و') || word.startsWith('ف') || word.startsWith('ب') || word.startsWith('ل')) && word.length > 4) {
    return word.slice(1);
  }
  return word;
}

/**
 * Performs fuzzy token match between task keywords and report text words.
 * Considers exact substring matches, prefix stripping, and edit distance similarity.
 */
export function fuzzyTokenMatch(
  taskKeywords: string[],
  reportKeywords: string[],
  threshold = 0.72
): { score: number; matchedKeywords: string[]; averageSimilarity: number } {
  if (taskKeywords.length === 0 || reportKeywords.length === 0) {
    return { score: 0, matchedKeywords: [], averageSimilarity: 0 };
  }

  const matchedKeywords: string[] = [];
  let totalSim = 0;

  for (const tWord of taskKeywords) {
    const cleanT = stripArabicPrefixes(tWord);
    let bestSim = 0;
    let bestMatchedWord = '';

    for (const rWord of reportKeywords) {
      const cleanR = stripArabicPrefixes(rWord);

      if (cleanT === cleanR) {
        bestSim = 1.0;
        bestMatchedWord = tWord;
        break;
      }

      if ((cleanR.length > 3 && cleanT.includes(cleanR)) || (cleanT.length > 3 && cleanR.includes(cleanT))) {
        const subSim = 0.90;
        if (subSim > bestSim) {
          bestSim = subSim;
          bestMatchedWord = tWord;
        }
      }

      const sim = fuzzyStringSimilarity(cleanT, cleanR);
      if (sim > bestSim) {
        bestSim = sim;
        bestMatchedWord = tWord;
      }
    }

    if (bestSim >= threshold) {
      matchedKeywords.push(bestMatchedWord || tWord);
      totalSim += bestSim;
    }
  }

  const matchRatio = matchedKeywords.length / taskKeywords.length;
  const score = Math.min(100, Math.round(matchRatio * 100));
  const avgSim = matchedKeywords.length > 0 ? totalSim / matchedKeywords.length : 0;

  return { score, matchedKeywords: Array.from(new Set(matchedKeywords)), averageSimilarity: avgSim };
}

/**
 * Computes semantic / keyword overlap confidence between text A and text B.
 * Returns a value between 0 and 100 using both exact and fuzzy matching.
 */
export function computeMatchScore(taskText: string, reportText: string): number {
  const taskKeywords = extractKeywords(taskText);
  if (taskKeywords.length === 0) return 0;

  const reportKeywords = extractKeywords(reportText);
  if (reportKeywords.length === 0) return 0;

  const fuzzy = fuzzyTokenMatch(taskKeywords, reportKeywords);
  return fuzzy.score;
}

export interface MatchResult {
  report: DailyReport;
  confidence: number;
  reason: string;
  isDirect: boolean;
}

/**
 * Finds all linked and smart-suggested daily reports for a given task.
 */
export function findMatchingReportsForTask(
  task: Task,
  reports: DailyReport[],
  users: User[] = []
): MatchResult[] {
  const results: MatchResult[] = [];
  const assignedUser = users.find(u => u.uid === task.assignedTo);
  const userNames = [
    assignedUser?.name,
    assignedUser?.email?.split('@')[0]
  ].filter(Boolean).map(n => normalizeText(n as string));

  const taskSearchText = `${task.title} ${task.expectedOutput || ''}`;

  for (const rep of reports) {
    // 1. Direct explicit link via selectedTasks array
    if (rep.selectedTasks && rep.selectedTasks.includes(task.id)) {
      results.push({
        report: rep,
        confidence: 100,
        reason: 'Directly linked in daily report',
        isDirect: true
      });
      continue;
    }

    // 2. Author matching check
    const isAuthor = rep.uid === task.assignedTo || 
      (rep.userName && userNames.some(un => normalizeText(rep.userName || '').includes(un)));

    // 3. Keyword analysis in report text
    const reportText = `${rep.accomplishments || ''} ${rep.tomorrowGoals || ''} ${rep.blockers || ''}`;
    const score = computeMatchScore(taskSearchText, reportText);

    // Boost score if the author is the assigned engineer
    let finalScore = score;
    let reasons: string[] = [];

    if (isAuthor) {
      finalScore = Math.min(100, score + 25);
      reasons.push('Assigned engineer');
    }

    if (score > 30) {
      reasons.push(`Keyword match (${score}%)`);
    }

    // Direct ID mention in text
    if (reportText.includes(task.id)) {
      finalScore = 95;
      reasons.push('Task ID explicitly referenced');
    }

    if (finalScore >= 40) {
      results.push({
        report: rep,
        confidence: finalScore,
        reason: reasons.join(' + ') || 'Contextual smart match',
        isDirect: false
      });
    }
  }

  // Sort descending by confidence
  return results.sort((a, b) => b.confidence - a.confidence);
}

/**
 * Suggests matching tasks for a given daily report (useful in report creation/editing).
 */
export function suggestTasksForReport(
  report: Partial<DailyReport>,
  tasks: Task[],
  users: User[] = []
): { task: Task; confidence: number; reason: string; isPreselected: boolean }[] {
  const reportText = `${report.accomplishments || ''} ${report.tomorrowGoals || ''}`;
  const preselected = new Set(report.selectedTasks || []);

  const scored = tasks.map(task => {
    if (preselected.has(task.id)) {
      return {
        task,
        confidence: 100,
        reason: 'Preselected in report',
        isPreselected: true
      };
    }

    const isAssigned = report.uid && task.assignedTo === report.uid;
    const taskText = `${task.title} ${task.expectedOutput || ''}`;
    const score = computeMatchScore(taskText, reportText);

    let confidence = score;
    const reasons: string[] = [];

    if (isAssigned) {
      confidence = Math.min(100, confidence + 20);
      reasons.push('Assigned to you');
    }
    if (score > 25) {
      reasons.push(`Accomplishments match (${score}%)`);
    }

    return {
      task,
      confidence,
      reason: reasons.join(' • ') || 'Smart suggested task',
      isPreselected: false
    };
  });

  // Filter relevant items and sort
  return scored
    .filter(item => item.isPreselected || item.confidence >= 35)
    .sort((a, b) => {
      if (a.isPreselected && !b.isPreselected) return -1;
      if (!a.isPreselected && b.isPreselected) return 1;
      return b.confidence - a.confidence;
    });
}

export interface FuzzyTaskMatchResult {
  task: Task;
  confidence: number;
  isAssignedToAuthor: boolean;
  isOpen: boolean;
  isDirectlyLinked: boolean;
  matchedKeywords: string[];
  matchReasons: string[];
  taskStatus: 'Pending' | 'In Progress' | 'Completed';
  priority?: 'High' | 'Medium' | 'Low';
  expectedOutput: string;
}

/**
 * Uses fuzzy matching to suggest relevant OPEN tasks for a specific engineer
 * based on their daily report content (accomplishments, deliverables, milestones).
 */
export function suggestOpenTasksForReport(
  report: DailyReport,
  allTasks: Task[],
  users: User[] = [],
  options?: {
    engineerOnly?: boolean;
    includeCompleted?: boolean;
    minConfidence?: number;
  }
): FuzzyTaskMatchResult[] {
  const engineerOnly = options?.engineerOnly ?? false;
  const includeCompleted = options?.includeCompleted ?? false;
  const minConfidence = options?.minConfidence ?? 0;

  const reportAuthorUid = report.uid;
  const authorUser = users.find(u => u.uid === reportAuthorUid);
  const authorNames = [
    report.userName,
    authorUser?.name,
    authorUser?.email?.split('@')[0]
  ].filter(Boolean).map(n => normalizeText(n as string));

  const reportText = `${report.accomplishments || ''} ${report.tomorrowGoals || ''} ${report.blockers || ''}`;
  const reportKeywords = extractKeywords(reportText);
  const preselected = new Set(report.selectedTasks || []);

  const results: FuzzyTaskMatchResult[] = [];

  for (const task of allTasks) {
    const isDirectlyLinked = preselected.has(task.id);
    const isOpen = task.status !== 'Completed';

    // Skip completed tasks unless includeCompleted is requested or it is already linked
    if (!includeCompleted && !isOpen && !isDirectlyLinked) {
      continue;
    }

    const assignedUser = users.find(u => u.uid === task.assignedTo);
    const isAssignedToAuthor = task.assignedTo === reportAuthorUid || 
      (assignedUser?.name && authorNames.some(an => normalizeText(assignedUser.name).includes(an))) ||
      (assignedUser?.email && authorNames.some(an => normalizeText(assignedUser.email).includes(an)));

    // If engineerOnly option is active, skip tasks not assigned to this engineer unless already linked
    if (engineerOnly && !isAssignedToAuthor && !isDirectlyLinked) {
      continue;
    }

    const taskText = `${task.title} ${task.expectedOutput || ''}`;
    const taskKeywords = extractKeywords(taskText);

    const fuzzy = fuzzyTokenMatch(taskKeywords, reportKeywords, 0.70);
    const reasons: string[] = [];

    let confidence = fuzzy.score;

    if (isDirectlyLinked) {
      confidence = 100;
      reasons.push('Currently linked to report');
    } else {
      if (isAssignedToAuthor) {
        // Boost open tasks assigned to this engineer
        confidence = Math.min(100, confidence + (isOpen ? 25 : 10));
        reasons.push(`Assigned to report author (${task.status})`);
      }

      if (fuzzy.matchedKeywords.length > 0) {
        reasons.push(`Keyword match: ${fuzzy.matchedKeywords.slice(0, 3).join(', ')}`);
      }

      // Check title fuzzy match against report text
      const titleSim = fuzzyStringSimilarity(task.title, report.accomplishments || '');
      if (titleSim > 0.4) {
        confidence = Math.min(100, Math.max(confidence, Math.round(titleSim * 100)));
        reasons.push(`Title context match (${Math.round(titleSim * 100)}%)`);
      }

      // Direct task ID mentioned in accomplishments text
      if (reportText.includes(task.id)) {
        confidence = 98;
        reasons.push('Task ID explicitly referenced');
      }

      // If it's an open task assigned to this engineer with no keywords, give base relevant score
      if (confidence < 25 && isAssignedToAuthor && isOpen) {
        confidence = 35;
        reasons.push('Active open task assigned to author');
      }
    }

    if (confidence >= minConfidence || isDirectlyLinked) {
      results.push({
        task,
        confidence,
        isAssignedToAuthor,
        isOpen,
        isDirectlyLinked,
        matchedKeywords: fuzzy.matchedKeywords,
        matchReasons: reasons.length > 0 ? reasons : ['Smart suggested match'],
        taskStatus: task.status,
        priority: task.priority,
        expectedOutput: task.expectedOutput || ''
      });
    }
  }

  // Sort: 1) Directly linked first, 2) Assigned to author, 3) Highest confidence
  return results.sort((a, b) => {
    if (a.isDirectlyLinked && !b.isDirectlyLinked) return -1;
    if (!a.isDirectlyLinked && b.isDirectlyLinked) return 1;

    if (a.isAssignedToAuthor && !b.isAssignedToAuthor && Math.abs(a.confidence - b.confidence) < 15) return -1;
    if (!a.isAssignedToAuthor && b.isAssignedToAuthor && Math.abs(a.confidence - b.confidence) < 15) return 1;

    return b.confidence - a.confidence;
  });
}

/**
 * Compiles a comprehensive Deliverables & Tasks matrix for all engineers.
 */
export function buildDeliverablesMatrix(
  tasks: Task[],
  reports: DailyReport[],
  users: User[]
): DeliverableItem[] {
  const userMap = new Map<string, User>();
  users.forEach(u => userMap.set(u.uid, u));

  return tasks.map(task => {
    const engineer = userMap.get(task.assignedTo);
    const engineerName = engineer?.name || engineer?.email || 'Unassigned';
    const engineerRole = engineer?.role || 'Team Member';

    const matchResults = findMatchingReportsForTask(task, reports, users);
    const linkedReports = matchResults.map(m => m.report);
    const topMatch = matchResults[0];

    const matchConfidence = topMatch ? topMatch.confidence : 0;
    const matchReason = topMatch ? topMatch.reason : 'No linked reports yet';

    // Parse required documents from task
    const requiredDocs: string[] = [];
    if (task.requiredDocuments && Array.isArray(task.requiredDocuments)) {
      requiredDocs.push(...task.requiredDocuments);
    } else if (task.expectedOutput) {
      // Heuristic: check if expected output mentions documents / deliverables
      const lowerOut = task.expectedOutput.toLowerCase();
      if (lowerOut.includes('schematic') || lowerOut.includes('pcb') || lowerOut.includes('مخطط')) {
        requiredDocs.push('Engineering Schematic / PCB Layout');
      }
      if (lowerOut.includes('firmware') || lowerOut.includes('code') || lowerOut.includes('كود')) {
        requiredDocs.push('Source Code / Firmware Package');
      }
      if (lowerOut.includes('test') || lowerOut.includes('تقرير') || lowerOut.includes('datasheet')) {
        requiredDocs.push('Test & Quality Report');
      }
      if (lowerOut.includes('bom') || lowerOut.includes('مكونات')) {
        requiredDocs.push('Bill of Materials (BOM) Sheet');
      }
    }

    // Collect submitted documents from task and linked reports
    const submittedDocs: DeliverableDocument[] = [];
    if (task.submittedDocuments && Array.isArray(task.submittedDocuments)) {
      submittedDocs.push(...task.submittedDocuments);
    }
    // Also include attachments from linked reports as documents
    for (const rep of linkedReports) {
      if (rep.driveUrl) {
        submittedDocs.push({
          id: `rep-drive-${rep.id}`,
          title: `Daily report log - ${rep.date || ''} (Google Drive)`,
          url: rep.driveUrl,
          submittedAt: rep.date || new Date().toISOString(),
          submittedBy: rep.userName || rep.userEmail,
          type: 'drive'
        });
      }
      if (rep.attachments && Array.isArray(rep.attachments)) {
        for (const att of rep.attachments) {
          submittedDocs.push({
            id: `att-${att.id || Math.random()}`,
            title: att.name || 'Engineering Report Attachment',
            url: att.url || att.webViewLink || '#',
            submittedAt: rep.date || new Date().toISOString(),
            submittedBy: rep.userName,
            type: 'external'
          });
        }
      }
    }

    // Document status determination
    let documentStatus: 'attached' | 'missing' | 'optional' = 'optional';
    if (submittedDocs.length > 0) {
      documentStatus = 'attached';
    } else if (requiredDocs.length > 0 || task.status === 'Completed') {
      documentStatus = 'missing';
    }

    // Approval status defaults
    const approvalStatus: DeliverableApprovalStatus = 
      task.approvalStatus || (task.status === 'Completed' ? 'pending' : 'pending');

    const lastReportedDate = linkedReports[0]?.date || undefined;

    return {
      id: task.id,
      task,
      engineer,
      engineerName,
      engineerRole,
      expectedOutput: task.expectedOutput || 'Approved technical deliverables handover',
      requiredDocuments: requiredDocs,
      submittedDocuments: submittedDocs,
      linkedReports,
      matchConfidence,
      matchReason,
      isCompleted: task.status === 'Completed',
      approvalStatus,
      documentStatus,
      lastReportedDate
    };
  });
}

export interface EngineerSummary {
  userId: string;
  name: string;
  email: string;
  role: string;
  totalTasks: number;
  completedTasks: number;
  pendingTasks: number;
  approvedDeliverables: number;
  missingDocumentsCount: number;
  reportsSubmittedCount: number;
  completionRate: number; // percentage
  complianceRate: number; // percentage of completed tasks having approved docs
}

/**
 * Calculates engineer-by-engineer executive deliverables summary.
 */
export function computeEngineerSummaries(
  matrix: DeliverableItem[],
  reports: DailyReport[],
  users: User[]
): EngineerSummary[] {
  const result: EngineerSummary[] = [];

  for (const user of users) {
    const engineerItems = matrix.filter(item => item.task.assignedTo === user.uid);
    const engineerReports = reports.filter(r => r.uid === user.uid);

    const totalTasks = engineerItems.length;
    const completedTasks = engineerItems.filter(i => i.isCompleted).length;
    const pendingTasks = totalTasks - completedTasks;
    const approvedDeliverables = engineerItems.filter(i => i.approvalStatus === 'approved').length;
    const missingDocumentsCount = engineerItems.filter(i => i.documentStatus === 'missing').length;

    const completionRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
    const complianceRate = completedTasks > 0 ? Math.round((approvedDeliverables / completedTasks) * 100) : 0;

    result.push({
      userId: user.uid,
      name: user.name || user.email || 'Engineer',
      email: user.email,
      role: user.role,
      totalTasks,
      completedTasks,
      pendingTasks,
      approvedDeliverables,
      missingDocumentsCount,
      reportsSubmittedCount: engineerReports.length,
      completionRate,
      complianceRate
    });
  }

  // Sort by total tasks or name
  return result.sort((a, b) => b.totalTasks - a.totalTasks);
}
