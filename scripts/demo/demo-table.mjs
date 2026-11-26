/** Terminal and Markdown rendering of the demo tables. Cells wrap at word boundaries to fit the column. */
const HEAD = ['Hạng mục', 'Trước', 'Sau', 'Đánh giá', 'Nguồn số liệu'];
const MAX = [34, 20, 26, 8, 28];
const COLORS = { TỐT: 32, ĐẠT: 32, NGANG: 33, KÉM: 31, LỖI: 31, 'BỎ QUA': 90 };
const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (text, code) => (tty && code ? `\x1b[${code}m${text}\x1b[0m` : text);

function wrap(text, width) {
  const lines = [];
  let line = '';
  for (const word of String(text).split(' ')) {
    if (line && (line + ' ' + word).length > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  lines.push(line);
  return lines.flatMap((l) => (l.length <= width ? [l] : l.match(new RegExp(`.{1,${width}}`, 'g'))));
}

export function renderTable(title, rows) {
  const widths = HEAD.map((h, c) => Math.min(MAX[c], Math.max(h.length, ...rows.map((r) => String(r[c]).length))));
  const rule = (l, m, r) => l + widths.map((w) => '─'.repeat(w + 2)).join(m) + r;
  const line = (cells, colorize) =>
    '│' + cells.map((cell, c) => ' ' + (colorize && c === 3 ? paint(cell.padEnd(widths[c]), COLORS[cell.trim()]) : cell.padEnd(widths[c])) + ' ').join('│') + '│';
  const out = [paint(`\n ${title}`, 1), rule('┌', '┬', '┐'), line(HEAD, false), rule('├', '┼', '┤')];
  rows.forEach((row, i) => {
    const wrapped = row.map((cell, c) => wrap(cell, widths[c]));
    const height = Math.max(...wrapped.map((w) => w.length));
    for (let k = 0; k < height; k++) out.push(line(wrapped.map((w) => w[k] ?? ''), k === 0));
    if (i < rows.length - 1) out.push(rule('├', '┼', '┤'));
  });
  out.push(rule('└', '┴', '┘'));
  return out.join('\n');
}

export function renderMarkdown(title, rows) {
  const esc = (s) => String(s).replace(/\|/g, '\\|');
  return [`## ${title}`, '', `| ${HEAD.join(' | ')} |`, `|${HEAD.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(esc).join(' | ')} |`), ''].join('\n');
}

export function tally(rows) {
  const count = (v) => rows.filter((r) => r[3] === v).length;
  return { tot: count('TỐT') + count('ĐẠT'), ngang: count('NGANG'), kem: count('KÉM'), loi: count('LỖI'), skip: count('BỎ QUA') };
}
