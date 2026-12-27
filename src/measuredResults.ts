// "targeting 3,700 escalations" is a goal, so its numbers are not a result.
const GOAL_CLAUSE =
  /\b(?:(?:targeting|aiming\s+for)\s+(?:an?\s+|about\s+|over\s+|up\s+to\s+)?[~$€£]?\d|(?:aiming|projected|expected|estimated)\s+to\b)(?:(?!,\s|;).)*/gi;
const PRODUCT_BEFORE = /\s[A-Z][\w+#.]*\s(?:\d[\d.]*\s(?:to|and|or)\s)?$/;
const YEAR_BEFORE =
  /(?:\b(?:in|since|until|during|from|by|early|mid|late|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)|\b(?:19|20)\d{2}\s?(?:to|and|[–-]))\s?$/i;
const YEAR = /^(?:19|20)\d{2}$/;
const RESULT_UNIT = /^\s?(?:%|percent\b|x\b|ms\b)|^[kmb]\b/i;
const PREFIX = /(?:[~≈<>]\s?)?(?:[$€£]\s?)?$/;
const SUFFIX =
  /^(?:\s?(?:%|percent\b|x\b|ms\b)|[kmb]\b)?\+?(?:\s(?:million|billion)\b)?(?:\s(?:second|minute|hour|day|week|month|year)s?\b)?/i;

type MeasuredNumber = {
  start: number;
  end: number;
  /** Worth emphasizing: a rate, money, or a large count, not "3 teams". */
  key: boolean;
};

export type HighlightPart = { text: string; bold: boolean };

function findMeasuredNumbers(bullet: string): MeasuredNumber[] {
  // Blanks of the same length keep every position valid in the original text.
  const text = bullet.replace(GOAL_CLAUSE, (goal) => " ".repeat(goal.length));
  const found: MeasuredNumber[] = [];
  for (const match of text.matchAll(/\d+(?:[.,]\d+)*/g)) {
    const number = match[0];
    const before = text.slice(0, match.index);
    const rest = text.slice(match.index + number.length);
    const range = /^\s?[–-]\s?\d+(?:[.,]\d+)*/.exec(rest)?.[0] ?? "";
    const after = rest.slice(range.length);
    const isMoney = /[$€£]\s?$/.test(before);
    const isPercent = /^\s?(?:%|percent\b)/.test(after);
    if (!isMoney) {
      // Part of a name or fraction: S3, v1.0, HTTP/2, GPT-4, 24/7.
      if (/(?:[\w./]|[A-Za-z]-)$/.test(before) || /^\/\d/.test(after)) continue;
      // Dynamics 365, Java 17+, Java 8 to 17.
      if (!isPercent && PRODUCT_BEFORE.test(before)) continue;
      if (!isPercent && YEAR.test(number) && YEAR_BEFORE.test(before)) continue;
    }
    const isCount =
      number.includes(",") ||
      /^\s?(?:\+|x\b|[kmb]\b|ms\b)/i.test(after) ||
      /^(?:\s+|-)[A-Za-z]/.test(after) ||
      /\b(?:team|group|pod|staff)\s+of\s+$/i.test(before);
    if (!isMoney && !isPercent && !isCount) continue;

    const value = Number(number.replace(/,/g, ""));
    found.push({
      start: match.index - (PREFIX.exec(before)?.[0].length ?? 0),
      end:
        match.index +
        number.length +
        range.length +
        (SUFFIX.exec(after)?.[0].length ?? 0),
      key:
        isMoney ||
        RESULT_UNIT.test(after) ||
        (value >= 10 && after.startsWith("+")) ||
        (value >= 100 && !YEAR.test(number)),
    });
  }
  return found;
}

/** Whether a highlight states a goal without a measured result. */
export function statesOnlyGoal(bullet: string): boolean {
  return bullet.search(GOAL_CLAUSE) >= 0 && !hasMeasuredResult(bullet);
}

/** Whether a highlight states a measured result or scale, rather than only a goal. */
export function hasMeasuredResult(bullet: string): boolean {
  const withoutGoals = bullet.replace(GOAL_CLAUSE, " ");
  return (
    /\b(?:doubl|tripl|quadrupl|halv)(?:ed|ing)\b/i.test(withoutGoals) ||
    findMeasuredNumbers(bullet).length > 0
  );
}

/**
 * Splits a highlight so its strongest results can be drawn in bold. The parts
 * always join back into the exact original text, so exported text is the same
 * with or without the emphasis.
 */
export function splitKeyResults(bullet: string): HighlightPart[] {
  const spans: MeasuredNumber[] = [];
  for (const number of findMeasuredNumbers(bullet)) {
    const previous = spans[spans.length - 1];
    // "25% to 91%" is one result.
    if (
      previous &&
      (number.start <= previous.end ||
        bullet.slice(previous.end, number.start) === " to ")
    ) {
      previous.end = Math.max(previous.end, number.end);
      previous.key ||= number.key;
    } else {
      spans.push({ ...number });
    }
  }
  const parts: HighlightPart[] = [];
  let position = 0;
  for (const { start, end, key } of spans) {
    if (!key) continue;
    if (start > position)
      parts.push({ text: bullet.slice(position, start), bold: false });
    parts.push({ text: bullet.slice(start, end), bold: true });
    position = end;
  }
  if (position < bullet.length || !parts.length)
    parts.push({ text: bullet.slice(position), bold: false });
  return parts;
}
