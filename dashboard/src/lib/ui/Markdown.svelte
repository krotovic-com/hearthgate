<script lang="ts">
  // Renders Markdown as ordinary elements: nothing is inserted as HTML, so
  // tags in the text show as text, and only safe links become links (see
  // markdown.ts). Links to other sites open in a new tab; links to
  // dashboard paths navigate in place.
  import { parseMarkdown, type Block, type Inline } from '../markdown';

  let { source, class: className = '' }: { source: string; class?: string } = $props();

  const blocks = $derived(parseMarkdown(source));
</script>

{#snippet inline(nodes: Inline[])}{#each nodes as node, i (i)}{#if node.type === 'text'}{node.text}{:else if node.type === 'br'}<br />{:else if node.type === 'code'}<code>{node.text}</code>{:else if node.type === 'strong'}<strong>{@render inline(node.children)}</strong>{:else if node.type === 'em'}<em>{@render inline(node.children)}</em>{:else if node.type === 'del'}<del>{@render inline(node.children)}</del>{:else if node.type === 'link'}{#if node.external}<a
          href={node.href}
          target="_blank"
          rel="noopener noreferrer nofollow">{@render inline(node.children)}</a
        >{:else}<a href={node.href}>{@render inline(node.children)}</a>{/if}{/if}{/each}{/snippet}

{#snippet render(list: Block[])}
  {#each list as block, i (i)}
    {#if block.type === 'paragraph'}
      <p>{@render inline(block.children)}</p>
    {:else if block.type === 'heading'}
      <!-- Headings in a reply are styled as strong text, not page headings. -->
      <p class="heading level-{block.level}">{@render inline(block.children)}</p>
    {:else if block.type === 'code'}
      <pre><code data-lang={block.lang || undefined}>{block.text}</code></pre>
    {:else if block.type === 'quote'}
      <blockquote>{@render render(block.children)}</blockquote>
    {:else if block.type === 'list'}
      {#if block.ordered}
        <ol start={block.start === 1 ? undefined : block.start}>
          {#each block.items as item, n (n)}<li>{@render render(item)}</li>{/each}
        </ol>
      {:else}
        <ul>
          {#each block.items as item, n (n)}<li>{@render render(item)}</li>{/each}
        </ul>
      {/if}
    {:else if block.type === 'table'}
      <div class="table">
        <table>
          <thead>
            <tr>
              {#each block.head as cell, n (n)}<th style:text-align={block.align[n]}>{@render inline(cell)}</th>{/each}
            </tr>
          </thead>
          <tbody>
            {#each block.rows as row, r (r)}
              <tr>
                {#each row as cell, n (n)}<td style:text-align={block.align[n]}>{@render inline(cell)}</td>{/each}
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else if block.type === 'rule'}
      <hr />
    {/if}
  {/each}
{/snippet}

<div class="markdown {className}">{@render render(blocks)}</div>

<style>
  .markdown {
    display: flex;
    flex-direction: column;
    gap: var(--hg-spacing-sm);
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .markdown :global(:is(p, ul, ol, pre, blockquote, hr)) {
    margin: 0;
  }
  .markdown :global(.heading) {
    font-weight: 600;
    color: var(--hg-color-text-primary);
  }
  .markdown :global(.heading.level-1),
  .markdown :global(.heading.level-2) {
    font-size: 15px;
  }
  .markdown :global(:is(ul, ol)) {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-left: 1.4em;
  }
  .markdown :global(li) {
    display: list-item;
  }
  .markdown :global(li > .heading),
  .markdown :global(li > p + :is(ul, ol)) {
    margin-top: 4px;
  }
  .markdown :global(li::marker) {
    color: var(--hg-color-text-secondary);
  }
  .markdown :global(code) {
    font-family: var(--hg-font-mono);
    font-size: 0.92em;
    padding: 1px 4px;
    border-radius: 4px;
    background: var(--hg-color-bg-canvas);
    border: 1px solid var(--hg-color-border-default);
  }
  .markdown :global(pre) {
    padding: var(--hg-spacing-sm) var(--hg-spacing-md);
    border-radius: var(--hg-radius-md);
    background: var(--hg-color-bg-canvas);
    border: 1px solid var(--hg-color-border-default);
    overflow-x: auto;
    white-space: pre;
    overflow-wrap: normal;
  }
  .markdown :global(pre code) {
    padding: 0;
    border: 0;
    background: none;
    font-size: 12px;
    line-height: 18px;
  }
  .markdown :global(blockquote) {
    display: flex;
    flex-direction: column;
    gap: var(--hg-spacing-xs);
    padding-left: var(--hg-spacing-md);
    border-left: 3px solid var(--hg-color-border-strong);
    color: var(--hg-color-text-secondary);
  }
  .markdown :global(hr) {
    border: 0;
    border-top: 1px solid var(--hg-color-border-default);
  }
  .markdown :global(a) {
    color: var(--hg-color-text-link);
  }
  .table {
    overflow-x: auto;
  }
  .markdown :global(table) {
    border-collapse: collapse;
    font-size: inherit;
  }
  .markdown :global(:is(th, td)) {
    padding: 4px var(--hg-spacing-sm);
    border: 1px solid var(--hg-color-border-default);
    text-align: left;
    vertical-align: top;
    overflow-wrap: normal;
  }
  .markdown :global(th) {
    background: var(--hg-color-bg-canvas);
    font-weight: 600;
  }
</style>
