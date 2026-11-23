import { createPiiRedactor } from './pii-redactor.js';
import { restoreStreaming } from './pii-stream-restore.js';

const redactor = createPiiRedactor('s');

describe('restoreStreaming', () => {
  it('every prefix of a streamed text restores to a prefix of the next one — no placeholder piece ever shows', () => {
    const { text, mapping } = redactor.redact('Gọi 0912 345 678 hoặc lan@acme.vn ngay.', 'u');
    let previous = '';
    for (let i = 0; i <= text.length; i++) {
      const now = restoreStreaming(redactor, text.slice(0, i), mapping);
      expect(now.startsWith(previous)).toBe(true);
      expect(now).not.toMatch(/\[(PHONE|EMAIL)/);
      previous = now;
    }
    expect(previous).toBe('Gọi 0912 345 678 hoặc lan@acme.vn ngay.');
  });
});
