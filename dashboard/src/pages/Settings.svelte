<script lang="ts">
  import PageHeader from '../lib/layout/PageHeader.svelte';
  import General from './settings/General.svelte';
  import Access from './settings/Access.svelte';
  import Certificates from './settings/Certificates.svelte';
  import Router from './settings/Router.svelte';
  import Notifications from './settings/Notifications.svelte';
  import Account from './settings/Account.svelte';
  import Ai from './settings/Ai.svelte';
  import Updates from './settings/Updates.svelte';
  import Registries from './settings/Registries.svelte';
  import { onMount } from 'svelte';
  import { param } from '../lib/router.svelte';

  const sections = [
    { id: 'general', label: 'General' },
    { id: 'access', label: 'Dashboard access' },
    { id: 'certificates', label: 'Certificates' },
    { id: 'router', label: 'Router' },
    { id: 'registries', label: 'Registries' },
    { id: 'notifications', label: 'Notifications' },
    { id: 'ai', label: 'AI assistant' },
    { id: 'updates', label: 'Updates' },
    { id: 'account', label: 'Account' },
  ];
  let active = $state('general');

  // On a phone the section tabs scroll sideways: keep the current one in view.
  let tabs: HTMLElement | undefined = $state();
  $effect(() => {
    void active;
    const tab = tabs?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!tabs || !tab || tabs.scrollWidth <= tabs.clientWidth) return;
    // Only sideways, so a smooth scroll of the page isn't interrupted.
    // The nav is sticky, so it is the offset parent of its links.
    const left = tab.offsetLeft;
    if (left < tabs.scrollLeft || left + tab.offsetWidth > tabs.scrollLeft + tabs.clientWidth) {
      tabs.scrollLeft = left - 16;
    }
  });

  // `/settings?section=ai` opens at that section.
  onMount(() => {
    const wanted = param('section');
    if (wanted && sections.some((s) => s.id === wanted)) {
      active = wanted;
      queueMicrotask(() => document.getElementById(wanted)?.scrollIntoView({ block: 'start' }));
    }
  });

  function go(event: MouseEvent, id: string) {
    event.preventDefault();
    active = id;
    const el = document.getElementById(id);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el?.focus({ preventScroll: true });
  }
</script>

<PageHeader title="Settings" subtitle="Settings for this gateway and your account." />

<div class="layout">
  <nav aria-label="Settings sections" bind:this={tabs}>
    <ul>
      {#each sections as s (s.id)}
        <li>
          <a href="#{s.id}" aria-current={active === s.id ? 'true' : undefined} onclick={(e) => go(e, s.id)}>{s.label}</a>
        </li>
      {/each}
    </ul>
  </nav>
  <div class="sections">
    <General />
    <Access />
    <Certificates />
    <Router />
    <Registries />
    <Notifications />
    <Ai />
    <Updates />
    <Account />
  </div>
</div>

<style>
  .layout {
    display: grid;
    grid-template-columns: 200px minmax(0, 1fr);
    gap: var(--hg-spacing-2xl);
    align-items: start;
  }
  nav {
    position: sticky;
    top: var(--hg-spacing-xl);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--hg-spacing-2xs);
  }
  a {
    display: block;
    padding: var(--hg-spacing-sm) var(--hg-spacing-md);
    border-radius: var(--hg-radius-md);
    color: var(--hg-color-text-secondary);
    text-decoration: none;
  }
  a:hover {
    background: var(--hg-color-bg-subtle);
  }
  a[aria-current='true'] {
    background: var(--hg-color-bg-subtle);
    color: var(--hg-color-text-primary);
  }
  .sections {
    display: flex;
    flex-direction: column;
    gap: var(--hg-spacing-xl);
    min-width: 0;
  }
  /* Phones: one column, and the sections become a row of tabs that
     scrolls sideways and stays under the top bar. */
  @media (max-width: 760px) {
    .layout {
      grid-template-columns: minmax(0, 1fr);
      gap: var(--hg-spacing-lg);
    }
    nav {
      top: 53px;
      z-index: 10;
      margin: 0 calc(-1 * var(--hg-spacing-md));
      padding: var(--hg-spacing-xs) var(--hg-spacing-md);
      background: var(--hg-color-bg-canvas);
      overflow-x: auto;
      scrollbar-width: none;
    }
    ul {
      flex-direction: row;
      gap: var(--hg-spacing-xs);
    }
    a {
      white-space: nowrap;
      padding: 10px var(--hg-spacing-md);
    }
  }
</style>
