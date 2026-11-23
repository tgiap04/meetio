import type { PiiMapping, PiiRedactor } from './pii-redactor.js';

/** The start of a placeholder cut off at the end of the text so far: `[`, `[PHO`, `[PHONE_3F2`, `[PHONE_3F2A9C1D`… */
const PARTIAL_PLACEHOLDER = /\[(?:[A-Z]{1,7}(?:_[0-9A-F]{0,8})?)?$/i;

/**
 * Restores the placeholders in a text that is still arriving. Complete placeholders get their value
 * back; one cut off at the end is held back until its next characters arrive, so the reader never
 * sees `[PHO` flash on screen. Each call's result extends the previous one.
 */
export function restoreStreaming(redactor: PiiRedactor, textSoFar: string, mapping: PiiMapping): string {
  return redactor.restore(textSoFar, mapping).replace(PARTIAL_PLACEHOLDER, '');
}
