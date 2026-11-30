<script lang="ts">
  // The Ask AI side panel: docked beside the page, it keeps its
  // conversation across screens and sees what the user sees.
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';
  import Markdown from '../ui/Markdown.svelte';
  import ProposalCard from './ProposalCard.svelte';
  import { ai, loadAi } from '../ai.svelte';
  import {
    MAX_TABS,
    activeTab,
    askai,
    clearChat,
    closeTab,
    currentPlan,
    newTab,
    selectTab,
    send,
    setShared,
    shares,
    tabTitle,
    toggleAskAi,
    type ContextPart,
  } from '../askai.svelte';
  import { planProgress, starters } from '../askai';
  import { overlays } from '../overlay.svelte';

  let { headingId = 'askai-title' }: { headingId?: string } = $props();

  let text = $state('');
  let input: HTMLTextAreaElement | undefined = $state();
  let log: HTMLElement | undefined = $state();

  $effect(() => {
    if (!ai.loaded) loadAi();
  });

  const enabled = $derived(ai.info?.enabled ?? false);
  const tab = $derived(activeTab());
  const plan = $derived(currentPlan(tab));
  const progress = $derived(plan ? planProgress(plan) : null);
  const last = $derived(tab.items[tab.items.length - 1]);
  const suggestions = $derived(
    last?.role === 'assistant' && last.suggestions?.length
      ? last.suggestions
      : tab.items.length === 0
        ? starters(shares(tab, 'screen') ? askai.screen.path : '/', shares(tab, 'selection') ? askai.screen.selection : null)
        : [],
  );
  const dialog = $derived(overlays.top?.title ?? null);

  /** The context chips: what the chat can see, and what was removed. */
  const chips = $derived(
    (
      [
        { part: 'screen', label: askai.screen.title || 'Dashboard' },
        askai.screen.selection && shares(tab, 'screen') ? { part: 'selection', label: askai.screen.selection } : null,
        dialog ? { part: 'dialog', label: `Dialog: ${dialog}` } : null,
      ] as ({ part: ContextPart; label: string } | null)[]
    )
      .filter((c) => c !== null)
      .map((c) => ({ ...c, shared: shares(tab, c.part) })),
  );

  // Keep the newest message in view, also when switching tabs.
  $effect(() => {
    void tab.id;
    void tab.items.length;
    void tab.busy;
    queueMicrotask(() => log?.scrollTo({ top: log.scrollHeight }));
  });

  // Each tab keeps its own unsent message.
  const drafts = new Map<number, string>();
  let shown = askai.active;
  $effect(() => {
    const id = tab.id;
    if (id === shown) return;
    drafts.set(shown, text);
    text = drafts.get(id) ?? '';
    shown = id;
  });

  async function submit(question = text) {
    if (!question.trim() || tab.busy) return;
    text = '';
    const sending = send(question);
    input?.focus();
    await sending;
  }

  function keydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submit();
    }
  }

  /** Focuses the message box, when the panel opens. */
  export function focus() {
    input?.focus();
  }
</script>

<section class="panel" aria-labelledby={headingId}>
  <header class="head">
    <span class="mark"><Icon name="ai" /></span>
    <h2 id={headingId} class="strong">Ask AI</h2>
    <div class="head-actions">
      {#if tab.items.length}
        <Button variant="ghost" size="small" disabled={tab.busy} onclick={() => clearChat()}>Clear chat</Button>
      {/if}
      <Button variant="ghost" size="small" aria-label="Close Ask AI" onclick={() => toggleAskAi(false)}>✕</Button>
    </div>
  </header>

  <div class="tabs" role="group" aria-label="Chats">
    {#each askai.tabs as t (t.id)}
      {@const title = tabTitle(t)}
      <div class="tab" class:active={t.id === tab.id}>
        <button
          type="button"
          class="tab-name small"
          aria-current={t.id === tab.id ? 'true' : undefined}
          {title}
          onclick={() => selectTab(t.id)}
          >{#if t.busy}<span class="dot" aria-hidden="true"></span>{/if}<span class="tab-label">{title}</span></button
        >
        {#if askai.tabs.length > 1 || t.items.length}
          <button type="button" class="tab-close" aria-label="Close chat “{title}”" onclick={() => closeTab(t.id)}
            >✕</button
          >
        {/if}
      </div>
    {/each}
    {#if askai.tabs.length < MAX_TABS}
      <button type="button" class="tab-new" aria-label="New chat" title="New chat" onclick={newTab}
        ><Icon name="plus" /></button
      >
    {/if}
  </div>

  {#if plan && progress}
    <div class="plan" aria-label="Setup plan">
      <div class="plan-head">
        <p class="strong">{plan.title}</p>
        <span class="mono-small secondary">{progress.done} of {progress.total} done</span>
      </div>
      <div class="bar" aria-hidden="true"><span style:width="{(progress.done / Math.max(progress.total, 1)) * 100}%"></span></div>
      <ol>
        {#each plan.steps as step, i (i)}
          <li class:done={step.done} class:current={progress.current === i}>
            <span class="step-mark" aria-hidden="true">{#if step.done}<Icon name="check" />{:else}{i + 1}{/if}</span>
            <span class="small">{step.title}{#if step.done}<span class="visually-hidden"> (done)</span>{/if}</span>
          </li>
        {/each}
      </ol>
    </div>
  {/if}

  <div
    class="log"
    bind:this={log}
    aria-live="polite"
    aria-busy={tab.busy}
  >
    {#if ai.loaded && !enabled}
      <div class="notice">
        <p class="strong">AI is turned off</p>
        <p class="small secondary">
          Ask AI uses the AI provider you choose. Turn it on in <a href="/settings?section=ai">Settings › AI assistant</a>.
        </p>
      </div>
    {:else if tab.items.length === 0}
      <div class="intro">
        <p class="strong">How can I help?</p>
        <p class="small secondary">
          Ask about what you see, or let me guide you through a setup, such as a new service from container to public
          route. I propose each change and you decide whether to apply it.
        </p>
      </div>
    {/if}
    {#each tab.items as item (item.id)}
      {#if item.role === 'context'}
        <p class="marker small secondary"><span aria-hidden="true">↳</span> {item.text}</p>
      {:else if item.role === 'user'}
        <div class="msg user"><Markdown class="small" source={item.text} /></div>
      {:else}
        <div class="msg assistant">
          <Markdown class="small reply" source={item.text} />
          {#each item.proposals ?? [] as proposal, i (i)}
            <ProposalCard {proposal} item={item.id} index={i} />
          {/each}
        </div>
      {/if}
    {/each}
    {#if tab.busy}
      <p class="small secondary thinking" role="status">Thinking…</p>
    {/if}
    {#if tab.error}
      <p class="small problem" role="alert">{tab.error}</p>
    {/if}
  </div>

  <div class="composer">
    {#if suggestions.length && enabled}
      <div class="suggestions">
        {#each suggestions as s (s)}
          <button type="button" class="suggestion small" disabled={tab.busy} onclick={() => submit(s)}>{s}</button>
        {/each}
      </div>
    {/if}
    <div class="chips" role="group" aria-label="What Ask AI can see">
      {#each chips as chip (chip.part)}
        {#if chip.shared}
          <span class="chip mono-small"
            >{chip.label}<button
              type="button"
              class="chip-action"
              aria-label="Remove {chip.label} from this chat's context"
              title="Don't share with this chat"
              onclick={() => setShared(chip.part, false)}>✕</button
            ></span
          >
        {:else}
          <button
            type="button"
            class="chip hidden mono-small"
            aria-label="Add {chip.label} to this chat's context"
            title="Share with this chat again"
            onclick={() => setShared(chip.part, true)}><span aria-hidden="true">+</span> <s>{chip.label}</s></button
          >
        {/if}
      {/each}
    </div>
    <form
      class="box"
      onsubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label for="askai-input" class="visually-hidden">Message Ask AI</label>
      <textarea
        id="askai-input"
        bind:this={input}
        bind:value={text}
        rows="2"
        placeholder={enabled ? 'Ask anything about your gateway…' : 'Turn on AI in Settings to ask'}
        disabled={!enabled}
        onkeydown={keydown}
      ></textarea>
      <Button type="submit" size="small" aria-label="Send" disabled={!enabled || !text.trim()} busy={tab.busy}
        ><Icon name="arrow-up" /></Button
      >
    </form>
    <p class="mono-small secondary disclaimer">
      Markdown works · Shift+Enter for a new line. Logs and secrets are redacted before sending. Nothing changes until
      you apply it.
    </p>
  </div>
</section>

<style>
  .panel {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--hg-color-bg-surface);
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--hg-spacing-sm);
    padding: var(--hg-spacing-md) var(--hg-spacing-lg);
    border-bottom: 1px solid var(--hg-color-border-default);
  }
  .mark {
    display: inline-flex;
    padding: 6px;
    border-radius: var(--hg-radius-md);
    background: var(--hg-color-accent-subtle);
    color: var(--hg-color-text-link);
  }
  h2 {
    margin: 0;
    font-size: 1rem;
  }
  .head-actions {
    margin-left: auto;
    display: flex;
    gap: var(--hg-spacing-2xs);
  }
  .plan {
    display: flex;
    flex-direction: column;
    gap: var(--hg-spacing-xs);
    padding: var(--hg-spacing-md) var(--hg-spacing-lg);
    border-bottom: 1px solid var(--hg-color-border-default);
    background: var(--hg-color-bg-canvas);
  }
  .plan-head {
    display: flex;
    justify-content: space-between;
    gap: var(--hg-spacing-sm);
  }
  .plan p {
    margin: 0;
  }
  .bar {
    height: 4px;
    border-radius: var(--hg-radius-full);
    background: var(--hg-color-border-default);
    overflow: hidden;
  }
  .bar span {
    display: block;
    height: 100%;
    background: var(--hg-color-accent-default);
  }
  ol {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  li {
    display: flex;
    align-items: center;
    gap: var(--hg-spacing-sm);
    color: var(--hg-color-text-secondary);
  }
  li.current {
    color: var(--hg-color-text-primary);
    font-weight: 600;
  }
  .step-mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    border-radius: var(--hg-radius-full);
    border: 1px solid var(--hg-color-border-strong);
    font-size: 11px;
    flex: none;
  }
  li.done .step-mark {
    border-color: var(--hg-color-status-healthy-fg);
    background: var(--hg-color-status-healthy-bg);
    color: var(--hg-color-status-healthy-text);
  }
  li.current .step-mark {
    border-color: var(--hg-color-accent-default);
    color: var(--hg-color-text-link);
  }
  .log {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: var(--hg-spacing-md);
    padding: var(--hg-spacing-lg);
  }
  .log p {
    margin: 0;
  }
  .intro,
  .notice {
    display: flex;
    flex-direction: column;
    gap: var(--hg-spacing-xs);
  }
  .notice {
    padding: var(--hg-spacing-md);
    border-radius: var(--hg-radius-md);
    background: var(--hg-color-status-warning-bg);
  }
  .msg {
    display: flex;
    flex-direction: column;
    gap: var(--hg-spacing-sm);
  }
  .msg.user {
    align-self: flex-end;
    max-width: 85%;
    padding: var(--hg-spacing-sm) var(--hg-spacing-md);
    border-radius: var(--hg-radius-lg) var(--hg-radius-lg) 4px var(--hg-radius-lg);
    background: var(--hg-color-accent-subtle);
    color: var(--hg-color-text-primary);
  }
  .tabs {
    display: flex;
    align-items: stretch;
    gap: 2px;
    padding: var(--hg-spacing-xs) var(--hg-spacing-md) 0;
    border-bottom: 1px solid var(--hg-color-border-default);
    overflow-x: auto;
    scrollbar-width: thin;
  }
  .tab {
    display: flex;
    align-items: center;
    flex: 0 1 auto;
    min-width: 0;
    max-width: 180px;
    border: 1px solid transparent;
    border-bottom: 0;
    border-radius: var(--hg-radius-md) var(--hg-radius-md) 0 0;
    margin-bottom: -1px;
    color: var(--hg-color-text-secondary);
  }
  .tab:hover {
    background: var(--hg-color-bg-canvas);
  }
  .tab.active {
    background: var(--hg-color-bg-surface);
    border-color: var(--hg-color-border-default);
    color: var(--hg-color-text-primary);
  }
  .tab-name {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    padding: 6px 4px 6px var(--hg-spacing-sm);
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    white-space: nowrap;
    cursor: pointer;
  }
  .tab-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tab.active .tab-name {
    font-weight: 600;
  }
  .tab-name:only-child {
    padding-right: var(--hg-spacing-sm);
  }
  .dot {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: var(--hg-radius-full);
    background: var(--hg-color-accent-default);
  }
  .tab-close,
  .tab-new,
  .chip-action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    border: 0;
    background: none;
    color: var(--hg-color-text-secondary);
    cursor: pointer;
    border-radius: var(--hg-radius-sm, 4px);
  }
  .tab-close {
    width: 20px;
    height: 20px;
    margin-right: 4px;
    font-size: 10px;
  }
  .tab-new {
    width: 28px;
    margin-bottom: 4px;
  }
  .tab-close:hover,
  .tab-new:hover,
  .chip-action:hover {
    background: var(--hg-color-accent-subtle);
    color: var(--hg-color-text-primary);
  }
  .marker {
    align-self: center;
    text-align: center;
    padding: 2px var(--hg-spacing-sm);
    border-radius: var(--hg-radius-full);
    background: var(--hg-color-bg-canvas);
  }
  .problem {
    color: var(--hg-color-status-critical-text);
  }
  .composer {
    display: flex;
    flex-direction: column;
    gap: var(--hg-spacing-sm);
    padding: var(--hg-spacing-md) var(--hg-spacing-lg) var(--hg-spacing-lg);
    border-top: 1px solid var(--hg-color-border-default);
  }
  .suggestions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--hg-spacing-xs);
  }
  .suggestion {
    padding: 4px var(--hg-spacing-sm);
    border: 1px solid var(--hg-color-border-default);
    border-radius: var(--hg-radius-full);
    background: var(--hg-color-bg-surface);
    color: var(--hg-color-text-link);
    cursor: pointer;
    text-align: left;
  }
  .suggestion:hover:not(:disabled) {
    background: var(--hg-color-accent-subtle);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--hg-spacing-2xs);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 2px 2px var(--hg-spacing-sm);
    border: 1px solid transparent;
    border-radius: var(--hg-radius-sm, 4px);
    background: var(--hg-color-bg-canvas);
    color: var(--hg-color-text-secondary);
  }
  .chip-action {
    width: 16px;
    height: 16px;
    font-size: 9px;
  }
  .chip.hidden {
    padding-right: var(--hg-spacing-sm);
    border: 1px dashed var(--hg-color-border-strong);
    background: none;
    cursor: pointer;
  }
  .chip.hidden:hover {
    color: var(--hg-color-text-primary);
  }
  .box {
    display: flex;
    align-items: flex-end;
    gap: var(--hg-spacing-sm);
    padding: var(--hg-spacing-sm);
    border: 1px solid var(--hg-color-border-strong);
    border-radius: var(--hg-radius-md);
    background: var(--hg-color-bg-surface);
  }
  .box:focus-within {
    border-color: var(--hg-color-border-focus);
  }
  textarea {
    flex: 1;
    resize: none;
    border: 0;
    outline: none;
    background: transparent;
    color: var(--hg-color-text-primary);
    font: inherit;
    font-size: 14px;
  }
  .disclaimer {
    margin: 0;
  }
</style>
