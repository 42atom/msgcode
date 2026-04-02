<script lang="ts">
  import { page } from "$app/state";

  let { children } = $props();

  const CHANNEL_ITEMS = [
    { label: "Feishu", routeId: "/settings/channels/feishu", status: "live" },
    { label: "Telegram", routeId: "/settings/channels/telegram", status: "占位" },
    { label: "Discord", routeId: "/settings/channels/discord", status: "占位" },
  ] as const;

  function buildHashHref(routeId: string): string {
    return `#${routeId}`;
  }

  function isActive(routeId: string): boolean {
    return page.route.id === routeId;
  }
</script>

<div class="grid min-h-screen grid-rows-[44px_minmax(0,1fr)] bg-white" data-surface="settings-channels-tabs">
  <header class="border-b border-[#e5e5e7] bg-white px-5" data-pane="channels-tabs">
    <nav class="flex h-11 items-end gap-1">
      {#each CHANNEL_ITEMS as item}
        <a
          href={buildHashHref(item.routeId)}
          class="flex h-8 min-w-[110px] items-center justify-center gap-1 rounded-t-[10px] border border-b-0 px-3 text-[12px] font-semibold transition-colors {isActive(item.routeId)
            ? 'border-[#dfe2e7] bg-white text-[#111111]'
            : 'border-transparent bg-[#f5f5f6] text-black/60 hover:bg-[#f0f1f3] hover:text-[#111111]'}"
        >
          <span>{item.label}</span>
          {#if item.status !== "live"}
            <span class="text-[10px] font-medium text-black/35">{item.status}</span>
          {/if}
        </a>
      {/each}
    </nav>
  </header>

  <section class="min-h-0 overflow-y-auto bg-white" data-pane="channels-detail">
    {@render children()}
  </section>
</div>
