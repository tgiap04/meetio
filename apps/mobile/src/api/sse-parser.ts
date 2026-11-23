export interface SseMessage {
  event: string;
  data: string;
}

/**
 * Server-Sent Events from text chunks cut anywhere (a network read may end mid-line). Handles what the
 * Meetio API sends — `event:` and `data:` lines, blank-line terminated, LF or CRLF — plus comments and
 * multi-line data from the spec. `id:` and `retry:` are not used and are ignored.
 */
export function createSseParser(onMessage: (message: SseMessage) => void): { feed(chunk: string): void } {
  let buffer = '';
  let event = '';
  let data: string[] = [];

  function line(raw: string) {
    if (raw === '') {
      if (data.length > 0) onMessage({ event: event || 'message', data: data.join('\n') });
      event = '';
      data = [];
      return;
    }
    if (raw.startsWith(':')) return;
    const colon = raw.indexOf(':');
    const field = colon < 0 ? raw : raw.slice(0, colon);
    const value = colon < 0 ? '' : raw.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
  }

  return {
    feed(chunk) {
      buffer += chunk;
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        line(buffer.slice(0, newline).replace(/\r$/, ''));
        buffer = buffer.slice(newline + 1);
      }
    },
  };
}
