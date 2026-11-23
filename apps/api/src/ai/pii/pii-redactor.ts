import { createHmac } from 'node:crypto';
import { detectPii } from './pii-detectors.js';

/** Placeholder → the original text it replaced, for one call. Lives only as long as that call. */
export type PiiMapping = Map<string, string>;

export interface PiiRedactor {
  /** `text` with every piece of personal data replaced by a placeholder like `[PHONE_3F2A9C1D]`. */
  redact(text: string, ownerId: string): { text: string; mapping: PiiMapping };
  /** Puts back what a placeholder stood for; placeholders not in `mapping` (made up by the model) stay. */
  restore(text: string, mapping: PiiMapping): string;
}

const PLACEHOLDER = /\[(EMAIL|PHONE|ID|CARD|ACCOUNT)_([0-9A-F]{8})\]/gi;

/**
 * Reversible, deterministic tokenisation before text goes to Gemini. A placeholder is an HMAC of the
 * owner, the kind and the normalised value under a server secret, so:
 * - one value is one placeholder everywhere for that owner — the model still sees that two mentions
 *   are the same person, and a search query's vector matches the chunk holding the same number;
 * - another owner's placeholder for the same value differs, and none can be computed without the secret.
 * Meetio's own database keeps the original text; only Gemini sees placeholders.
 */
export function createPiiRedactor(secret: string): PiiRedactor {
  if (!secret) throw new Error('PII placeholder secret is required');
  const placeholder = (ownerId: string, kind: string, normalized: string) =>
    `[${kind}_${createHmac('sha256', secret).update(`${ownerId}\0${kind}\0${normalized}`).digest('hex').slice(0, 8).toUpperCase()}]`;

  return {
    redact(text, ownerId) {
      const mapping: PiiMapping = new Map();
      const spans = detectPii(text);
      if (spans.length === 0) return { text, mapping };
      let out = '';
      let at = 0;
      for (const span of spans) {
        const token = placeholder(ownerId, span.kind, span.normalized);
        // The first spelling met is what restore writes back (one value may be written several ways).
        if (!mapping.has(token)) mapping.set(token, text.slice(span.start, span.end));
        out += text.slice(at, span.start) + token;
        at = span.end;
      }
      return { text: out + text.slice(at), mapping };
    },

    restore(text, mapping) {
      if (mapping.size === 0) return text;
      return text.replace(PLACEHOLDER, (match, kind: string, hash: string) => mapping.get(`[${kind.toUpperCase()}_${hash.toUpperCase()}]`) ?? match);
    },
  };
}
