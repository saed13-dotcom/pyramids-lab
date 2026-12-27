import { doc, setDoc, getDoc, collection, getDocs } from 'firebase/firestore';
import { db } from '../firebase';
import firebaseConfig from '../../firebase-applet-config.json';
import { compileReportingSummary } from '../shared/reportingMetricsCompiler';

export interface ReportingSummaryPayload {
  updatedAt: string;
  meta: {
    labName: string;
    system: string;
    projectId: string;
    databaseId: string;
    directRestEndpoint: string;
  };
  overview: {
    samplesTotal: number;
    samplesToday: number;
    samplesThisMonth: number;
    tasksTotal: number;
    tasksCompleted: number;
    tasksInProgress: number;
    tasksOverdue: number;
    taskCompletionRatePercent: number;
    dailyReportsToday: number;
    hoursLoggedToday: number;
    blockersTodayCount: number;
    inventoryTotalItems: number;
    lowStockAlertsCount: number;
    totalInventoryValuationUSD: number;
  };
  samplesBreakdown: {
    byStatus: Record<string, number>;
    byPriority: Record<string, number>;
    recentSamples: Array<{
      id: string;
      sampleNumber: string;
      testType?: string;
      status: string;
      priority: string;
      createdAt: string;
      createdByName?: string;
    }>;
  };
  inventorySummary: {
    lowStockItems: Array<{
      id: string;
      name: string;
      quantity: number;
      reorderLevel: number;
      category?: string;
    }>;
  };
  criticalAlerts: Array<{
    type: string;
    severity: string;
    icon: string;
    message: string;
  }>;
  dailyReportsList: Array<{
    id: string;
    engineer: string;
    engineerName: string;
    date: string;
    summary: string;
    hours: number;
    blockers: string;
  }>;
  tasksList: Array<{
    id: string;
    title: string;
    assignedTo: string;
    assignedToName: string;
    status: 'completed' | 'in_progress' | 'overdue' | string;
    priority: string;
    dueDate: string;
    createdAt: string;
    completedAt: string;
  }>;
  completedTasksSummary: Array<{
    id: string;
    title: string;
    assignedTo: string;
    assignedToName: string;
    priority: string;
    dueDate?: string;
    completedAt: string;
  }>;
  employees: Array<{
    id: string;
    name: string;
    role: string;
  }>;
  employeesList?: Array<{
    id: string;
    name: string;
    role: string;
  }>;
}

/**
 * Encodes a JavaScript object into Firestore REST API fields format
 */
export function encodeToFirestoreFields(obj: any): Record<string, any> {
  const fields: Record<string, any> = {};
  if (!obj || typeof obj !== 'object') return fields;

  for (const [key, val] of Object.entries(obj)) {
    if (val === null || val === undefined) {
      fields[key] = { nullValue: null };
    } else if (typeof val === 'boolean') {
      fields[key] = { booleanValue: val };
    } else if (typeof val === 'number') {
      if (Number.isInteger(val)) {
        fields[key] = { integerValue: String(val) };
      } else {
        fields[key] = { doubleValue: val };
      }
    } else if (typeof val === 'string') {
      fields[key] = { stringValue: val };
    } else if (Array.isArray(val)) {
      fields[key] = {
        arrayValue: {
          values: val.map(item => {
            if (typeof item === 'object') {
              return { mapValue: { fields: encodeToFirestoreFields(item) } };
            }
            if (typeof item === 'number') {
              return Number.isInteger(item) ? { integerValue: String(item) } : { doubleValue: item };
            }
            if (typeof item === 'boolean') return { booleanValue: item };
            return { stringValue: String(item) };
          })
        }
      };
    } else if (typeof val === 'object') {
      fields[key] = {
        mapValue: { fields: encodeToFirestoreFields(val) }
      };
    }
  }
  return fields;
}

/**
 * Compiles aggregated reporting metrics from Firestore collections
 */
async function safeFetchCollectionDocs(collectionName: string, mapUid = false): Promise<any[]> {
  try {
    const snap = await getDocs(collection(db, collectionName));
    return snap.docs.map((d) =>
      mapUid ? { id: d.id, uid: d.id, ...d.data() } : { id: d.id, ...d.data() }
    );
  } catch (e) {
    console.warn(`Could not read ${collectionName} collection:`, e);
    return [];
  }
}

export async function compileCurrentReportingMetrics(): Promise<ReportingSummaryPayload> {
  const [samplesList, tasksList, dailyReportsList, inventoryList, usersList] = await Promise.all([
    safeFetchCollectionDocs('samples'),
    safeFetchCollectionDocs('tasks'),
    safeFetchCollectionDocs('dailyReports'),
    safeFetchCollectionDocs('inventory'),
    safeFetchCollectionDocs('users', true),
  ]);

  const projectId = firebaseConfig.projectId || 'gen-lang-client-0209240241';
  const databaseId =
    (firebaseConfig as any).firestoreDatabaseId || 'ai-studio-364d47fd-c84d-43e9-a7c8-f51f097acd7d';
  const apiKey = firebaseConfig.apiKey || '';

  return compileReportingSummary({
    samplesList,
    tasksList,
    dailyReportsList,
    inventoryList,
    usersList,
    projectId,
    databaseId,
    apiKey,
  });
}

/**
 * Pushes the compiled metrics summary to Firestore document `/reporting/summary`
 * Uses Firebase Web Client SDK first, falling back to direct REST PATCH
 */
export async function syncReportingSummaryToFirestore(): Promise<{
  success: boolean;
  updatedAt: string;
  error?: string;
}> {
  try {
    const summary = await compileCurrentReportingMetrics();

    // 1. Write via Firebase Client SDK
    try {
      await setDoc(doc(db, 'reporting', 'summary'), summary as any, { merge: true });
      console.log('Reporting summary synced via Firebase SDK at', summary.updatedAt);
      return { success: true, updatedAt: summary.updatedAt };
    } catch (clientErr: any) {
      console.warn('Firebase Client SDK write failed, attempting REST API fallback...', clientErr?.message);
    }

    // 2. Fallback: Write via Firestore REST API PATCH
    const projectId = firebaseConfig.projectId || 'gen-lang-client-0209240241';
    const databaseId = (firebaseConfig as any).firestoreDatabaseId || 'ai-studio-364d47fd-c84d-43e9-a7c8-f51f097acd7d';
    const apiKey = firebaseConfig.apiKey || '';

    const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/reporting/summary?key=${apiKey}`;
    const fields = encodeToFirestoreFields(summary);

    const res = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields })
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`REST PATCH error: ${res.status} ${errText}`);
    }

    console.log('Reporting summary synced via REST API at', summary.updatedAt);
    return { success: true, updatedAt: summary.updatedAt };
  } catch (err: any) {
    console.error('Failed to sync reporting summary to Firestore:', err);
    return { success: false, updatedAt: new Date().toISOString(), error: err?.message || 'Sync failed' };
  }
}
