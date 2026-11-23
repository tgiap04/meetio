/**
 * The answer arrives as structured JSON (`{"not_found", "answer", "sources", "confidence"}`), streamed
 * a few characters at a time. To show the answer as it is written, this reads the value of the
 * top-level `"answer"` key out of an unfinished JSON text: as much of the string as has arrived,
 * escapes decoded, an escape cut in half held back. A longer prefix of the stream always yields a
 * longer (or equal) answer, so the caller can send just what was added.
 */
const ESCAPES: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

interface StringRead {
  value: string;
  /** Index just past the closing quote (or the end of the text when unclosed). */
  end: number;
  closed: boolean;
}

function readString(json: string, quoteAt: number): StringRead {
  let out = '';
  let i = quoteAt + 1;
  while (i < json.length) {
    const ch = json[i];
    if (ch === '"') return { value: out, end: i + 1, closed: true };
    if (ch !== '\\') {
      out += ch;
      i += 1;
      continue;
    }
    const esc = json[i + 1];
    if (esc === undefined) break; // cut right after the backslash
    if (esc === 'u') {
      const hex = json.slice(i + 2, i + 6);
      if (hex.length < 4) break; // cut inside \uXXXX
      out += String.fromCharCode(parseInt(hex, 16));
      i += 6;
    } else {
      out += ESCAPES[esc] ?? esc;
      i += 2;
    }
  }
  return { value: out, end: json.length, closed: false };
}

const skipSpace = (json: string, i: number) => {
  while (i < json.length && /\s/.test(json[i])) i++;
  return i;
};

export function extractPartialAnswer(json: string): string {
  let depth = 0;
  let i = 0;
  while (i < json.length) {
    const ch = json[i];
    if (ch === '"') {
      const str = readString(json, i);
      if (!str.closed) return '';
      i = skipSpace(json, str.end);
      // A string followed by ':' at the top level of the object is a key.
      if (depth === 1 && json[i] === ':' && str.value === 'answer') {
        const valueAt = skipSpace(json, i + 1);
        return json[valueAt] === '"' ? readString(json, valueAt).value : '';
      }
      continue;
    }
    if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') depth--;
    i++;
  }
  return '';
}
