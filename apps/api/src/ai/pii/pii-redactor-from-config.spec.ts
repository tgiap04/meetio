import { piiRedactorFromConfig } from './pii-redactor-from-config.js';

const env = (vars: Record<string, string>) => (name: string) => vars[name];
const PHONE = '0912345678';

describe('piiRedactorFromConfig', () => {
  it('redacts by default, keyed by PII_TOKEN_SECRET when set', () => {
    const a = piiRedactorFromConfig(env({ PII_TOKEN_SECRET: 's1', JWT_ACCESS_SECRET: 'j' }))!;
    const b = piiRedactorFromConfig(env({ PII_TOKEN_SECRET: 's2', JWT_ACCESS_SECRET: 'j' }))!;
    expect(a.redact(PHONE, 'u').text).toMatch(/^\[PHONE_/);
    expect(a.redact(PHONE, 'u').text).not.toBe(b.redact(PHONE, 'u').text);
  });

  it('without PII_TOKEN_SECRET derives a key from JWT_ACCESS_SECRET — stable, and not the JWT secret itself', () => {
    const derived = piiRedactorFromConfig(env({ JWT_ACCESS_SECRET: 'jwt' }))!;
    const again = piiRedactorFromConfig(env({ JWT_ACCESS_SECRET: 'jwt' }))!;
    const rawJwt = piiRedactorFromConfig(env({ PII_TOKEN_SECRET: 'jwt' }))!;
    expect(derived.redact(PHONE, 'u').text).toBe(again.redact(PHONE, 'u').text);
    expect(derived.redact(PHONE, 'u').text).not.toBe(rawJwt.redact(PHONE, 'u').text);
  });

  it('PII_REDACTION_ENABLED=false turns it off', () => {
    expect(piiRedactorFromConfig(env({ PII_REDACTION_ENABLED: 'false', JWT_ACCESS_SECRET: 'j' }))).toBeNull();
  });

  it('refuses to start without any secret rather than send data unredacted', () => {
    expect(() => piiRedactorFromConfig(env({}))).toThrow(/required/);
  });
});
