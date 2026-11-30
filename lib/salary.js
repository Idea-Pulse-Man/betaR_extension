/**
 * betaR — the salary a job post or the job's page gives, for "What are your salary expectations?":
 * the middle of its range (the user's rule, 2026-11-30: the company's own figure first; none → the
 * Profile's desired salary, 150000 by default).
 *
 *   "$120,000 - $180,000", "$120K–$180K/yr", "USD 150,000 — 190,000", "150k-190k per year",
 *   "Compensation $200K – $300K", "$60 - $80 per hour" (an hourly range: × 2080 hours a year),
 *   "Salary: $150,000" (one figure)
 *
 * A classic script: content scripts read it as window.BetarSalary, the background imports it
 * (globalThis.BetarSalary), the unit tests load it.
 */
(function (root) {
  if (root.BetarSalary) return;

  const HOURS_A_YEAR = 2080;
  // "$", "USD", "US$" before; the number (1,234 / 1234.5 / 120k / 120K); "/yr", "per hour"… after.
  const CUR = String.raw`(?:US\$|\$|USD\s?)`;
  const NUM = String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s?([kK])?`;
  const PER = String.raw`(?:\s*(?:\/|per|an|a)\s*(hour|hr|h|year|yr|annum|annual|month|mo)\b)?`;
  const SEP = String.raw`\s*(?:-|–|—|to)\s*`;
  const RANGE = new RegExp(`${CUR}\\s?${NUM}${PER}(?:\\s?USD)?${SEP}${CUR}?\\s?${NUM}${PER}`, 'gi');
  const BARE_RANGE = new RegExp(`\\b(\\d{2,3})\\s?([kK])${SEP}(\\d{2,3})\\s?([kK])\\b${PER}`, 'gi');
  const ONE = new RegExp(`(?:salary|compensation|pay|base)[^.\\n$]{0,40}?${CUR}\\s?${NUM}${PER}`, 'gi');

  const amount = (digits, k) => {
    const n = Number(String(digits).replace(/,/g, ''));
    return k ? n * 1000 : n;
  };
  const isHourly = (per, around) => /^(hour|hr|h)$/i.test(per || '') || /per hour|an hour|hourly|\/\s?hr\b/i.test(around || '');
  const isMonthly = (per) => /^(month|mo)$/i.test(per || '');

  /** A yearly figure from one amount and its period; null when it is not a plausible salary. */
  function yearly(n, hourly, monthly) {
    if (!Number.isFinite(n) || n <= 0) return null;
    const year = hourly ? n * HOURS_A_YEAR : monthly ? n * 12 : n;
    return year >= 20_000 && year <= 2_000_000 ? year : null;
  }

  /** The middle of the first salary range in the text (yearly, rounded to $1,000); else one stated salary; else null. */
  function salaryMidpoint(textIn) {
    const text = String(textIn || '');
    for (const re of [RANGE, BARE_RANGE]) {
      re.lastIndex = 0;
      for (const m of text.matchAll(re)) {
        const around = text.slice(m.index, m.index + m[0].length + 25);
        let low;
        let high;
        let perLow;
        let perHigh;
        if (re === RANGE) {
          low = amount(m[1], m[2]);
          perLow = m[3];
          high = amount(m[4], m[5]);
          perHigh = m[6];
        } else {
          low = amount(m[1], m[2]);
          high = amount(m[3], m[4]);
          perHigh = m[5];
        }
        const per = perHigh || perLow || '';
        const hourly = isHourly(per, around);
        const monthly = isMonthly(per);
        const a = yearly(low, hourly, monthly);
        const b = yearly(high, hourly, monthly);
        if (a && b && b >= a) return Math.round((a + b) / 2 / 1000) * 1000;
      }
    }
    ONE.lastIndex = 0;
    for (const m of text.matchAll(ONE)) {
      const around = text.slice(m.index, m.index + m[0].length + 25);
      const one = yearly(amount(m[1], m[2]), isHourly(m[3], around), isMonthly(m[3]));
      if (one) return Math.round(one / 1000) * 1000;
    }
    return null;
  }

  root.BetarSalary = { salaryMidpoint, HOURS_A_YEAR };
})(typeof window !== 'undefined' ? window : globalThis);
