<script lang="ts">
  import { onMount } from 'svelte';
  import Section from '../../lib/ui/Section.svelte';
  import TextField from '../../lib/ui/TextField.svelte';
  import Button from '../../lib/ui/Button.svelte';
  import Alert from '../../lib/ui/Alert.svelte';
  import ConfirmDialog from '../../lib/ui/ConfirmDialog.svelte';
  import { api, type RegistryLogin } from '../../lib/api';

  let logins = $state<RegistryLogin[]>([]);
  let form = $state({ registry: 'ghcr.io', username: '', password: '' });
  let busy = $state(false);
  let notice = $state<{ ok: boolean; text: string } | null>(null);
  let removing = $state<RegistryLogin | null>(null);
  let confirmOpen = $state(false);

  const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const isGitHub = $derived(form.registry.trim().toLowerCase().replace(/^https?:\/\//, '').startsWith('ghcr.io'));

  async function load() {
    try {
      logins = await api.registries();
    } catch (e) {
      notice = { ok: false, text: message(e) };
    }
  }

  onMount(load);

  async function store() {
    busy = true;
    notice = null;
    try {
      const saved = await api.setRegistry(form.registry, form.username, form.password);
      form = { registry: '', username: '', password: '' };
      notice = { ok: true, text: `Login for ${saved.registry} stored. Pulls from it use it from now on.` };
      await load();
    } catch (e) {
      notice = { ok: false, text: message(e) };
    } finally {
      busy = false;
    }
  }

  async function remove() {
    if (!removing) return;
    const registry = removing.registry;
    notice = null;
    try {
      await api.removeRegistry(registry);
      notice = { ok: true, text: `Login for ${registry} removed.` };
      await load();
    } catch (e) {
      notice = { ok: false, text: message(e) };
    } finally {
      removing = null;
    }
  }
</script>

<Section
  id="registries"
  title="Registries"
  description="Logins for private image registries, such as GitHub's ghcr.io. Managed containers and stacks use them to pull images. They are kept in Hearthgate's data directory, readable only by Hearthgate, and never in the configuration or its history. Changes take effect at once."
>
  <div class="body">
    {#if logins.length}
      <ul class="logins">
        {#each logins as l (l.registry)}
          <li>
            <span class="mono-small strong">{l.registry}</span>
            <span class="small secondary">as {l.username}</span>
            <Button
              variant="ghost"
              size="small"
              onclick={() => {
                removing = l;
                confirmOpen = true;
              }}>Remove<span class="visually-hidden"> login for {l.registry}</span></Button
            >
          </li>
        {/each}
      </ul>
    {:else}
      <p class="small secondary">No logins. Public images need none.</p>
    {/if}

    <form
      class="new"
      onsubmit={(e) => {
        e.preventDefault();
        store();
      }}
    >
      <TextField label="Registry" bind:value={form.registry} mono placeholder="ghcr.io" required hint="docker.io for Docker Hub." />
      <TextField label="User name" bind:value={form.username} autocomplete="off" required />
      <TextField label="Password or access token" type="password" autocomplete="new-password" bind:value={form.password} mono required />
      <Button
        type="submit"
        variant="secondary"
        {busy}
        disabled={!form.registry.trim() || !form.username.trim() || !form.password.trim()}>Store login</Button
      >
    </form>
    {#if isGitHub}
      <p class="small secondary">
        For GitHub, use your GitHub user name and a
        <a href="https://github.com/settings/tokens/new?scopes=read:packages&description=Hearthgate" target="_blank" rel="noopener noreferrer"
          >classic personal access token</a
        >
        with only the <span class="mono-small">read:packages</span> scope. Storing a login again replaces the old one, for example when
        the token expires.
      </p>
    {/if}
    {#if notice}<Alert tone={notice.ok ? 'neutral' : 'critical'}>{notice.text}</Alert>{/if}
  </div>
</Section>

<ConfirmDialog
  bind:open={confirmOpen}
  title="Remove the login for {removing?.registry ?? ''}?"
  message="Images from this registry that need a login can't be pulled or updated until you store one again. Running containers keep running."
  onconfirm={remove}
/>

<style>
  .body {
    display: flex;
    flex-direction: column;
    gap: var(--hg-spacing-md);
    padding: var(--hg-spacing-lg) var(--hg-spacing-xl) var(--hg-spacing-xl);
    border-top: 1px solid var(--hg-color-border-default);
  }
  .body p {
    margin: 0;
  }
  .logins {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .logins li {
    display: flex;
    align-items: center;
    gap: var(--hg-spacing-md);
    padding: var(--hg-spacing-sm) 0;
    border-top: 1px solid var(--hg-color-border-default);
  }
  .logins li:first-child {
    border-top: none;
    padding-top: 0;
  }
  .logins li .small {
    flex: 1;
  }
  .new {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.4fr) auto;
    gap: var(--hg-spacing-md);
    align-items: start;
  }
  .new > :global(button) {
    margin-top: 1.6rem;
  }
  @media (max-width: 760px) {
    .new {
      grid-template-columns: minmax(0, 1fr);
    }
    .new > :global(button) {
      margin-top: 0;
      justify-self: start;
    }
  }
</style>
