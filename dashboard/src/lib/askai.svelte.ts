// Ask AI: the chat side panel. The conversations live here, outside the
// pages, so they stay as they are while the user moves between screens,
// and they are kept in sessionStorage so a reload doesn't lose them. The
// panel holds several chats as tabs, each its own conversation.
//
// The context (screen, selected item, open dialog) follows the user; each
// change is noted in the conversation so the assistant knows what
// happened. A chat can be told not to see a part of it, for a question
// that has nothing to do with the screen.
//
// Proposed changes are never applied by the assistant. The user applies
// one (it becomes a revision like any other change, and can be undone),
// puts it in the draft to edit it in the normal form first, or skips it.

import { untrack } from 'svelte';
import { api, type ChatContext, type ChatTurn, type Plan, type Proposal } from './api';
import { gw, isDirty, replaceDraft, applyDraft, rollbackTo } from './gateway.svelte';
import { navigate } from './router.svelte';
import { overlays, fieldsOf } from './overlay.svelte';
import { proposalTarget, turnText } from './askai';

export type ProposalState = 'pending' | 'applied' | 'draft' | 'skipped' | 'undone';

export interface UiProposal extends Proposal {
  state: ProposalState;
  /** The revision it was applied as. */
  revision?: number;
  /** The revision before it, to undo to. */
  previous?: number | null;
}

export interface ChatItem {
  id: number;
  role: ChatTurn['role'];
  text: string;
  proposals?: UiProposal[];
  plan?: Plan | null;
  suggestions?: string[];
  /** For context notes: what kind of change it was. */
  icon?: 'screen' | 'dialog' | 'selection' | 'change';
}

interface Screen {
  title: string;
  path: string;
  selection: string | null;
}

/** Parts of what the user has open that a chat can be told not to see. */
export type ContextPart = 'screen' | 'selection' | 'dialog';

/** One conversation. The panel keeps several, as tabs. */
export interface ChatTab {
  id: number;
  items: ChatItem[];
  /** Context the user removed from this chat: it isn't sent, and moving
   * around isn't noted, until they add it back. */
  hidden: ContextPart[];
  busy: boolean;
  error: string | null;
}

/** Tabs open at once, at most. */
export const MAX_TABS = 8;

const STORAGE = 'hg-askai';

const blankTab = (id: number): ChatTab => ({ id, items: [], hidden: [], busy: false, error: null });

function restore(): { open: boolean; tabs: ChatTab[]; active: number } {
  try {
    const raw = sessionStorage.getItem(STORAGE);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        open?: boolean;
        items?: ChatItem[];
        tabs?: Partial<ChatTab>[];
        active?: number;
      };
      let tabs: ChatTab[] = [];
      if (Array.isArray(parsed.tabs)) {
        tabs = parsed.tabs
          .filter((t) => typeof t?.id === 'number')
          .slice(0, MAX_TABS)
          .map((t) => ({
            ...blankTab(t.id!),
            items: Array.isArray(t.items) ? t.items : [],
            hidden: Array.isArray(t.hidden) ? t.hidden : [],
          }));
      } else if (Array.isArray(parsed.items)) {
        // Saved before there were tabs.
        tabs = [{ ...blankTab(1), items: parsed.items }];
      }
      if (tabs.length) {
        const active = tabs.some((t) => t.id === parsed.active) ? parsed.active! : tabs[0]!.id;
        return { open: !!parsed.open, tabs, active };
      }
      return { open: !!parsed.open, tabs: [blankTab(1)], active: 1 };
    }
  } catch {
    // Private mode or a broken entry: start fresh.
  }
  return { open: false, tabs: [blankTab(1)], active: 1 };
}

const saved =
  typeof sessionStorage === 'undefined' ? { open: false, tabs: [blankTab(1)], active: 1 } : restore();

export const askai = $state<{
  open: boolean;
  tabs: ChatTab[];
  /** The id of the tab in front. */
  active: number;
  screen: Screen;
  /** The title of the open dialog, if any. */
  dialog: string | null;
}>({
  open: saved.open,
  tabs: saved.tabs,
  active: saved.active,
  screen: { title: '', path: '/', selection: null },
  dialog: null,
});

function persist(): void {
  try {
    const tabs = askai.tabs.map((t) => ({ id: t.id, items: $state.snapshot(t.items), hidden: $state.snapshot(t.hidden) }));
    sessionStorage.setItem(STORAGE, JSON.stringify({ open: askai.open, active: askai.active, tabs }));
  } catch {
    // Storage full or blocked: the chat still works for this page.
  }
}

/** The tab in front. */
export function activeTab(): ChatTab {
  return askai.tabs.find((t) => t.id === askai.active) ?? askai.tabs[0]!;
}

const tabOf = (id: number) => askai.tabs.find((t) => t.id === id);

/** A tab's name: its first question, shortened. */
export function tabTitle(tab: ChatTab): string {
  const first = tab.items.find((i) => i.role === 'user')?.text.replace(/\s+/g, ' ').trim();
  if (!first) return 'New chat';
  if (first.length <= 28) return first;
  // Cut at a word when there is one near the end.
  const cut = first.slice(0, 27);
  const space = cut.lastIndexOf(' ');
  return `${(space > 16 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export function toggleAskAi(open = !askai.open): void {
  askai.open = open;
  persist();
}

/** Opens a new, empty tab in front, or brings forward an empty one. */
export function newTab(): void {
  const empty = askai.tabs.find((t) => t.items.length === 0 && !t.busy);
  if (empty) {
    askai.active = empty.id;
  } else if (askai.tabs.length < MAX_TABS) {
    const id = Math.max(0, ...askai.tabs.map((t) => t.id)) + 1;
    askai.tabs = [...askai.tabs, blankTab(id)];
    askai.active = id;
  }
  persist();
}

export function selectTab(id: number): void {
  if (!tabOf(id)) return;
  askai.active = id;
  persist();
}

/** Closes a tab. The neighbour comes forward; the last tab is emptied
 * instead. A reply still on its way to a closed tab is dropped. */
export function closeTab(id: number): void {
  const index = askai.tabs.findIndex((t) => t.id === id);
  if (index === -1) return;
  if (askai.tabs.length === 1) {
    askai.tabs = [blankTab(id + 1)];
    askai.active = id + 1;
  } else {
    const rest = askai.tabs.filter((t) => t.id !== id);
    if (askai.active === id) askai.active = (rest[index] ?? rest[index - 1])!.id;
    askai.tabs = rest;
  }
  persist();
}

/** Empties the conversation of a tab and lets it see everything again. */
export function clearChat(id = askai.active): void {
  const tab = tabOf(id);
  if (!tab || tab.busy) return;
  tab.items = [];
  tab.error = null;
  tab.hidden = [];
  persist();
}

/** Whether a tab shares a part of the context. A selection is only shared
 * along with its screen. */
export function shares(tab: ChatTab, part: ContextPart): boolean {
  if (tab.hidden.includes(part)) return false;
  return part !== 'selection' || !tab.hidden.includes('screen');
}

/** Stops or starts sharing a part of the context with a tab. */
export function setShared(part: ContextPart, shared: boolean, id = askai.active): void {
  const tab = tabOf(id);
  if (!tab) return;
  tab.hidden = shared ? tab.hidden.filter((p) => p !== part) : [...new Set([...tab.hidden, part])];
  persist();
}

/** The latest plan in a conversation. Replies that don't touch the plan
 * leave it as it was. */
export function currentPlan(tab: ChatTab = activeTab()): Plan | null {
  for (let i = tab.items.length - 1; i >= 0; i--) {
    const plan = tab.items[i]!.plan;
    if (plan?.steps.length) return plan;
  }
  return null;
}

/** Item ids are unique across tabs, so a proposal can be found by its
 * item alone. */
const nextId = () => Math.max(0, ...askai.tabs.flatMap((t) => t.items.map((i) => i.id))) + 1;

function push(tab: ChatTab, item: Omit<ChatItem, 'id'>): void {
  tab.items = [...tab.items, { ...item, id: nextId() }];
  persist();
}

/** Notes a change of context in a conversation. Repeated screen and
 * dialog notes collapse into the latest, so wandering around doesn't fill
 * the chat. */
function note(tab: ChatTab, text: string, icon: ChatItem['icon']): void {
  if (!tab.items.some((i) => i.role !== 'context')) return;
  const last = tab.items[tab.items.length - 1];
  if (last?.role === 'context' && last.icon !== 'change' && icon !== 'change') {
    tab.items = [...tab.items.slice(0, -1), { ...last, text, icon }];
    persist();
    return;
  }
  push(tab, { role: 'context', text, icon });
}

/** Called by App whenever the screen or the selected item changes. Each
 * chat that shares it gets a note.
 *
 * App calls this from an effect. The state it reads here (the screen
 * before, the tabs and their items) is also what it writes, so it is read
 * untracked: tracked, the effect would invalidate itself and run again on
 * every update anywhere in the app, up to Svelte's loop limit, which made
 * each keystroke slow once a chat had some history. */
export function setScreen(screen: Screen): void {
  untrack(() => {
    const before = askai.screen;
    if (
      before.title === screen.title &&
      before.path === screen.path &&
      before.selection === screen.selection
    ) {
      return;
    }
    askai.screen = screen;
    if (!before.title) return;
    for (const tab of askai.tabs) {
      if (!shares(tab, 'screen')) continue;
      const selection = shares(tab, 'selection') ? screen.selection : null;
      if (before.title !== screen.title) {
        note(tab, selection ? `You opened ${screen.title} · ${selection}` : `You opened ${screen.title}`, 'screen');
      } else if (before.selection !== screen.selection && selection) {
        note(tab, `You selected ${selection} on ${screen.title}`, 'selection');
      }
    }
  });
}

/** Called by App (from an effect) when the topmost dialog changes. Reads
 * untracked for the same reason as `setScreen`. */
export function setDialog(title: string | null): void {
  untrack(() => {
    const before = askai.dialog;
    if (before === title) return;
    askai.dialog = title;
    for (const tab of askai.tabs) {
      if (!shares(tab, 'dialog')) continue;
      if (title) note(tab, `You opened the dialog “${title}”`, 'dialog');
      else if (before) note(tab, `You closed the dialog “${before}”`, 'dialog');
    }
  });
}

/** What the assistant can see right now, in a chat: what the user has
 * open, less what they removed from that chat. */
export function context(tab: ChatTab = activeTab()): ChatContext {
  const top = overlays.top;
  const screen = shares(tab, 'screen');
  return {
    screen: screen ? askai.screen.title : '',
    path: screen ? askai.screen.path : '',
    selection: shares(tab, 'selection') ? askai.screen.selection : null,
    dialog: top && shares(tab, 'dialog') ? { title: top.title, fields: fieldsOf(top.el) } : null,
  };
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Asks a question in a chat (the one in front, by default). Other chats
 * stay usable while it waits. */
export async function send(text: string, id = askai.active): Promise<void> {
  const question = text.trim();
  const tab = tabOf(id);
  if (!question || !tab || tab.busy) return;
  tab.error = null;
  push(tab, { role: 'user', text: question });
  tab.busy = true;
  try {
    const turns: ChatTurn[] = tab.items.map((i) => ({ role: i.role, text: turnText(i) }));
    const draft = gw.loaded && isDirty() ? $state.snapshot(gw.draft) : undefined;
    const reply = await api.aiChat(turns, context(tab), draft);
    // The tab may have been closed or cleared meanwhile.
    const still = tabOf(id);
    if (!still || still.items.length === 0) return;
    push(still, {
      role: 'assistant',
      text: reply.reply,
      proposals: reply.proposals.map((p) => ({ ...p, state: 'pending' as const })),
      plan: reply.plan ?? null,
      suggestions: reply.suggestions,
    });
  } catch (e) {
    const still = tabOf(id);
    if (still) still.error = message(e);
  } finally {
    const still = tabOf(id);
    if (still) still.busy = false;
  }
}

/** The tab holding a chat item. */
const tabWith = (itemId: number) => askai.tabs.find((t) => t.items.some((i) => i.id === itemId));

function update(itemId: number, index: number, change: Partial<UiProposal>): void {
  const tab = tabWith(itemId);
  if (!tab) return;
  tab.items = tab.items.map((i) =>
    i.id === itemId && i.proposals
      ? { ...i, proposals: i.proposals.map((p, n) => (n === index ? { ...p, ...change } : p)) }
      : i,
  );
  persist();
}

function proposalOf(itemId: number, index: number): UiProposal {
  const p = tabWith(itemId)?.items.find((i) => i.id === itemId)?.proposals?.[index];
  if (!p) throw new Error('That proposal is gone.');
  return p;
}

/** Notes what happened to a proposal in the chat it came from. */
function noteChange(itemId: number, text: string): void {
  const tab = tabWith(itemId);
  if (tab) note(tab, text, 'change');
}

/** Applies a proposal as a new revision. Refused while the draft has other
 * unapplied changes, so they aren't applied along with it by surprise. */
export async function applyProposal(itemId: number, index: number): Promise<void> {
  const p = proposalOf(itemId, index);
  if (isDirty()) {
    throw new Error('Your draft has other changes that are not applied. Apply or discard them first, or use Open in form.');
  }
  const previous = gw.revision?.id ?? null;
  const next = await api.aiProposalDraft($state.snapshot(gw.current), $state.snapshot(p.changes));
  replaceDraft(next.state);
  let revision;
  try {
    revision = await applyDraft(`Ask AI: ${p.title}`);
  } catch (e) {
    // The change stays in the draft, where the draft bar shows it.
    update(itemId, index, { state: 'draft' });
    throw new Error(`${message(e)} The change is in your draft, so you can fix it in the form.`);
  }
  update(itemId, index, { state: 'applied', revision: revision.id, previous });
  noteChange(itemId, `Applied “${p.title}” as revision ${revision.id}.`);
}

/** Puts a proposal in the draft and opens the form it belongs to. */
export async function openProposal(itemId: number, index: number): Promise<void> {
  const p = proposalOf(itemId, index);
  const next = await api.aiProposalDraft($state.snapshot(gw.draft), $state.snapshot(p.changes));
  replaceDraft(next.state);
  update(itemId, index, { state: 'draft' });
  noteChange(itemId, `Put “${p.title}” in the draft to edit it in the form.`);
  navigate(proposalTarget(p, next.state));
}

export function skipProposal(itemId: number, index: number): void {
  const p = proposalOf(itemId, index);
  update(itemId, index, { state: 'skipped' });
  noteChange(itemId, `Skipped “${p.title}”.`);
}

export function restoreProposal(itemId: number, index: number): void {
  update(itemId, index, { state: 'pending' });
}

/** Rolls back to the revision before the proposal, if nothing was applied
 * since. */
export async function undoProposal(itemId: number, index: number): Promise<void> {
  const p = proposalOf(itemId, index);
  if (p.previous === undefined || p.previous === null) throw new Error('There is no earlier revision to go back to.');
  if (gw.revision?.id !== p.revision) {
    throw new Error('Other changes were applied since. Roll back in History instead.');
  }
  const revision = await rollbackTo(p.previous);
  update(itemId, index, { state: 'undone' });
  noteChange(itemId, `Undid “${p.title}” (rolled back to revision ${p.previous}, now revision ${revision.id}).`);
}
