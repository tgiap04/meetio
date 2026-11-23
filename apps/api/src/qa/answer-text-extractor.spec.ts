import { extractPartialAnswer } from './answer-text-extractor.js';

describe('extractPartialAnswer', () => {
  it('returns nothing until the "answer" string has started', () => {
    expect(extractPartialAnswer('')).toBe('');
    expect(extractPartialAnswer('{"not_found": false, "ans')).toBe('');
    expect(extractPartialAnswer('{"not_found":false,"answer"')).toBe('');
    expect(extractPartialAnswer('{"not_found":false,"answer": ')).toBe('');
  });

  it('returns the answer as far as it has arrived, then whole once closed', () => {
    expect(extractPartialAnswer('{"not_found":false,"answer":"Ngân sách quý')).toBe('Ngân sách quý');
    expect(extractPartialAnswer('{"not_found":false,"answer":"Ngân sách quý 3 tăng.","sources":["S1"')).toBe('Ngân sách quý 3 tăng.');
  });

  it('decodes JSON escapes, and holds back an escape cut in half', () => {
    expect(extractPartialAnswer('{"answer":"dòng 1\\ndòng \\"2\\" \\\\ \\u0110')).toBe('dòng 1\ndòng "2" \\ Đ');
    expect(extractPartialAnswer('{"answer":"a\\')).toBe('a');
    expect(extractPartialAnswer('{"answer":"a\\u01')).toBe('a');
  });

  it('is not fooled by "answer" appearing inside another value', () => {
    expect(extractPartialAnswer('{"sources":["the answer\\": x"],"answer":"thật')).toBe('thật');
  });

  it('every longer prefix of the stream gives an answer that extends the previous one', () => {
    const full = '{"not_found":false,"answer":"Chốt: \\"ra mắt\\" tháng 11.\\nAnh Bình gửi báo cáo.","sources":["S1"],"confidence":"high"}';
    let previous = '';
    for (let i = 0; i <= full.length; i++) {
      const now = extractPartialAnswer(full.slice(0, i));
      expect(now.startsWith(previous)).toBe(true);
      previous = now;
    }
    expect(previous).toBe(JSON.parse(full).answer);
  });
});
