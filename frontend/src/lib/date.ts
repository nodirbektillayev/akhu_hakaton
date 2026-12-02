const MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"];

/**
 * "2-dekabr, 2026". Built by hand because Intl's "uz-UZ" month names differ between
 * browsers (some print "2026 M12 2").
 */
export function formatUzDate(iso: string | number | Date, withYear = true): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const base = `${d.getDate()}-${MONTHS[d.getMonth()]}`;
  return withYear ? `${base}, ${d.getFullYear()}` : base;
}
