import { flushSync } from 'svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import {
  MAX_TABS,
  activeTab,
  askai,
  clearChat,
  closeTab,
  context,
  newTab,
  selectTab,
  send,
  setScreen,
  setShared,
  tabTitle,
} from './askai.svelte';

const reply = (text: string) => ({ reply: text, proposals: [], plan: null, suggestions: [] });

beforeEach(() => {
  askai.tabs = [{ id: 1, items: [], hidden: [], busy: false, error: null }];
  askai.active = 1;
  askai.screen = { title: 'Services', path: '/services/photos', selection: 'photos' };
  askai.dialog = null;
  vi.restoreAllMocks();
});

describe('tabs', () => {
  it('opens a new tab only when the empty one is used', () => {
    newTab();
    expect(askai.tabs).toHaveLength(1);
    activeTab().items = [{ id: 1, role: 'user', text: 'hi' }];
    newTab();
    expect(askai.tabs).toHaveLength(2);
    expect(askai.active).toBe(2);
    expect(activeTab().items).toEqual([]);
  });

  it('stops at the limit', () => {
    for (let i = 0; i < MAX_TABS + 3; i++) {
      activeTab().items = [{ id: 100 + i, role: 'user', text: `q${i}` }];
      newTab();
    }
    expect(askai.tabs).toHaveLength(MAX_TABS);
  });

  it('brings a neighbour forward on close, and empties the last tab', () => {
    activeTab().items = [{ id: 1, role: 'user', text: 'a' }];
    newTab();
    activeTab().items = [{ id: 2, role: 'user', text: 'b' }];
    selectTab(1);
    closeTab(1);
    expect(askai.tabs.map((t) => t.id)).toEqual([2]);
    expect(askai.active).toBe(2);
    closeTab(2);
    expect(askai.tabs).toHaveLength(1);
    expect(activeTab().items).toEqual([]);
  });

  it('names a tab after its first question', () => {
    expect(tabTitle(activeTab())).toBe('New chat');
    activeTab().items = [
      { id: 1, role: 'context', text: 'You opened Routes' },
      { id: 2, role: 'user', text: 'Why is   the photos route\nreturning 502 errors?' },
    ];
    expect(tabTitle(activeTab())).toBe('Why is the photos route…');
  });

  it('keeps the reply in the tab that asked, while another is in front', async () => {
    let answer!: (v: ReturnType<typeof reply>) => void;
    vi.spyOn(api, 'aiChat').mockReturnValue(new Promise((ok) => (answer = ok)));
    const asking = send('first');
    expect(askai.tabs[0]!.busy).toBe(true);
    newTab();
    expect(activeTab().busy).toBe(false);
    answer(reply('**done**'));
    await asking;
    expect(askai.tabs[0]!.items.map((i) => i.text)).toEqual(['first', '**done**']);
    expect(askai.tabs[1]!.items).toEqual([]);
  });

  it('drops a reply for a tab that was closed', async () => {
    let answer!: (v: ReturnType<typeof reply>) => void;
    vi.spyOn(api, 'aiChat').mockReturnValue(new Promise((ok) => (answer = ok)));
    const asking = send('first');
    newTab();
    closeTab(1);
    answer(reply('late'));
    await asking;
    expect(askai.tabs.flatMap((t) => t.items)).toEqual([]);
  });
});

describe('context', () => {
  it('sends what the user has open', () => {
    expect(context()).toMatchObject({ screen: 'Services', path: '/services/photos', selection: 'photos' });
  });

  it('leaves out what the chat was told not to see', () => {
    setShared('selection', false);
    expect(context()).toMatchObject({ screen: 'Services', selection: null });
    setShared('selection', true);
    setShared('screen', false);
    // The selection goes with its screen.
    expect(context()).toMatchObject({ screen: '', path: '', selection: null });
    setShared('screen', true);
    expect(context()).toMatchObject({ screen: 'Services', selection: 'photos' });
  });

  it('only notes moves in chats that share the screen', () => {
    activeTab().items = [{ id: 1, role: 'user', text: 'a' }];
    newTab();
    activeTab().items = [{ id: 2, role: 'user', text: 'b' }];
    setShared('screen', false);
    setScreen({ title: 'Routes', path: '/routes', selection: null });
    expect(askai.tabs[0]!.items.at(-1)).toMatchObject({ role: 'context', text: 'You opened Routes' });
    expect(askai.tabs[1]!.items).toHaveLength(1);
  });

  it('is shared again after clearing a chat', () => {
    activeTab().items = [{ id: 1, role: 'user', text: 'a' }];
    setShared('screen', false);
    clearChat();
    expect(activeTab().items).toEqual([]);
    expect(context().screen).toBe('Services');
  });
});

describe('following the screen from an effect', () => {
  it('runs once per screen change, not again on every update', () => {
    activeTab().items = [{ id: 1, role: 'user', text: 'hi' }];
    let title = $state('Services');
    let runs = 0;
    const stop = $effect.root(() => {
      $effect(() => {
        runs++;
        setScreen({ title, path: '/services', selection: null });
      });
    });
    try {
      flushSync();
      expect(runs).toBe(1);
      // Unrelated updates (a keystroke, a status event) leave it alone.
      askai.open = !askai.open;
      activeTab().error = 'x';
      flushSync();
      expect(runs).toBe(1);
      title = 'Routes';
      flushSync();
      expect(runs).toBe(2);
      expect(activeTab().items.at(-1)).toMatchObject({ role: 'context', text: 'You opened Routes' });
    } finally {
      stop();
    }
  });
});
