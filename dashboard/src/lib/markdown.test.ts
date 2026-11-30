import { describe, expect, it } from 'vitest';
import { parseInline, parseMarkdown, plainText, safeHref } from './markdown';

describe('parseInline', () => {
  it('keeps plain text, tags included, as text', () => {
    expect(parseInline('<img src=x onerror=alert(1)> & <DOMAIN_1>')).toEqual([
      { type: 'text', text: '<img src=x onerror=alert(1)> & <DOMAIN_1>' },
    ]);
  });

  it('reads bold, italic, strikethrough and code', () => {
    expect(parseInline('**a** *b* _c_ ~~d~~ `e`')).toEqual([
      { type: 'strong', children: [{ type: 'text', text: 'a' }] },
      { type: 'text', text: ' ' },
      { type: 'em', children: [{ type: 'text', text: 'b' }] },
      { type: 'text', text: ' ' },
      { type: 'em', children: [{ type: 'text', text: 'c' }] },
      { type: 'text', text: ' ' },
      { type: 'del', children: [{ type: 'text', text: 'd' }] },
      { type: 'text', text: ' ' },
      { type: 'code', text: 'e' },
    ]);
  });

  it('leaves snake_case, lone stars and code contents alone', () => {
    expect(parseInline('max_conn_per_ip')).toEqual([{ type: 'text', text: 'max_conn_per_ip' }]);
    expect(parseInline('2 * 3 * 4')).toEqual([{ type: 'text', text: '2 * 3 * 4' }]);
    expect(parseInline('`**not bold**`')).toEqual([{ type: 'code', text: '**not bold**' }]);
    expect(parseInline('\\*literal\\*')).toEqual([{ type: 'text', text: '*literal*' }]);
  });

  it('nests formatting', () => {
    expect(parseInline('**bold `code` and *em* too**')).toEqual([
      {
        type: 'strong',
        children: [
          { type: 'text', text: 'bold ' },
          { type: 'code', text: 'code' },
          { type: 'text', text: ' and ' },
          { type: 'em', children: [{ type: 'text', text: 'em' }] },
          { type: 'text', text: ' too' },
        ],
      },
    ]);
  });

  it('makes safe links and drops unsafe ones to text', () => {
    expect(parseInline('[Routes](/routes) [docs](https://hearthgate.dev/docs)')).toEqual([
      { type: 'link', href: '/routes', external: false, children: [{ type: 'text', text: 'Routes' }] },
      { type: 'text', text: ' ' },
      {
        type: 'link',
        href: 'https://hearthgate.dev/docs',
        external: true,
        children: [{ type: 'text', text: 'docs' }],
      },
    ]);
    expect(parseInline('[click](javascript:alert(1))')).toEqual([{ type: 'text', text: 'click' }, { type: 'text', text: ')' }]);
    expect(parseInline('[x](data:text/html,hi)')).toEqual([{ type: 'text', text: 'x' }]);
    expect(parseInline('[x](//evil.example)')).toEqual([{ type: 'text', text: 'x' }]);
  });

  it('links bare URLs without the sentence punctuation', () => {
    expect(parseInline('See https://example.com/a_b.')).toEqual([
      { type: 'text', text: 'See ' },
      {
        type: 'link',
        href: 'https://example.com/a_b',
        external: true,
        children: [{ type: 'text', text: 'https://example.com/a_b' }],
      },
      { type: 'text', text: '.' },
    ]);
  });

  it('keeps single newlines as line breaks', () => {
    expect(parseInline('a\nb')).toEqual([{ type: 'text', text: 'a' }, { type: 'br' }, { type: 'text', text: 'b' }]);
  });
});

describe('safeHref', () => {
  it('allows web, mail and same-site links only', () => {
    expect(safeHref('https://a.b')).toEqual({ href: 'https://a.b', external: true });
    expect(safeHref('mailto:me@a.b')).toEqual({ href: 'mailto:me@a.b', external: true });
    expect(safeHref('/firewall')).toEqual({ href: '/firewall', external: false });
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:x', 'vbscript:x', 'data:x', '//evil', 'ftp://x', ' ']) {
      expect(safeHref(bad)).toBeNull();
    }
  });
});

describe('parseMarkdown', () => {
  it('splits paragraphs, headings and rules', () => {
    const blocks = parseMarkdown('# Title\n\nOne\ntwo\n\n---\n\nThree');
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'rule', 'paragraph']);
    expect(blocks[0]).toMatchObject({ level: 1 });
    expect(blocks[1]).toMatchObject({ children: [{ text: 'One' }, { type: 'br' }, { text: 'two' }] });
  });

  it('reads fenced and indented code verbatim', () => {
    expect(parseMarkdown('```toml\n[[routes]]\nname = "a"\n```')).toEqual([
      { type: 'code', lang: 'toml', text: '[[routes]]\nname = "a"' },
    ]);
    expect(parseMarkdown('    sudo systemctl restart hearthgate')).toEqual([
      { type: 'code', lang: '', text: 'sudo systemctl restart hearthgate' },
    ]);
    // An unclosed fence runs to the end.
    expect(parseMarkdown('```\n<b>x</b>')).toEqual([{ type: 'code', lang: '', text: '<b>x</b>' }]);
  });

  it('reads bullet and numbered lists, nested by indent', () => {
    const [list] = parseMarkdown('1. First\n2. Second\n   - a\n   - b\n3. Third');
    expect(list).toMatchObject({ type: 'list', ordered: true, start: 1 });
    if (list?.type !== 'list') throw new Error('not a list');
    expect(list.items).toHaveLength(3);
    expect(list.items[1]!.map((b) => b.type)).toEqual(['paragraph', 'list']);
    const inner = list.items[1]![1]!;
    expect(inner).toMatchObject({ type: 'list', ordered: false });
  });

  it('keeps a list going over blank lines and starts where it says', () => {
    const blocks = parseMarkdown('3. c\n\n4. d\n\nAfter');
    expect(blocks.map((b) => b.type)).toEqual(['list', 'paragraph']);
    expect(blocks[0]).toMatchObject({ start: 3 });
    if (blocks[0]?.type === 'list') expect(blocks[0].items).toHaveLength(2);
  });

  it('ends a paragraph at a list', () => {
    expect(parseMarkdown('Do this:\n- one\n- two').map((b) => b.type)).toEqual(['paragraph', 'list']);
  });

  it('reads quotes', () => {
    expect(parseMarkdown('> **Note:** careful\n> here')).toMatchObject([
      { type: 'quote', children: [{ type: 'paragraph' }] },
    ]);
  });

  it('reads tables with alignment', () => {
    const [table] = parseMarkdown('| Port | Proto |\n|---:|:---|\n| 443 | tcp |\n| 51820 | udp |');
    expect(table).toMatchObject({ type: 'table', align: ['right', 'left'] });
    if (table?.type !== 'table') throw new Error('not a table');
    expect(table.rows.map((r) => r.map(plainText))).toEqual([
      ['443', 'tcp'],
      ['51820', 'udp'],
    ]);
  });
});
