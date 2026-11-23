import { createSseParser, type SseMessage } from './sse-parser';

function parse(chunks: string[]): SseMessage[] {
  const out: SseMessage[] = [];
  const parser = createSseParser((m) => out.push(m));
  chunks.forEach((c) => parser.feed(c));
  return out;
}

describe('createSseParser', () => {
  it('reads events and their data, one per blank-line-terminated block', () => {
    expect(parse(['event: delta\ndata: {"text":"a"}\n\nevent: done\ndata: {}\n\n'])).toEqual([
      { event: 'delta', data: '{"text":"a"}' },
      { event: 'done', data: '{}' },
    ]);
  });

  it('joins blocks cut anywhere across chunks, CRLF included', () => {
    const text = 'event: delta\r\ndata: {"text":"xin chào"}\r\n\r\nevent: done\ndata: {"ok":true}\n\n';
    for (let cut = 1; cut < text.length; cut++) {
      expect(parse([text.slice(0, cut), text.slice(cut)])).toEqual([
        { event: 'delta', data: '{"text":"xin chào"}' },
        { event: 'done', data: '{"ok":true}' },
      ]);
    }
  });

  it('defaults the event name to "message", joins multi-line data, and ignores comments', () => {
    expect(parse([': keep-alive\n\ndata: line 1\ndata: line 2\n\n'])).toEqual([{ event: 'message', data: 'line 1\nline 2' }]);
  });

  it('emits nothing for a block that has not ended yet', () => {
    expect(parse(['event: delta\ndata: {"text":"a"}\n'])).toEqual([]);
  });
});
