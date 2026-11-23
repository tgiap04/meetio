import { findSpokenDigitRuns } from './spoken-number-normalizer.js';

/**
 * Finds personal data in transcript text before it goes to Gemini. Deliberately narrow: only what a
 * pattern can tell with few false positives — e-mail, Vietnamese mobile numbers, 12-digit citizen IDs,
 * card numbers that pass Luhn, and account numbers announced as such. Names and addresses are out of
 * reach for patterns (and asking Gemini to find them would send them to Gemini).
 */
export type PiiKind = 'EMAIL' | 'PHONE' | 'ID' | 'CARD' | 'ACCOUNT';

export interface PiiSpan {
  start: number;
  end: number;
  kind: PiiKind;
  /** Canonical value (digits only, lower-case e-mail) — the same number written two ways is one value. */
  normalized: string;
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
/**
 * 0, +84 or (+84), a mobile prefix digit, eight more digits; single spaces, dots or dashes allowed between
 * digits. A bare 84 prefix only unseparated — "84.900.000.000" is an amount, not a phone number.
 */
const PHONE = /(?<![\d+])(?:(?:\(\+84\)[ .-]?|\+84[ .-]?|0)[35789](?:[ .-]?\d){8}|84[35789]\d{8})(?!\d)/g;
/** Citizen ID: 12 digits, the first three a province code (001–096), so it starts with 0. */
const ID = /(?<!\d)0\d{11}(?!\d)/g;
const CARD = /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g;
/**
 * 8–15 digits, contiguous or in groups of four ("1903 4567 8901") — groups of three are how amounts are
 * written ("15 000 000"), never an account.
 */
const ACCOUNT = /(?<!\d)(?:\d{8,15}|\d{4}(?: \d{4}){1,2}(?: \d{1,4})?)(?!\d)/g;
/** Words that announce an account number just before it, with at most a possessive / copula in between ("số tài khoản của tôi là …"). */
const ACCOUNT_CUE = /(?:số tài khoản|so tai khoan|tài khoản|tai khoan|stk|account(?: number| no\.?)?)(?:\s+(?:của|cua|tôi|toi|mình|minh|anh|chị|chi|em|công ty|là|la|số|so|is|my|no\.?))*\s*[:#-]?\s*$/i;

const digitsOf = (s: string) => s.replace(/\D/g, '');

export function passesLuhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

function phoneNormal(digits: string): string {
  return digits.startsWith('84') && digits.length === 11 ? `0${digits.slice(2)}` : digits;
}

/** What a run of digits is, judged on its digits and the text just before it; `null` when nothing. */
export function classifyDigits(digits: string, before: string, written = digits): { kind: PiiKind; normalized: string } | null {
  const phone = phoneNormal(digits);
  if (/^0[35789]\d{8}$/.test(phone)) return { kind: 'PHONE', normalized: phone };
  // A citizen ID is written as one block; "0123 4567 8901" after an account cue is an account number.
  if (/^0\d{11}$/.test(written)) return { kind: 'ID', normalized: digits };
  if (digits.length >= 13 && digits.length <= 19 && passesLuhn(digits)) return { kind: 'CARD', normalized: digits };
  if (digits.length >= 8 && digits.length <= 15 && ACCOUNT_CUE.test(before.slice(-60))) return { kind: 'ACCOUNT', normalized: digits };
  return null;
}

export function detectPii(text: string): PiiSpan[] {
  const spans: PiiSpan[] = [];
  for (const m of text.matchAll(EMAIL)) spans.push({ start: m.index, end: m.index + m[0].length, kind: 'EMAIL', normalized: m[0].toLowerCase() });
  for (const [pattern, kind] of [
    [PHONE, 'PHONE'],
    [ID, 'ID'],
    [CARD, 'CARD'],
    [ACCOUNT, 'ACCOUNT'],
  ] as const) {
    for (const m of text.matchAll(pattern)) {
      const found = classifyDigits(digitsOf(m[0]), text.slice(0, m.index), m[0]);
      if (found?.kind === kind) spans.push({ start: m.index, end: m.index + m[0].length, ...found });
    }
  }
  for (const run of findSpokenDigitRuns(text)) {
    const found = classifyDigits(run.digits, text.slice(0, run.start));
    if (found) spans.push({ start: run.start, end: run.end, ...found });
  }
  return withoutOverlaps(spans);
}

/** Earliest first; at the same start the longer one wins; anything overlapping a kept span is dropped. */
function withoutOverlaps(spans: PiiSpan[]): PiiSpan[] {
  const sorted = [...spans].sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: PiiSpan[] = [];
  for (const span of sorted) if (kept.length === 0 || span.start >= kept[kept.length - 1].end) kept.push(span);
  return kept;
}
