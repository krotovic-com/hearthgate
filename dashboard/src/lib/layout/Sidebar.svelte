<script lang="ts">
  import Icon, { type IconName } from '../ui/Icon.svelte';
  import logo from '../logo-on-light.svg';
  import logoDark from '../logo-on-dark.svg';
  import { route } from '../router.svelte';
  import type { StatusResponse } from '../api';
  import { askai, toggleAskAi } from '../askai.svelte';

  let {
    status,
    inert = false,
    open = false,
    onclose,
  }: { status: StatusResponse | null; inert?: boolean; open?: boolean; onclose?: () => void } = $props();
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

  const items: { href: string; label: string; icon: IconName }[] = [
    { href: '/', label: 'Overview', icon: 'overview' },
    { href: '/interfaces', label: 'Public interfaces', icon: 'globe' },
    { href: '/services', label: 'Services', icon: 'server' },
    { href: '/containers', label: 'Containers', icon: 'container' },
    { href: '/routes', label: 'Routes', icon: 'route' },
    { href: '/vpn', label: 'VPN peers', icon: 'vpn' },
    { href: '/firewall', label: 'Firewall', icon: 'firewall' },
    { href: '/ai', label: 'AI review', icon: 'ai' },
    { href: '/history', label: 'History', icon: 'arrow' },
    { href: '/settings', label: 'Settings', icon: 'settings' },
  ];

  const isActive = (href: string) =>
    href === '/' ? route.path === '/' : route.path === href || route.path.startsWith(href + '/');

  const healthy = $derived(status !== null && status.problems.length === 0);
  const down = $derived(status?.upstreams.filter((u) => !u.healthy || u.ejected).length ?? 0);
</script>

<nav class="sidebar" class:open aria-label="Main" id="main-nav" {inert}>
  <div class="top">
  <a href="/" class="logo"
    ><img src={logo} alt="Hearthgate" width="157" height="26" class="on-light" /><img
      src={logoDark}
      alt="Hearthgate"
      width="157"
      height="26"
      class="on-dark"
    /></a
  >
  <button type="button" class="close" aria-label="Close menu" onclick={() => onclose?.()}><Icon name="close" /></button>
  </div>
  <ul>
    {#each items as item (item.href)}
      <li>
        <a
          href={item.href}
          class="nav-item strong"
          aria-current={isActive(item.href) ? 'page' : undefined}
          onclick={() => {
            if (open) onclose?.();
          }}
        >
          <Icon name={item.icon} />
          {item.label}
        </a>
      </li>
    {/each}
  </ul>
  <button
    type="button"
    class="launcher strong"
    aria-pressed={askai.open}
    aria-keyshortcuts={mac ? 'Meta+J' : 'Control+J'}
    onclick={() => {
      onclose?.();
      toggleAskAi();
    }}
  >
    <Icon name="ai" />
    Ask AI
    <kbd class="mono-small">{mac ? '⌘J' : 'Ctrl J'}</kbd>
  </button>
  <div class="status" aria-live="polite">
    {#if status}
      <p class="state strong">
        <span class="dot" class:warn={!healthy}></span>
        {healthy ? 'Gateway healthy' : `${status.problems.length} ${status.problems.length === 1 ? 'problem' : 'problems'}`}
      </p>
      <p class="mono-small secondary">
        {status.revision ? `Revision ${status.revision} running` : 'No configuration yet'}
      </p>
      <p class="mono-small secondary">
        {status.listeners.length} {status.listeners.length === 1 ? 'listener' : 'listeners'} · {down} {down === 1 ? 'upstream' : 'upstreams'} down
      </p>
      <p class="mono-small secondary">Hearthgate {status.version}</p>
    {:else}
      <p class="mono-small secondary">Checking the gateway…</p>
    {/if}
  </div>
</nav>

<style>
  .sidebar {
    display: flex;
    flex-direction: column;
    gap: var(--hg-spacing-2xs);
    width: 248px;
    height: 100vh;
    position: sticky;
    top: 0;
    padding: var(--hg-spacing-xl) var(--hg-spacing-lg);
    background: var(--hg-color-bg-surface);
    border-right: 1px solid var(--hg-color-border-default);
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: var(--hg-spacing-xl);
  }
  .logo {
    display: block;
    width: fit-content;
  }
  .close {
    display: none;
  }
  .logo img {
    height: 26.4px;
    width: auto;
  }
  .on-light {
    display: var(--hg-logo-on-light);
  }
  .on-dark {
    display: var(--hg-logo-on-dark);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--hg-spacing-2xs);
  }
  .nav-item {
    display: flex;
    align-items: center;
    gap: var(--hg-spacing-sm);
    padding: var(--hg-spacing-sm) var(--hg-spacing-md);
    border-radius: var(--hg-radius-md);
    color: var(--hg-color-text-secondary);
    text-decoration: none;
  }
  .nav-item:hover {
    background: var(--hg-color-bg-canvas);
    color: var(--hg-color-text-primary);
  }
  .nav-item[aria-current='page'] {
    background: var(--hg-color-accent-subtle);
    color: var(--hg-color-text-link);
  }
  .launcher {
    margin-top: auto;
    display: flex;
    align-items: center;
    gap: var(--hg-spacing-sm);
    padding: var(--hg-spacing-sm) var(--hg-spacing-md);
    margin-bottom: var(--hg-spacing-sm);
    border: 1px solid var(--hg-color-border-default);
    border-radius: var(--hg-radius-md);
    background: var(--hg-color-bg-surface);
    color: var(--hg-color-text-link);
    font: inherit;
    cursor: pointer;
    text-align: left;
  }
  .launcher:hover,
  .launcher[aria-pressed='true'] {
    background: var(--hg-color-accent-subtle);
    border-color: var(--hg-color-accent-default);
  }
  .launcher kbd {
    margin-left: auto;
    padding: 0 6px;
    border-radius: 4px;
    background: var(--hg-color-bg-canvas);
    color: var(--hg-color-text-secondary);
  }
  .status {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: var(--hg-spacing-md);
    border-radius: var(--hg-radius-md);
    background: var(--hg-color-bg-canvas);
  }
  .state {
    display: flex;
    align-items: center;
    gap: var(--hg-spacing-sm);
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

  /* Phones: the sidebar is a drawer that the menu button in the top bar
     opens over the page. */
  @media (max-width: 760px) {
    .sidebar {
      position: fixed;
      left: 0;
      top: 0;
      bottom: 0;
      height: 100dvh;
      width: min(300px, 85vw);
      z-index: 140;
      overflow-y: auto;
      padding: var(--hg-spacing-lg);
      padding-top: max(var(--hg-spacing-lg), env(safe-area-inset-top));
      padding-bottom: max(var(--hg-spacing-lg), env(safe-area-inset-bottom));
      transform: translateX(-100%);
      visibility: hidden;
      transition:
        transform 0.2s ease,
        visibility 0s linear 0.2s;
      box-shadow: 8px 0 32px rgb(11 20 38 / 0.16);
    }
    .sidebar.open {
      transform: none;
      visibility: visible;
      transition: transform 0.2s ease;
    }
    .close {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 44px;
      height: 44px;
      margin: -10px -10px -10px 0;
      border: 0;
      border-radius: var(--hg-radius-md);
      background: none;
      color: var(--hg-color-text-secondary);
      cursor: pointer;
    }
    .nav-item {
      min-height: 44px;
    }
    .launcher {
      min-height: 44px;
      margin-top: var(--hg-spacing-lg);
    }
    /* No keyboard shortcut on a phone. */
    .launcher kbd {
      display: none;
    }
  }
</style>
