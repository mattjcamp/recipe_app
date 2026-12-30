// Finds cooking times ("20 minutes", "1 to 1 1/2 hours", "half an hour") in a
// recipe's instructions so they can be turned into timers.

export type TimeMatch = {
  start: number;
  end: number;
  seconds: number;
};

const FRACTIONS: Record<string, number> = {
  "½": 1 / 2,
  "¼": 1 / 4,
  "¾": 3 / 4,
  "⅓": 1 / 3,
  "⅔": 2 / 3,
};

const ONES = [
  "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
  "seventeen", "eighteen", "nineteen",
];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

const DASH = "[-\\u2010-\\u2015]";
const GLYPH = "[½¼¾⅓⅔]";
// Longest forms first: "1 1/2" must not stop at "1".
const NUM = [
  `\\d+(?:\\s+and\\s+|\\s+|${DASH})\\d/\\d+`,
  `\\d/\\d+`,
  `\\d+\\s*${GLYPH}`,
  GLYPH,
  `\\d+\\s+and\\s+a\\s+half`,
  `\\d+(?:\\.\\d+)?`,
  `\\b(?:${TENS.join("|")})(?:[\\s-](?:${ONES.slice(0, 9).join("|")}))?\\b`,
  `\\b(?:${[...ONES].reverse().join("|")})\\b`,
].join("|");

const HOUR = "(?:hours?|hrs?|h)(?![a-z])";
const MIN = "(?:minutes?|mins?)\\b";
const SEC = "(?:seconds?|secs?)\\b";
const GAP = `(?:\\s*${DASH}\\s*|\\s*)(?:(?:more|additional)\\s+)?`;
const JOIN = "(?:\\s*,\\s*|\\s+and\\s+|\\s*)";
const HALF = "(\\s+and\\s+a\\s+half)?";

const TIME = new RegExp(
  [
      // half an hour, half a minute, half hour
      `\\bhalf\\s+(?:an?\\s+)?(?<halfUnit>hour|minute)\\b`,
      // an hour, another hour, an additional minute ("a second" is usually
      // an ordinal, so seconds always need a number)
      `\\b(?:an?|another)\\s+(?:additional\\s+)?(?<oneUnit>hour|minute)\\b${HALF.replace("(", "(?<oneHalf>")}`,
      // 1 hour 30 minutes, 1 minute, 30 seconds
      `(?<bigNum>${NUM})${GAP}(?<bigUnit>${HOUR}|${MIN})${JOIN}(?<smallNum>\\d+)${GAP}(?<smallUnit>${MIN}|${SEC}|m\\b)`,
      // 20 minutes, 5 to 6 minutes, between 5 and 10 minutes, 2 hours and a half
      `(?:\\bbetween\\s+(?<betweenLow>${NUM})\\s+and\\s+(?:${NUM})|(?<low>${NUM})(?:(?:\\s*${DASH}\\s*|\\s+(?:to|or)\\s+)(?:${NUM}))?)${GAP}(?<unit>${HOUR}|${MIN}|${SEC})${HALF.replace("(", "(?<unitHalf>")}`,
  ].join("|"),
  "gi",
);

function toNumber(raw: string): number {
  const s = raw.trim().toLowerCase();
  if (/\s+and\s+a\s+half$/.test(s)) return parseFloat(s) + 0.5;
  const mixed = /^(?:(\d+)\D+)?(\d)\/(\d+)$/.exec(s);
  if (mixed) return Number(mixed[1] ?? 0) + Number(mixed[2]) / Number(mixed[3]);
  const glyph = FRACTIONS[s.slice(-1)];
  if (glyph) return (parseInt(s, 10) || 0) + glyph;
  if (/^\d/.test(s)) return parseFloat(s);
  const [first, second] = s.split(/[\s-]/);
  const tens = TENS.indexOf(first);
  const ones = ONES.indexOf(tens >= 0 ? (second ?? "") : first) + 1;
  return (tens >= 0 ? (tens + 2) * 10 : 0) + ones;
}

function unitSeconds(unit: string): number {
  const u = unit.toLowerCase();
  return u.startsWith("h") ? 3600 : u.startsWith("m") ? 60 : 1;
}

// Longer than this isn't something to stand by a timer for.
const MAX_SECONDS = 24 * 3600;

// Every time in the text, in order. For a range ("5 to 6 minutes") the timer
// is the lower end: that's when to start checking, and it's easy to add more.
export function findTimes(text: string): TimeMatch[] {
  const found: TimeMatch[] = [];
  for (const m of text.matchAll(TIME)) {
    // Started partway through a longer number (no lookbehind in the pattern:
    // older iPhones can't parse one).
    if (/[\d./]/.test(text.charAt(m.index - 1))) continue;
    const g = m.groups!;
    let seconds: number;
    if (g.halfUnit) seconds = unitSeconds(g.halfUnit) / 2;
    else if (g.oneUnit) seconds = unitSeconds(g.oneUnit) * (g.oneHalf ? 1.5 : 1);
    else if (g.bigNum)
      seconds =
        toNumber(g.bigNum) * unitSeconds(g.bigUnit) +
        Number(g.smallNum) * unitSeconds(g.smallUnit);
    else
      seconds =
        (toNumber(g.betweenLow ?? g.low) + (g.unitHalf ? 0.5 : 0)) *
        unitSeconds(g.unit);
    seconds = Math.round(seconds);
    if (!(seconds > 0) || seconds > MAX_SECONDS) continue;
    found.push({ start: m.index, end: m.index + m[0].length, seconds });
  }
  return found;
}
