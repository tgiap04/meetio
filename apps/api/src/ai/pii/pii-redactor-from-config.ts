import { createHmac } from 'node:crypto';
import { createPiiRedactor, type PiiRedactor } from './pii-redactor.js';

/**
 * The redactor the app runs with, from configuration:
 * - `PII_REDACTION_ENABLED=false` turns redaction off (A/B quality measurements only);
 * - `PII_TOKEN_SECRET` keys the placeholders; when unset it is derived from `JWT_ACCESS_SECRET` under
 *   its own label, so no extra secret is needed and the JWT secret itself is never used as-is.
 * Changing either secret changes every placeholder: stored vectors then need a reindex to match queries.
 */
export function piiRedactorFromConfig(get: (name: string) => string | undefined): PiiRedactor | null {
  if (get('PII_REDACTION_ENABLED') === 'false') return null;
  const explicit = get('PII_TOKEN_SECRET');
  if (explicit) return createPiiRedactor(explicit);
  const jwt = get('JWT_ACCESS_SECRET');
  if (!jwt) throw new Error('PII_TOKEN_SECRET or JWT_ACCESS_SECRET is required for PII redaction');
  return createPiiRedactor(createHmac('sha256', jwt).update('meetio-pii-placeholders').digest('hex'));
}
