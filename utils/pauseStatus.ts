import { differenceInCalendarDays, isValid, parseISO } from 'date-fns';

/**
 * Parses common date formats returned from Google Sheets / Apps Script.
 */
function parsePauseRequestDate(dateStr: string): Date | null {
  const trimmed = dateStr.trim();
  if (!trimmed) return null;

  // parseISO safely handles both full ISO timestamps and YYYY-MM-DD in local time
  const isoDate = parseISO(trimmed);
  if (isValid(isoDate)) return isoDate;

  const fallbackDate = new Date(trimmed);
  return isValid(fallbackDate) ? fallbackDate : null;
}

/**
 * Auto-hides Approved and Denied pause statuses once 7 or more calendar days
 * have elapsed since the request date. Uses a forward past-date comparison so
 * future dates (e.g. an upcoming pause start date) are not hidden prematurely.
 */
export function resolveEffectivePauseStatus(
  status: string,
  dateStr?: string,
  hideAfterDays: number = 7
): string {
  const rawStatus = (status || 'None').trim();
  const normalized = rawStatus.toLowerCase();

  if ((normalized === 'approved' || normalized === 'denied') && dateStr) {
    try {
      const requestDate = parsePauseRequestDate(dateStr);
      if (requestDate) {
        const daysSinceRequest = differenceInCalendarDays(new Date(), requestDate);
        if (daysSinceRequest >= hideAfterDays) {
          return 'None';
        }
      }
    } catch (e) {
      console.error('Error parsing pause date for auto-hide logic:', e);
    }
  }

  return rawStatus;
}
