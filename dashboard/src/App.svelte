<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { isPhone } from './lib/phone';
  import Sidebar from './lib/layout/Sidebar.svelte';
  import DraftBar from './lib/layout/DraftBar.svelte';
  import Button from './lib/ui/Button.svelte';
  import Alert from './lib/ui/Alert.svelte';
  import Login from './pages/Login.svelte';
  import Setup from './pages/Setup.svelte';
  import Overview from './pages/Overview.svelte';
  import Interfaces from './pages/Interfaces.svelte';
  import Services from './pages/Services.svelte';
  import Routes from './pages/Routes.svelte';
  import Firewall from './pages/Firewall.svelte';
  import Vpn from './pages/Vpn.svelte';
  import Containers from './pages/Containers.svelte';
  import FirewallPending from './lib/layout/FirewallPending.svelte';
  import History from './pages/History.svelte';
  import AiReview from './pages/AiReview.svelte';
  import Settings from './pages/Settings.svelte';
  import NotFound from './pages/NotFound.svelte';
  import { session, loadSession, logout } from './lib/session.svelte';
  import { route } from './lib/router.svelte';
  import { live, connectLive } from './lib/live.svelte';
  import { gw, loadGateway } from './lib/gateway.svelte';
  import AskAiPanel from './lib/askai/AskAiPanel.svelte';
  import { askai, setDialog, setScreen, toggleAskAi } from './lib/askai.svelte';
  import { overlays } from './lib/overlay.svelte';
  import Icon from './lib/ui/Icon.svelte';
  import logo from './lib/logo-on-light.svg';
  import logoDark from './lib/logo-on-dark.svg';

  const user = $derived(session.info?.user ?? null);

  onMount(() => {
    loadSession();
  });

  // Live data and the configuration, while logged in.
  $effect(() => {
    if (!user) return;
    loadGateway();
    return connectLive();
  });

  // Someone else applied a change (or a rollback ran): reload.
  $effect(() => {
    const latest = live.status?.latest_revision ?? null;
    if (user && gw.loaded && latest !== null && latest !== (gw.revision?.id ?? null)) {
      loadGateway();
    }
  });

  const pages = {
    '/': { title: 'Overview', component: Overview },
    '/interfaces': { title: 'Public interfaces', component: Interfaces },
    '/services': { title: 'Services', component: Services },
    '/routes': { title: 'Routes', component: Routes },
    '/containers': { title: 'Containers', component: Containers },
    '/vpn': { title: 'VPN peers', component: Vpn },
    '/firewall': { title: 'Firewall', component: Firewall },
    '/ai': { title: 'AI review', component: AiReview },
    '/history': { title: 'History', component: History },
    '/settings': { title: 'Settings', component: Settings },
  } as const;
  type Section = keyof typeof pages;
  const section = $derived('/' + (route.path.split('/')[1] ?? ''));
  const page = $derived(section in pages ? pages[section as Section] : null);

  $effect(() => {
    document.title = page && user ? `${page.title} · Hearthgate` : 'Hearthgate';
  });

  // Ask AI follows the user: the screen, the item selected on it (the
  // second part of the address, or a settings section) and the open dialog.
  const selection = $derived.by(() => {
    const item = route.path.split('/')[2];
    if (item && item !== 'new') return decodeURIComponent(item);
    return section === '/settings' ? new URLSearchParams(route.search).get('section') : null;
  });
  $effect(() => {
    if (!user) return;
    setScreen({ title: page?.title ?? 'Page not found', path: route.path, selection });
  });
  $effect(() => {
    setDialog(overlays.top?.title ?? null);
  });

  let panel: ReturnType<typeof AskAiPanel> | undefined = $state();
  const PANEL_WIDTH = 420;
  let wasOpen = askai.open;
  $effect(() => {
    const open = !!user && askai.open;
    document.documentElement.style.setProperty('--hg-askai-width', open ? `${PANEL_WIDTH}px` : '0px');
    // Focus the message box when the user opens the panel (not when a
    // reload restores it open).
    if (open && !wasOpen) queueMicrotask(() => panel?.focus());
    wasOpen = open;
  });

  // ⌘J or Ctrl+J opens and closes the panel, from anywhere.
  function shortcut(event: KeyboardEvent) {
    if (!user || event.key.toLowerCase() !== 'j' || !(event.metaKey || event.ctrlKey) || event.altKey) return;
    event.preventDefault();
    toggleAskAi();
  }

  const dialogOpen = $derived(overlays.stack.length > 0);

  // Phones: the navigation is a drawer behind the menu button.
  let navOpen = $state(false);
  let menuButton: HTMLButtonElement | undefined = $state();
  $effect(() => {
    // Close it after following a link. Ask AI covers the whole phone
    // screen, so it gets out of the way too, for example when a proposal
    // opens its form.
    void route.path;
    void route.search;
    navOpen = false;
    if (isPhone()) untrack(() => askai.open && toggleAskAi(false));
  });
  function closeNav() {
    if (!navOpen) return;
    navOpen = false;
    menuButton?.focus();
  }
  function keydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && navOpen) {
      event.preventDefault();
      closeNav();
      return;
    }
    shortcut(event);
  }

  // Move focus to the new page's heading after navigation, for screen
  // reader and keyboard users.
  let main: HTMLElement | undefined = $state();
  let first = true;
  $effect(() => {
    void section;
    if (first) {
      first = false;
      return;
    }
    queueMicrotask(() => main?.querySelector<HTMLElement>('h1')?.focus());
  });
</script>

<svelte:window onkeydown={keydown} />

<a class="skip" href="#main">Skip to content</a>

{#if session.info === null}
  {#if session.error}
    <main class="center">
      <Alert>{session.error}</Alert>
      <Button variant="secondary" onclick={loadSession}>Try again</Button>
    </main>
  {/if}
{:else if session.info.setup_required}
  <Setup />
{:else if !user}
  <Login />
{:else}
  <div class="shell" class:with-panel={askai.open} style:--panel-width="{PANEL_WIDTH}px">
    <header class="topbar" inert={dialogOpen || navOpen}>
      <button
        type="button"
        class="icon-button"
        aria-label="Menu"
        aria-expanded={navOpen}
        aria-controls="main-nav"
        bind:this={menuButton}
        onclick={() => (navOpen = true)}><Icon name="menu" /></button
      >
      <a href="/" class="topbar-logo"
        ><img src={logo} alt="Hearthgate" width="121" height="20" class="on-light" /><img
          src={logoDark}
          alt="Hearthgate"
          width="121"
          height="20"
          class="on-dark"
        /></a
      >
      <span
        class="dot"
        class:warn={!!live.status?.problems.length}
        role="img"
        aria-label={live.status?.problems.length ? 'Gateway has problems' : 'Gateway healthy'}
      ></span>
      <button type="button" class="icon-button ask" aria-pressed={askai.open} onclick={() => toggleAskAi()}
        ><Icon name="ai" /><span>Ask AI</span></button
      >
    </header>
    {#if navOpen}
      <button type="button" class="scrim" aria-hidden="true" tabindex="-1" onclick={closeNav}></button>
    {/if}
    <Sidebar status={live.status} inert={dialogOpen} open={navOpen} onclose={closeNav} />
    <main class="main" id="main" bind:this={main} inert={dialogOpen || navOpen}>
      <div class="account">
        {#if !live.connected && live.status}
          <span class="small secondary" role="status">Live updates paused, reconnecting…</span>
        {/if}
        <span class="small secondary">Logged in as <span class="strong">{user.username}</span></span>
        <Button variant="ghost" size="small" onclick={logout}>Log out</Button>
      </div>
      <FirewallPending />
      {#if gw.error}
        <Alert>{gw.error}</Alert>
      {/if}
      {#if page}
        {@const Page = page.component}
        <Page />
      {:else}
        <NotFound />
      {/if}
      <DraftBar />
    </main>
    {#if askai.open}
      <aside class="askai" aria-label="Ask AI">
        <AskAiPanel bind:this={panel} />
      </aside>
    {/if}
  </div>
{/if}

<style>
  .skip {
    position: absolute;
    left: -9999px;
    top: 8px;
    z-index: 10;
    padding: var(--hg-spacing-sm) var(--hg-spacing-md);
    background: var(--hg-color-bg-surface);
    border-radius: var(--hg-radius-md);
  }
  .skip:focus {
    left: 8px;
  }
  .shell {
    display: flex;
    min-height: 100vh;
  }
  .main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--hg-spacing-xl);
    padding: var(--hg-spacing-2xl);
    max-width: 1280px;
  }
  .askai {
    flex: none;
    width: var(--panel-width);
    height: 100vh;
    position: sticky;
    top: 0;
    border-left: 1px solid var(--hg-color-border-default);
    /* Above dialog backdrops: the panel stays usable while one is open. */
    z-index: 150;
  }
  /* Narrow windows: the panel covers the page instead of pushing it. */
  @media (max-width: 1100px) {
    .askai {
      position: fixed;
      right: 0;
      width: min(var(--panel-width), 100vw);
      box-shadow: -8px 0 32px rgb(11 20 38 / 0.16);
    }
  }
  .topbar,
  .scrim {
    display: none;
  }
  .on-light {
    display: var(--hg-logo-on-light);
  }
  .on-dark {
    display: var(--hg-logo-on-dark);
  }
  @media (max-width: 760px) {
    .shell {
      flex-direction: column;
    }
    .topbar {
      display: flex;
      align-items: center;
      gap: var(--hg-spacing-sm);
      position: sticky;
      top: 0;
      z-index: 90;
      padding: var(--hg-spacing-xs) var(--hg-spacing-sm);
      padding-top: max(var(--hg-spacing-xs), env(safe-area-inset-top));
      background: var(--hg-color-bg-surface);
      border-bottom: 1px solid var(--hg-color-border-default);
    }
    .topbar-logo {
      display: flex;
    }
    .topbar-logo img {
      height: 20px;
      width: auto;
    }
    .icon-button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: var(--hg-spacing-xs);
      min-width: 44px;
      height: 44px;
      padding: 0 var(--hg-spacing-sm);
      border: 0;
      border-radius: var(--hg-radius-md);
      background: none;
      color: var(--hg-color-text-primary);
      font: inherit;
      font-weight: 500;
      cursor: pointer;
    }
    .icon-button.ask {
      margin-left: auto;
      color: var(--hg-color-text-link);
    }
    .icon-button.ask[aria-pressed='true'] {
      background: var(--hg-color-accent-subtle);
    }
    .dot {
      width: 8px;
      height: 8px;
      border-radius: var(--hg-radius-full);
      background: var(--hg-color-status-healthy-fg);
    }
    .dot.warn {
      background: var(--hg-color-status-warning-fg);
    }
    .scrim {
      display: block;
      position: fixed;
      inset: 0;
      z-index: 130;
      border: 0;
      padding: 0;
      background: rgb(11 20 38 / 0.4);
    }
    .main {
      padding: var(--hg-spacing-lg) var(--hg-spacing-md);
      padding-bottom: max(var(--hg-spacing-2xl), env(safe-area-inset-bottom));
      gap: var(--hg-spacing-lg);
    }
    .askai {
      top: 0;
      left: 0;
      width: 100vw;
      height: 100dvh;
      border-left: 0;
    }
  }
  .main :global(h1) {
    outline: none;
  }
  .account {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: var(--hg-spacing-md);
    margin-bottom: calc(-1 * var(--hg-spacing-md));
  }
  .center {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--hg-spacing-lg);
  }
</style>
