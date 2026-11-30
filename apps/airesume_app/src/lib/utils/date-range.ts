/**
 * Format an entry's date range without leaving a separator behind.
 *
 * Missing values are common in imported and partially-filled CVs. Joining two
 * fields with a literal " - " produced a bare dash (or " - Present") for those
 * entries. Rules:
 *   both  -> "start - end"
 *   start -> "start - Present"
 *   end   -> "end"
 *   none  -> ""
 */
export function formatDateRange(
  start?: string | null,
  end?: string | null,
  presentLabel = 'Present'
): string {
  const from = String(start ?? '').trim();
  const to = String(end ?? '').trim();

  if (!from && !to) return '';
  if (from && !to) return `${from} - ${presentLabel}`;
  if (!from) return to;
  return `${from} - ${to}`;
}
