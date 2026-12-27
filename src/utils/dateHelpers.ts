/**
 * Returns a YYYY-MM-DD date string in Africa/Cairo timezone.
 */
export function getCairoDateString(date: Date = new Date()): string {
  return date.toLocaleString('sv', { timeZone: 'Africa/Cairo' }).split(' ')[0];
}
