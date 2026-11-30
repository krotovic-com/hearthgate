// A small Markdown parser for the Ask AI chat. It turns text into a tree
// that Markdown.svelte renders with ordinary elements, so nothing is ever
// inserted as HTML: tags in the text show as text, and only http(s),
// mailto and same-site links become links.
//
// It covers what chat replies use: paragraphs (single newlines are kept as
// line breaks), headings, bullet and numbered lists (nested by indent),
// quotes, fenced and indented code, tables, rules, and inline code, bold,
// italic, strikethrough, links and bare URLs.

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'strong' | 'em' | 'del'; children: Inline[] }
  | { type: 'link'; href: string; external: boolean; children: Inline[] }
  | { type: 'br' };

export type Align = 'left' | 'center' | 'right' | null;

export type Block =
  | { type: 'paragraph'; children: Inline[] }
  | { type: 'heading'; level: number; children: Inline[] }
  | { type: 'code'; lang: string; text: string }
  | { type: 'quote'; children: Block[] }
  | { type: 'list'; ordered: boolean; start: number; items: Block[][] }
  | { type: 'table'; align: Align[]; head: Inline[][]; rows: Inline[][][] }
  | { type: 'rule' };

/** Text longer than this is cut before parsing, to keep it cheap. */
const MAX_CHARS = 50_000;

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)/;
const HEADING = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*#*\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^( *)([-*+]|\d{1,9}[.)])(?: +|$)/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

const indentOf = (line: string) => line.length - line.trimStart().length;
const blank = (line: string) => line.trim() === '';

/** Whether a line starts a block other than a paragraph, so it ends one. */
function interrupts(line: string): boolean {
  return FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || ITEM.test(line);
}

function cells(row: string): string[] {
  let r = row.trim();
  if (r.startsWith('|')) r = r.slice(1);
  if (r.endsWith('|') && !r.endsWith('\\|')) r = r.slice(0, -1);
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < r.length; i++) {
    if (r[i] === '\\' && r[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (r[i] === '|') {
      out.push(cur.trim());
      cur = '';
    } else cur += r[i];
  }
  out.push(cur.trim());
  return out;
}

function parseBlocks(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (blank(line)) {
      i++;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1]!;
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trimStart().startsWith(marker)) body.push(lines[i++]!);
      i++; // the closing fence, if there is one
      blocks.push({ type: 'code', lang: fence[2] ?? '', text: body.join('\n') });
      continue;
    }

    if (indentOf(line) >= 4) {
      const body: string[] = [];
      while (i < lines.length && (indentOf(lines[i]!) >= 4 || blank(lines[i]!))) body.push(lines[i++]!.slice(4));
      while (body.length && blank(body[body.length - 1]!)) body.pop();
      blocks.push({ type: 'code', lang: '', text: body.join('\n') });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1]!.length, children: parseInline(heading[2] ?? '') });
      i++;
      continue;
    }

    if (RULE.test(line)) {
      blocks.push({ type: 'rule' });
      i++;
      continue;
    }

    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && !blank(lines[i]!)) {
        const l = lines[i]!;
        if (QUOTE.test(l)) body.push(l.replace(QUOTE, ''));
        else if (interrupts(l)) break;
        else body.push(l);
        i++;
      }
      blocks.push({ type: 'quote', children: parseBlocks(body) });
      continue;
    }

    const item = ITEM.exec(line);
    if (item) {
      const ordered = /\d/.test(item[2]!);
      const base = item[1]!.length;
      const items: string[][] = [];
      let start = ordered ? parseInt(item[2]!, 10) : 1;
      while (i < lines.length) {
        const l = lines[i]!;
        const m = ITEM.exec(l);
        if (m && m[1]!.length <= base + 1 && /\d/.test(m[2]!) === ordered) {
          // A new item of this list.
          const width = m[0].length;
          items.push([l.slice(width)]);
          i++;
          // Its continuation: indented lines, and blank lines followed by one.
          while (i < lines.length) {
            const next = lines[i]!;
            if (blank(next)) {
              const after = lines[i + 1];
              if (after !== undefined && !blank(after) && indentOf(after) > base) {
                items[items.length - 1]!.push('');
                i++;
                continue;
              }
              break;
            }
            if (indentOf(next) > base) {
              items[items.length - 1]!.push(next.slice(Math.min(width, indentOf(next))));
              i++;
              continue;
            }
            if (ITEM.test(next) || interrupts(next)) break;
            // A lazy continuation of the item's text.
            items[items.length - 1]!.push(next);
            i++;
          }
          // A blank line between items keeps the list going.
          if (i < lines.length && blank(lines[i]!)) {
            let j = i;
            while (j < lines.length && blank(lines[j]!)) j++;
            const m2 = j < lines.length ? ITEM.exec(lines[j]!) : null;
            if (m2 && m2[1]!.length <= base + 1 && /\d/.test(m2[2]!) === ordered) i = j;
          }
          continue;
        }
        break;
      }
      if (!ordered) start = 1;
      blocks.push({ type: 'list', ordered, start, items: items.map((body) => parseBlocks(body)) });
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]!) && lines[i + 1]!.includes('-')) {
      const head = cells(line);
      const align: Align[] = cells(lines[i + 1]!).map((c) =>
        c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : null,
      );
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && !blank(lines[i]!) && lines[i]!.includes('|')) {
        const row = cells(lines[i++]!);
        rows.push(head.map((_, n) => parseInline(row[n] ?? '')));
      }
      blocks.push({ type: 'table', align: head.map((_, n) => align[n] ?? null), head: head.map((c) => parseInline(c)), rows });
      continue;
    }

    // A paragraph: up to a blank line or another block.
    const body: string[] = [line.trim()];
    i++;
    while (i < lines.length && !blank(lines[i]!) && !interrupts(lines[i]!) && indentOf(lines[i]!) < 4) {
      body.push(lines[i++]!.trim());
    }
    blocks.push({ type: 'paragraph', children: parseInline(body.join('\n')) });
  }
  return blocks;
}

/** Parses Markdown text into blocks. */
export function parseMarkdown(source: string): Block[] {
  const text = source.length > MAX_CHARS ? source.slice(0, MAX_CHARS) : source;
  return parseBlocks(text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n'));
}

/** A link target that is safe to follow, or null. Only web and mail links
 * and paths on this site are kept; `javascript:`, `data:` and the like
 * stay text. */
export function safeHref(raw: string): { href: string; external: boolean } | null {
  const href = raw.trim();
  if (/^https?:\/\/[^\s/]/i.test(href)) return { href, external: true };
  if (/^mailto:[^\s]+$/i.test(href)) return { href, external: true };
  if (/^\/(?!\/)/.test(href) || href.startsWith('#')) return { href, external: false };
  return null;
}

const PUNCT = /[!-/:-@[-`{-~]/;
const WORD = /[\p{L}\p{N}]/u;

/** Where the closing `delim` of a span opened just before `from` is, or -1. */
function closing(s: string, from: number, delim: string): number {
  let j = from;
  while ((j = s.indexOf(delim, j)) !== -1) {
    if (j > from && !/\s/.test(s[j - 1]!) && s[j - 1] !== '\\') {
      const after = s[j + delim.length];
      // A single * or _ must not be part of a ** or __.
      if (delim.length === 1 && after === delim) {
        j += 2;
        continue;
      }
      // Underscores only close at the end of a word.
      if (delim[0] === '_' && after !== undefined && WORD.test(after)) {
        j += delim.length;
        continue;
      }
      return j;
    }
    j += delim.length;
  }
  return -1;
}

/** The index just past the `]` that closes the `[` at `open`, or -1. */
function closeBracket(s: string, open: number): number {
  let depth = 0;
  for (let j = open; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') j++;
    else if (c === '`') {
      const end = s.indexOf('`', j + 1);
      if (end !== -1) j = end;
    } else if (c === '[') depth++;
    else if (c === ']' && --depth === 0) return j + 1;
  }
  return -1;
}

/** Parses inline Markdown. */
export function parseInline(s: string): Inline[] {
  const out: Inline[] = [];
  let text = '';
  const flush = () => {
    if (text) out.push({ type: 'text', text });
    text = '';
  };
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;

    if (c === '\\' && i + 1 < s.length && PUNCT.test(s[i + 1]!)) {
      text += s[i + 1];
      i += 2;
      continue;
    }

    if (c === '\n') {
      flush();
      out.push({ type: 'br' });
      i++;
      continue;
    }

    if (c === '`') {
      let n = 1;
      while (s[i + n] === '`') n++;
      const ticks = '`'.repeat(n);
      const end = s.indexOf(ticks, i + n);
      if (end !== -1) {
        let code = s.slice(i + n, end).replace(/\n/g, ' ');
        if (code.length > 2 && code.startsWith(' ') && code.endsWith(' ')) code = code.slice(1, -1);
        flush();
        out.push({ type: 'code', text: code });
        i = end + n;
        continue;
      }
      text += ticks;
      i += n;
      continue;
    }

    if (c === '[') {
      const close = closeBracket(s, i);
      if (close !== -1 && s[close] === '(') {
        const end = s.indexOf(')', close);
        if (end !== -1) {
          const target = s
            .slice(close + 1, end)
            .trim()
            .replace(/^<(.*)>$/, '$1')
            .split(/\s+/)[0]!;
          const safe = safeHref(target);
          const label = parseInline(s.slice(i + 1, close - 1));
          flush();
          if (safe) out.push({ type: 'link', ...safe, children: label });
          else out.push(...label);
          i = end + 1;
          continue;
        }
      }
    }

    if (
      (c === 'h' || c === 'H') &&
      /^https?:\/\//i.test(s.slice(i, i + 8)) &&
      (i === 0 || !WORD.test(s[i - 1]!))
    ) {
      const m = /^https?:\/\/[^\s<>]+/i.exec(s.slice(i))!;
      let url = m[0];
      // Trailing punctuation belongs to the sentence, and a ) only to the
      // URL when it opened one.
      while (/[.,;:!?'"*_]$/.test(url) || (url.endsWith(')') && !url.includes('('))) url = url.slice(0, -1);
      if (url.length > 'https://'.length) {
        flush();
        out.push({ type: 'link', href: url, external: true, children: [{ type: 'text', text: url }] });
        i += url.length;
        continue;
      }
    }

    if (c === '*' || c === '_' || c === '~') {
      const double = s[i + 1] === c;
      if (c === '~' && !double) {
        text += c;
        i++;
        continue;
      }
      const delim = double ? c + c : c;
      const inner = i + delim.length;
      const leftOk = inner < s.length && !/\s/.test(s[inner]!);
      // Underscores only open at the start of a word: snake_case stays.
      const wordOk = c !== '_' || i === 0 || !WORD.test(s[i - 1]!);
      if (leftOk && wordOk) {
        const end = closing(s, inner, delim);
        if (end !== -1) {
          flush();
          const type = c === '~' ? 'del' : double ? 'strong' : 'em';
          out.push({ type, children: parseInline(s.slice(inner, end)) });
          i = end + delim.length;
          continue;
        }
      }
      text += delim;
      i += delim.length;
      continue;
    }

    text += c;
    i++;
  }
  flush();
  return out;
}

/** The text of inline content, without formatting: for titles. */
export function plainText(nodes: Inline[]): string {
  return nodes
    .map((n) => (n.type === 'text' || n.type === 'code' ? n.text : n.type === 'br' ? ' ' : plainText(n.children)))
    .join('');
}
