<script lang="ts">
  // Every source the firewall dropped in the last hour, with search,
  // filters and a way to ban an address straight from the list.
  import Card from '../ui/Card.svelte';
  import Badge from '../ui/Badge.svelte';
  import Button from '../ui/Button.svelte';
  import Select from '../ui/Select.svelte';
  import TextField from '../ui/TextField.svelte';
  import type { RecentDrop } from '../api';
  import { dropReasons, dropRows, type DropFilter } from '../firewall';
  import { duration, number, plural } from '../format';

  const PAGE = 50;

  type Props = {
    drops: RecentDrop[];
    /** The list was cut at this many entries. */
    limit: number;
    running: boolean;
    banned: Set<string>;
    onban: (address: string) => void;
  };
  let { drops, limit, running, banned, onban }: Props = $props();

  let search = $state('');
  let reason = $state('all');
  let sort = $state<DropFilter['sort']>('packets');
  let group = $state<DropFilter['group']>('port');
  let shown = $state(PAGE);

  const rows = $derived(dropRows(drops, { search, reason, sort, group }));
  const packets = $derived(drops.reduce((sum, d) => sum + d.packets, 0));
  const sources = $derived(new Set(drops.map((d) => d.source)).size);
  const filtered = $derived(search.trim() !== '' || reason !== 'all');

  // A new search or filter starts from the top again.
  $effect(() => {
    void [search, reason, sort, group];
    shown = PAGE;
  });

  function seen(seconds: number): string {
    return seconds < 60 ? 'just now' : `${duration(seconds)} ago`;
  }
</script>

<div id="blocked">
  <Card title="Blocked traffic · last hour">
    {#if !running}
      <p class="small secondary">Shown once the firewall is on.</p>
    {:else if drops.length === 0}
      <p class="small secondary">Nothing blocked in the last hour.</p>
    {:else}
      <p class="small secondary summary">
        {plural(sources, 'address', 'addresses')} sent {plural(packets, 'packet')} that the firewall dropped.
        {#if drops.length >= limit}Showing the {number(limit)} entries with the most packets.{/if}
        Each address is kept for an hour after its last dropped packet.
      </p>
      <div class="filters">
        <div class="search">
          <TextField label="Search" bind:value={search} mono placeholder="Address or port" type="search" />
        </div>
        <Select
          label="Reason"
          bind:value={reason}
          options={[
            { value: 'all', label: 'All reasons' },
            ...Object.entries(dropReasons).map(([value, label]) => ({ value, label })),
          ]}
        />
        <Select
          label="Sort by"
          bind:value={sort}
          options={[
            { value: 'packets', label: 'Most packets' },
            { value: 'recent', label: 'Most recent' },
          ]}
        />
        <Select
          label="One row per"
          bind:value={group}
          options={[
            { value: 'port', label: 'Address and port' },
            { value: 'source', label: 'Address' },
          ]}
        />
      </div>
      {#if rows.length === 0}
        <p class="small secondary">Nothing matches{filtered ? ' these filters' : ''}.</p>
      {:else}
        <div class="scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Source</th>
                <th scope="col">{group === 'source' ? 'Ports' : 'Port'}</th>
                <th scope="col">Reason</th>
                <th scope="col" class="num">Packets</th>
                <th scope="col">Last seen</th>
                <th scope="col"><span class="visually-hidden">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {#each rows.slice(0, shown) as row (row.key)}
                <tr>
                  <td class="mono-small source">{row.source}</td>
                  <td class="mono-small">
                    {row.ports.slice(0, 4).join(', ')}{#if row.ports.length > 4}<span class="secondary">
                        +{row.ports.length - 4} more</span
                      >{/if}
                  </td>
                  <td>
                    <span class="reasons">
                      {#each row.reasons as r (r)}
                        <Badge status={r === 'policy' ? 'neutral' : r === 'rate-limit' ? 'warning' : 'critical'}
                          >{dropReasons[r] ?? r}</Badge
                        >
                      {/each}
                    </span>
                  </td>
                  <td class="num small">{number(row.packets)}</td>
                  <td class="small secondary nowrap">{seen(row.lastSeen)}</td>
                  <td class="actions">
                    {#if banned.has(row.source)}
                      <span class="small secondary">Banned</span>
                    {:else}
                      <Button variant="ghost" size="small" onclick={() => onban(row.source)}>
                        Ban<span class="visually-hidden"> {row.source}</span>
                      </Button>
                    {/if}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        <div class="more">
          <p class="small secondary">
            {number(Math.min(shown, rows.length))} of {number(rows.length)}
            {rows.length === 1 ? 'row' : 'rows'}
          </p>
          {#if rows.length > shown}
            <Button variant="secondary" size="small" onclick={() => (shown += PAGE)}>Show {PAGE} more</Button>
          {/if}
        </div>
      {/if}
    {/if}
  </Card>
</div>

<style>
  #blocked {
    scroll-margin-top: var(--hg-spacing-xl);
  }
  .summary {
    margin: calc(-1 * var(--hg-spacing-sm)) 0 0;
  }
  .filters {
    display: grid;
    grid-template-columns: minmax(200px, 2fr) repeat(3, minmax(150px, 1fr));
    gap: var(--hg-spacing-md);
    align-items: end;
  }
  .scroll {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
  }
  th {
    text-align: left;
    font: 500 11px/16px var(--hg-font-body);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--hg-color-text-secondary);
    padding: var(--hg-spacing-sm) var(--hg-spacing-md) var(--hg-spacing-sm) 0;
    white-space: nowrap;
  }
  td {
    padding: var(--hg-spacing-xs) var(--hg-spacing-md) var(--hg-spacing-xs) 0;
    border-top: 1px solid var(--hg-color-border-default);
    vertical-align: middle;
  }
  .num {
    text-align: right;
    padding-right: var(--hg-spacing-xl);
    font-variant-numeric: tabular-nums;
  }
  .source {
    overflow-wrap: anywhere;
  }
  .nowrap {
    white-space: nowrap;
  }
  .reasons {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--hg-spacing-2xs);
  }
  .actions {
    text-align: right;
    padding-right: 0;
    white-space: nowrap;
  }
  .more {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--hg-spacing-md);
  }
  @media (max-width: 900px) {
    .filters {
      grid-template-columns: 1fr 1fr;
    }
    .search {
      grid-column: 1 / -1;
    }
  }
</style>
