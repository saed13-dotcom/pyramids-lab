import { getUserName } from '../utils/userHelpers';
import { isTaskCompletedStatus } from '../utils/taskStatus';

export interface CompileReportingMetricsInput {
  samplesList: any[];
  tasksList: any[];
  dailyReportsList: any[];
  inventoryList: any[];
  usersList: any[];
  projectId: string;
  databaseId: string;
  apiKey?: string;
  now?: Date;
}

/**
 * Pure, environment-agnostic compiler that aggregates Lab reporting metrics
 * identically across both Express server endpoints and client-side Firestore sync.
 */
export function compileReportingSummary({
  samplesList,
  tasksList,
  dailyReportsList,
  inventoryList,
  usersList,
  projectId,
  databaseId,
  apiKey = '',
  now = new Date(),
}: CompileReportingMetricsInput) {
  const todayStr = now.toISOString().slice(0, 10);
  const currentMonthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  // 1. Samples metrics
  const samplesToday = samplesList.filter((s: any) => (s.createdAt || '').startsWith(todayStr));
  const samplesThisMonth = samplesList.filter((s: any) => (s.createdAt || '').startsWith(currentMonthStr));

  const byStatus: Record<string, number> = {};
  const byPriority: Record<string, number> = { high: 0, normal: 0, low: 0 };

  samplesList.forEach((s: any) => {
    const st = s.status || 'Pending Lab Testing';
    byStatus[st] = (byStatus[st] || 0) + 1;
    const pr = (s.priority || 'normal').toLowerCase();
    if (pr in byPriority) byPriority[pr]++;
  });

  const recentSamples = [...samplesList]
    .sort((a: any, b: any) => (b.createdAt || '').localeCompare(a.createdAt || ''))
    .slice(0, 10)
    .map((s: any) => ({
      id: s.id,
      sampleNumber: s.sampleNumber || s.title || `SMP-${String(s.id || '').slice(0, 5)}`,
      testType: s.testType || 'General Lab Analysis',
      status: s.status || 'In Processing',
      priority: s.priority || 'normal',
      createdAt: s.createdAt || now.toISOString(),
      createdByName: s.createdByName || 'Lab Team',
    }));

  const resolveUserName = (uidOrId?: string) => getUserName(usersList, uidOrId, 'Unassigned');

  const employees = usersList.map((u: any) => ({
    id: String(u.id || u.uid || ''),
    name: String(u.name || u.displayName || u.email || 'Employee'),
    role: String(u.role || 'Team Member'),
  }));

  // 2. Tasks metrics
  const formattedTasksList = [...tasksList]
    .sort((a: any, b: any) => (b.dueDate || b.createdAt || '').localeCompare(a.dueDate || a.createdAt || ''))
    .map((t: any) => {
      const isCompleted = isTaskCompletedStatus(t.status);
      const isOverdue = !isCompleted && Boolean(t.dueDate) && t.dueDate < todayStr;
      const status: 'completed' | 'in_progress' | 'overdue' = isCompleted
        ? 'completed'
        : isOverdue
        ? 'overdue'
        : 'in_progress';

      return {
        id: String(t.id || ''),
        title: String(t.title || 'Untitled Task'),
        assignedTo: String(t.assignedTo || ''),
        assignedToName: String(resolveUserName(t.assignedTo) || t.assignedToName || 'Unassigned'),
        status,
        priority: String(t.priority || 'Normal'),
        dueDate: String(t.dueDate || ''),
        createdAt: String(t.createdAt || ''),
        completedAt: isCompleted ? String(t.completedAt || t.updatedAt || t.createdAt || '') : '',
      };
    });

  let tasksCompleted = 0;
  let tasksInProgress = 0;
  let tasksOverdue = 0;

  formattedTasksList.forEach((t) => {
    if (t.status === 'completed') tasksCompleted++;
    else if (t.status === 'overdue') tasksOverdue++;
    else tasksInProgress++;
  });

  const tasksTotal = formattedTasksList.length;
  const taskCompletionRatePercent =
    tasksTotal > 0 ? Number(((tasksCompleted / tasksTotal) * 100).toFixed(1)) : 0;

  const formattedCompletedTasksSummary = formattedTasksList
    .filter((t) => t.status === 'completed')
    .sort((a, b) => (b.completedAt || b.createdAt || '').localeCompare(a.completedAt || a.createdAt || ''))
    .map((t) => ({
      id: t.id,
      title: t.title,
      assignedTo: t.assignedTo,
      assignedToName: t.assignedToName,
      priority: t.priority,
      dueDate: t.dueDate,
      completedAt: t.completedAt || now.toISOString(),
    }));

  // 3. Daily reports metrics
  const todayReports = dailyReportsList.filter((r: any) =>
    (r.date || r.createdAt || '').startsWith(todayStr)
  );
  let hoursLoggedToday = 0;
  const blockersReportedToday: Array<{ engineer: string; blocker: string }> = [];

  todayReports.forEach((r: any) => {
    hoursLoggedToday += Number(r.hoursWorked || r.hours || 0);
    const bl = (r.blockers || '').trim();
    if (bl && !bl.toLowerCase().includes('none') && !bl.includes('لا توجد')) {
      blockersReportedToday.push({
        engineer: getUserName(usersList, r.uid, '') || r.userName || r.name || 'Engineer',
        blocker: bl,
      });
    }
  });

  const formattedDailyReportsList = [...dailyReportsList]
    .sort((a: any, b: any) => (b.date || b.createdAt || '').localeCompare(a.date || a.createdAt || ''))
    .map((r: any) => ({
      id: String(r.id || ''),
      engineer: String(r.uid || r.userName || r.name || r.engineer || 'Lab Engineer'),
      engineerName: String(
        getUserName(usersList, r.uid, '') || r.userName || r.name || 'Lab Engineer'
      ),
      date: String(r.date || (r.createdAt ? String(r.createdAt).slice(0, 10) : '')),
      summary: String(
        r.accomplishments || r.tasksCompleted || r.summary || r.content || r.description || 'Lab Daily Report'
      ),
      hours: Number(r.hoursWorked ?? r.hours ?? 0),
      blockers: String(r.blockers || ''),
    }));

  // 4. Inventory metrics
  let lowStockAlertsCount = 0;
  let totalInventoryValuationUSD = 0;
  const lowStockItems: Array<{
    id: string;
    name: string;
    quantity: number;
    reorderLevel: number;
    category: string;
  }> = [];

  inventoryList.forEach((item: any) => {
    const qty = Number(item.quantity || 0);
    const cost = Number(item.unitCost || 0);
    const reorder = Number(item.reorderLevel || 10);
    totalInventoryValuationUSD += qty * cost;

    if (qty <= reorder) {
      lowStockAlertsCount++;
      lowStockItems.push({
        id: item.id,
        name: item.name || 'Inventory Item',
        quantity: qty,
        reorderLevel: reorder,
        category: item.category || 'General',
      });
    }
  });

  // 5. Critical alerts
  const criticalAlerts = [
    ...blockersReportedToday.map((b) => ({
      type: 'engineering_blocker',
      severity: 'high',
      icon: '🚨',
      message: `Work Blocker: ${b.engineer} - ${b.blocker}`,
    })),
    ...lowStockItems.map((i) => ({
      type: 'low_stock',
      severity: 'warning',
      icon: '📦',
      message: `Low stock alert: ${i.name} (Remaining: ${i.quantity} / Min: ${i.reorderLevel})`,
    })),
    ...(tasksOverdue > 0
      ? [
          {
            type: 'overdue_deliverables',
            severity: 'high',
            icon: '⏰',
            message: `${tasksOverdue} lab tasks are overdue for delivery`,
          },
        ]
      : []),
  ];

  const directRestEndpoint = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/reporting/summary${
    apiKey ? `?key=${apiKey}` : ''
  }`;

  return {
    updatedAt: now.toISOString(),
    meta: {
      labName: 'Smart Pyramids Laboratory',
      system: 'SPX Intelligence & Reporting Hub',
      projectId,
      databaseId,
      directRestEndpoint,
    },
    overview: {
      samplesTotal: samplesList.length,
      samplesToday: samplesToday.length,
      samplesThisMonth: samplesThisMonth.length,
      tasksTotal,
      tasksCompleted,
      tasksInProgress,
      tasksOverdue,
      taskCompletionRatePercent,
      dailyReportsToday: todayReports.length,
      hoursLoggedToday,
      blockersTodayCount: blockersReportedToday.length,
      inventoryTotalItems: inventoryList.length,
      lowStockAlertsCount,
      totalInventoryValuationUSD: Number(totalInventoryValuationUSD.toFixed(2)),
    },
    samplesBreakdown: {
      byStatus,
      byPriority,
      recentSamples,
    },
    inventorySummary: {
      lowStockItems,
    },
    criticalAlerts,
    dailyReportsList: formattedDailyReportsList,
    tasksList: formattedTasksList,
    completedTasksSummary: formattedCompletedTasksSummary,
    employees,
    employeesList: employees,
  };
}
