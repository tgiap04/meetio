/**
 * PII redaction demo (report §3.5.1): sample transcript lines with FAKE personal data, run through the same
 * redactor GeminiClient uses before every Gemini call. Prints what Gemini would receive and checks that no
 * original value is left in it, that the same number maps to the same placeholder, and that restoring the
 * model's reply gives the original text back. No network, no Gemini.
 *
 *   node --import tsx scripts/demo-pii-redaction.ts [result.json]
 */
import { createPiiRedactor } from '../src/ai/pii/pii-redactor.js';
import { detectPii } from '../src/ai/pii/pii-detectors.js';
import { writeResult } from './benchmark-support.js';

const SAMPLES = [
  { text: 'Chị Lan gửi hồ sơ qua lan.nguyen@acme.vn, cần gấp thì gọi 0912 345 678.', secrets: ['lan.nguyen@acme.vn', '0912 345 678'] },
  { text: 'Anh Minh nhắc lại số của chị Lan là +84 912 345 678 và CCCD 001203004567.', secrets: ['+84 912 345 678', '001203004567'] },
  { text: 'Thanh toán bằng thẻ 4111 1111 1111 1111, số tài khoản của tôi là 19034567890123.', secrets: ['4111 1111 1111 1111', '19034567890123'] },
  { text: 'Số đọc thành chữ: không chín một hai ba bốn năm sáu bảy tám.', secrets: ['không chín một hai ba bốn năm sáu bảy tám'] },
  { text: 'Doanh thu quý ba đạt 84.900.000.000 đồng, họp lại lúc 14:30 ngày 25/11/2026.', secrets: [] },
];

const redactor = createPiiRedactor('demo-only-secret');
/** Anything still shaped like contact data after redaction: an e-mail, or 9+ digits even with separators. */
const RESIDUE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}|(?:\d[ .-]?){9,}/g;
const OWNER = 'demo-user';
const rows = SAMPLES.map(({ text, secrets }) => {
  const { text: sent, mapping } = redactor.redact(text, OWNER);
  // What a model reply quoting every placeholder would look like, restored for the user.
  const restored = redactor.restore(sent, mapping);
  return {
    original: text,
    sentToGemini: sent,
    kinds: detectPii(text).map((s) => s.kind),
    // The listed values verbatim, plus any contact-shaped residue (not checked on the line meant to stay as is).
    leaked: [...secrets.filter((s) => sent.includes(s)), ...(secrets.length ? (sent.match(RESIDUE) ?? []) : [])],
    restoredMatches: restored === text,
  };
});
const phoneTokens = new Set(rows.slice(0, 2).flatMap((r) => r.sentToGemini.match(/\[PHONE_[0-9A-F]{8}\]/g) ?? []));
writeResult(process.argv[2], {
  rows,
  piiFound: rows.reduce((n, r) => n + r.kinds.length, 0),
  piiLeaked: rows.reduce((n, r) => n + r.leaked.length, 0),
  falsePositivesOnPlainLine: rows[4].kinds.length,
  allRestored: rows.every((r) => r.restoredMatches),
  samePhoneSamePlaceholder: phoneTokens.size === 1,
  otherUserGetsOtherPlaceholder: redactor.redact('0912345678', 'another-user').text !== redactor.redact('0912345678', OWNER).text,
});
