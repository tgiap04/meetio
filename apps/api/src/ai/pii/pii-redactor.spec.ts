import { createPiiRedactor } from './pii-redactor.js';

const redactor = createPiiRedactor('test-secret');
const TEXT = 'Liên hệ chị Lan 0912 345 678 hoặc lan@acme.vn; anh Minh +84 912 345 678.';

describe('PiiRedactor', () => {
  it('replaces each piece of personal data with a placeholder and keeps everything else byte for byte', () => {
    const { text } = redactor.redact(TEXT, 'owner-1');
    expect(text).toMatch(/^Liên hệ chị Lan \[PHONE_[0-9A-F]{8}\] hoặc \[EMAIL_[0-9A-F]{8}\]; anh Minh \[PHONE_[0-9A-F]{8}\]\.$/);
    expect(text).not.toMatch(/0912|345|lan@acme/);
  });

  it('the same number written two ways is the same placeholder (the model can tell it is one person)', () => {
    const { text } = redactor.redact(TEXT, 'owner-1');
    const phones = text.match(/\[PHONE_[0-9A-F]{8}\]/g)!;
    expect(phones[0]).toBe(phones[1]);
  });

  it('placeholders are stable across calls for one owner — a search for the number matches the chunk that holds it', () => {
    const chunk = redactor.redact('Số của Lan là 0912345678', 'owner-1').text;
    const query = redactor.redact('ai có số 0912 345 678', 'owner-1').text;
    expect(query.match(/\[PHONE_\w+\]/)![0]).toBe(chunk.match(/\[PHONE_\w+\]/)![0]);
  });

  it('different owners get different placeholders for the same value (no linking across accounts)', () => {
    const a = redactor.redact('0912345678', 'owner-1').text;
    const b = redactor.redact('0912345678', 'owner-2').text;
    expect(a).not.toBe(b);
  });

  it('a different secret gives different placeholders (they cannot be precomputed without it)', () => {
    expect(createPiiRedactor('other').redact('0912345678', 'owner-1').text).not.toBe(redactor.redact('0912345678', 'owner-1').text);
  });

  it('restore puts the original back where the model kept a placeholder, as the user wrote it', () => {
    const { text, mapping } = redactor.redact(TEXT, 'owner-1');
    const phone = text.match(/\[PHONE_\w+\]/)![0];
    expect(redactor.restore(`Gọi ${phone} trước thứ Sáu.`, mapping)).toBe('Gọi 0912 345 678 trước thứ Sáu.');
    expect(redactor.restore(text, mapping)).toBe(TEXT.replace('+84 912 345 678', '0912 345 678'));
  });

  it('restore tolerates the model changing the placeholder to lower case', () => {
    const { text, mapping } = redactor.redact('mail lan@acme.vn', 'owner-1');
    expect(redactor.restore(text.toLowerCase(), mapping)).toBe('mail lan@acme.vn');
  });

  it('a placeholder the model made up (not in this call) is left as it is', () => {
    const { mapping } = redactor.redact('0912345678', 'owner-1');
    expect(redactor.restore('[PHONE_DEADBEEF]', mapping)).toBe('[PHONE_DEADBEEF]');
  });

  it('text without personal data passes through unchanged with an empty mapping', () => {
    const plain = 'Chốt ngân sách 250 triệu — họp lại 14:30.';
    expect(redactor.redact(plain, 'owner-1')).toEqual({ text: plain, mapping: new Map() });
  });

  it('refuses an empty secret', () => {
    expect(() => createPiiRedactor('')).toThrow();
  });
});
