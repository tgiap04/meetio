/**
 * Speech recognition often writes a dictated number as words — "không chín một hai…" — which no digit
 * pattern sees. This finds runs of digit words (Vietnamese or English, digits mixed in) long enough to
 * be an ID or a phone number, and returns their digits with the exact span of the original words, so
 * the words themselves can be replaced.
 */
const DIGIT_WORDS: Record<string, string> = {
  không: '0', khong: '0', zero: '0', oh: '0',
  một: '1', mot: '1', mốt: '1', one: '1',
  hai: '2', two: '2',
  ba: '3', three: '3',
  bốn: '4', bon: '4', tư: '4', four: '4',
  năm: '5', nam: '5', lăm: '5', five: '5',
  sáu: '6', sau: '6', six: '6',
  bảy: '7', bay: '7', bẩy: '7', seven: '7',
  tám: '8', tam: '8', eight: '8',
  chín: '9', chin: '9', nine: '9',
};

/** Fewer digits than this is a date, an amount, a time — not something to hide. */
const MIN_DIGITS = 9;
const WORD = /[\p{L}\p{N}]+/gu;
/** What may sit between two digit words of one number — never a line break (a restored value must stay on one line). */
const JOINER = /^[ ,.-]*$/;

export interface SpokenDigitRun {
  start: number;
  end: number;
  digits: string;
}

function digitsOfToken(token: string): string | null {
  if (/^\d+$/.test(token)) return token;
  return DIGIT_WORDS[token.toLowerCase()] ?? null;
}

export function findSpokenDigitRuns(text: string): SpokenDigitRun[] {
  const runs: SpokenDigitRun[] = [];
  let current: SpokenDigitRun | null = null;
  let words = 0;
  const close = () => {
    // A run made only of written digits is the digit patterns' business.
    if (current && current.digits.length >= MIN_DIGITS && words > 0) runs.push(current);
    current = null;
    words = 0;
  };
  for (const m of text.matchAll(WORD)) {
    const digits = digitsOfToken(m[0]);
    const end = m.index + m[0].length;
    if (digits === null) {
      close();
      continue;
    }
    if (current && JOINER.test(text.slice(current.end, m.index))) {
      current.end = end;
      current.digits += digits;
    } else {
      close();
      current = { start: m.index, end, digits };
    }
    if (!/^\d+$/.test(m[0])) words += 1;
  }
  close();
  return runs;
}
