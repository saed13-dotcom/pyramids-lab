/**
 * Generates a clean, professionally formatted PDF Blob for a Daily Status Report.
 */
export async function generateDailyReportPDF(report: any): Promise<Blob> {
  let jsPDF: any;
  try {
    ({ jsPDF } = await import('jspdf'));
  } catch (err: any) {
    const msg = String(err?.message || err || '');
    if (msg.includes('Failed to fetch dynamically imported module') || msg.includes('Importing a module script failed')) {
      throw new Error('A new version of Smart Pyramids Lab was just deployed. Please refresh the page (Ctrl+Shift+R) and try syncing again.');
    }
    throw err;
  }
  const doc = new jsPDF();

  const primaryColor = [30, 41, 59];  // #1e293b
  const accentColor = [37, 99, 235];   // #2563eb
  const grayColor = [100, 116, 139];  // #64748b
  const lightBg = [248, 250, 252];    // #f8fafc

  // Header Banner
  doc.setFillColor(primaryColor[0], primaryColor[1], primaryColor[2]);
  doc.rect(0, 0, 210, 34, 'F');

  // Title
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('DAILY WORK STATUS REPORT', 14, 18);

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`Report Date: ${report.date || new Date().toISOString().split('T')[0]}  •  Generated for Project Management`, 14, 27);

  // Status Badge
  doc.setFillColor(34, 197, 94); // Emerald Green
  doc.roundedRect(152, 10, 44, 14, 3, 3, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('COMPLETED', 158, 19);

  let y = 44;

  // Author & Work Summary Box
  doc.setFillColor(lightBg[0], lightBg[1], lightBg[2]);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(14, y, 182, 34, 3, 3, 'FD');

  doc.setTextColor(primaryColor[0], primaryColor[1], primaryColor[2]);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text('Contributor:', 18, y + 12);
  doc.setFont('helvetica', 'normal');
  doc.text(`${report.userName || report.userEmail || 'Team Contributor'}`, 48, y + 12);

  doc.setFont('helvetica', 'bold');
  doc.text('Working Hours:', 18, y + 24);
  doc.setFont('helvetica', 'normal');
  doc.text(`${report.hoursWorked || 8} hrs logged (${report.checkIn || '09:00'} - ${report.checkOut || '17:00'})`, 48, y + 24);

  doc.setFont('helvetica', 'bold');
  doc.text('Confidence Rating:', 120, y + 12);
  doc.setFont('helvetica', 'normal');
  doc.text(`${report.confidenceScore || 5} / 5 Stars`, 160, y + 12);

  if (report.qualityScore) {
    doc.setFont('helvetica', 'bold');
    doc.text('Quality Index:', 120, y + 24);
    doc.setFont('helvetica', 'normal');
    doc.text(`${report.qualityScore}% Score`, 160, y + 24);
  }

  y += 44;

  // Section 1: Accomplishments
  doc.setFillColor(accentColor[0], accentColor[1], accentColor[2]);
  doc.rect(14, y, 4, 12, 'F');
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(primaryColor[0], primaryColor[1], primaryColor[2]);
  doc.text('Key Accomplishments & Deliverables', 22, y + 9);

  y += 16;
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(51, 65, 85);

  const accomplishmentsText = report.accomplishments || 'No accomplishments detailed.';
  const splitAcc = doc.splitTextToSize(accomplishmentsText, 180);
  doc.text(splitAcc, 14, y);

  y += Math.max(splitAcc.length * 6, 12) + 12;

  // Section 2: Tomorrow's Plan / Goals
  if (report.tomorrowGoals) {
    doc.setFillColor(accentColor[0], accentColor[1], accentColor[2]);
    doc.rect(14, y, 4, 12, 'F');
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(primaryColor[0], primaryColor[1], primaryColor[2]);
    doc.text('Tomorrow\'s Planned Objectives', 22, y + 9);

    y += 16;
    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);

    const splitGoals = doc.splitTextToSize(report.tomorrowGoals, 180);
    doc.text(splitGoals, 14, y);

    y += Math.max(splitGoals.length * 6, 12) + 12;
  }

  // Section 3: Blockers
  if (report.blockers && report.blockers !== 'None') {
    doc.setFillColor(239, 68, 68); // Red
    doc.rect(14, y, 4, 12, 'F');
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(185, 28, 28);
    doc.text('Reported Blockers & Issues', 22, y + 9);

    y += 16;
    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);

    const splitBlockers = doc.splitTextToSize(report.blockers, 180);
    doc.text(splitBlockers, 14, y);

    y += Math.max(splitBlockers.length * 6, 12) + 12;
  }

  // Footer
  const pageHeight = doc.internal.pageSize.height;
  doc.setDrawColor(226, 232, 240);
  doc.line(14, pageHeight - 18, 196, pageHeight - 18);

  doc.setFontSize(8);
  doc.setTextColor(grayColor[0], grayColor[1], grayColor[2]);
  doc.text(`Synced to Google Drive Project Hub • Report ID: ${report.id || 'N/A'}`, 14, pageHeight - 10);
  doc.text(`Document Timestamp: ${new Date().toLocaleDateString()}`, 140, pageHeight - 10);

  return doc.output('blob');
}
