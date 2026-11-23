import { detectPii, type PiiSpan } from './pii-detectors.js';

const found = (text: string) => detectPii(text).map((s: PiiSpan) => ({ kind: s.kind, text: text.slice(s.start, s.end), normalized: s.normalized }));

describe('detectPii', () => {
  it('finds e-mail addresses, normalised to lower case', () => {
    expect(found('Gửi cho An.Nguyen+meetio@Example.com.vn nhé')).toEqual([{ kind: 'EMAIL', text: 'An.Nguyen+meetio@Example.com.vn', normalized: 'an.nguyen+meetio@example.com.vn' }]);
  });

  it.each([
    ['0912345678', '0912345678'],
    ['0912 345 678', '0912345678'],
    ['0912.345.678', '0912345678'],
    ['091-234-5678', '0912345678'],
    ['+84 912 345 678', '0912345678'],
    ['84912345678', '0912345678'],
  ])('finds the Vietnamese mobile number %s as one phone, whatever the separators', (raw, normalized) => {
    expect(found(`gọi ${raw} nhé`)).toEqual([{ kind: 'PHONE', text: raw, normalized }]);
  });

  it('does not take 9 or 11 digits starting with 0 for a mobile number', () => {
    expect(found('mã 091234567 và 09123456789').filter((s) => s.kind === 'PHONE')).toEqual([]);
  });

  it('finds a 12-digit citizen ID (province code first) but not a 12-digit timestamp', () => {
    expect(found('CCCD 001203004567 cấp năm 2021')).toEqual([{ kind: 'ID', text: '001203004567', normalized: '001203004567' }]);
    expect(found('bản ghi 202611231906')).toEqual([]);
  });

  it('finds a card number only when it passes the Luhn check', () => {
    expect(found('thẻ 4111 1111 1111 1111')).toEqual([{ kind: 'CARD', text: '4111 1111 1111 1111', normalized: '4111111111111111' }]);
    expect(found('thẻ 4111 1111 1111 1112')).toEqual([]);
  });

  it('finds a bank account number only when the words before it say it is one', () => {
    expect(found('số tài khoản: 19034567890123 Techcombank')).toEqual([{ kind: 'ACCOUNT', text: '19034567890123', normalized: '19034567890123' }]);
    expect(found('STK 123456789')).toEqual([{ kind: 'ACCOUNT', text: '123456789', normalized: '123456789' }]);
    expect(found('doanh thu 123456789 đồng')).toEqual([]);
  });

  it('finds a phone number read out as words — the recogniser often writes digits that way', () => {
    const text = 'số của tôi là không chín một hai ba bốn năm sáu bảy tám nhé';
    expect(found(text)).toEqual([{ kind: 'PHONE', text: 'không chín một hai ba bốn năm sáu bảy tám', normalized: '0912345678' }]);
  });

  it('leaves short spoken numbers alone (a date, an amount)', () => {
    expect(found('ngày hai mươi ba, năm hai không hai sáu')).toEqual([]);
  });

  it('finds several pieces in one text, in order, without overlaps', () => {
    const spans = found('Email a@b.vn, SĐT 0987654321, thẻ 4111111111111111.');
    expect(spans.map((s) => s.kind)).toEqual(['EMAIL', 'PHONE', 'CARD']);
  });

  it('does not take an amount written with dot groups (84.900.000.000) for a phone number', () => {
    expect(found('doanh thu 84.900.000.000 đồng')).toEqual([]);
  });

  it('finds a phone number written with the country code in brackets', () => {
    expect(found('gọi (+84) 912 345 678 nhé')).toEqual([{ kind: 'PHONE', text: '(+84) 912 345 678', normalized: '0912345678' }]);
  });

  it('finds an account number a few words after its cue, and one written in groups', () => {
    expect(found('số tài khoản của tôi là 19034567890123')).toEqual([{ kind: 'ACCOUNT', text: '19034567890123', normalized: '19034567890123' }]);
    expect(found('STK: 1903 4567 8901')).toEqual([{ kind: 'ACCOUNT', text: '1903 4567 8901', normalized: '190345678901' }]);
  });

  it('never stretches a spoken number across a line break (a restored value must not carry a raw newline)', () => {
    const spans = found('không chín một hai ba\nbốn năm sáu bảy tám');
    expect(spans.every((s) => !s.text.includes('\n'))).toBe(true);
  });

  it('an amount after the cue words is not an account number, nor are numbers that merely follow one', () => {
    expect(found('tài khoản của tôi có 15 000 000 đồng')).toEqual([]);
    expect(found('stk 12345678 9 giờ')).toEqual([{ kind: 'ACCOUNT', text: '12345678', normalized: '12345678' }]);
    expect(found('mã 0123456789 10 triệu').filter((s) => s.kind === 'ID')).toEqual([]);
  });

  it('an account number announced as such is found even when it looks like a citizen ID written in groups', () => {
    expect(found('STK 0123 4567 8901')).toEqual([{ kind: 'ACCOUNT', text: '0123 4567 8901', normalized: '012345678901' }]);
    expect(found('tài khoản số 19034567890123')).toEqual([{ kind: 'ACCOUNT', text: '19034567890123', normalized: '19034567890123' }]);
  });

  it('never joins spoken digits across a tab either', () => {
    expect(found('không chín một hai ba\tbốn năm sáu bảy tám').every((s) => !s.text.includes('\t'))).toBe(true);
  });

  it('finds nothing in ordinary meeting talk', () => {
    expect(found('Chốt ngân sách quý 3 là 250 triệu, họp lại lúc 14:30 ngày 25/11/2026.')).toEqual([]);
  });
});
