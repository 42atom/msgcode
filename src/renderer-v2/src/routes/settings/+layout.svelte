<script lang="ts">
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import settingsLineIcon from "$lib/assets/icons/settings-line.svg";
  import workspaceLineIcon from "$lib/assets/icons/workspace-line.svg";

  let { children } = $props();

  const LIVE_SETTINGS_NAV = [
    { label: "通用", routeId: "/settings", icon: settingsLineIcon },
    { label: "工作空间", routeId: "/settings/workspace", icon: workspaceLineIcon },
  ] as const;

  const LATER_SETTINGS_NAV = [
    { label: "API 提供商" },
    { label: "本地提供商" },
    { label: "渠道" },
    { label: "诊断" },
    { label: "关于" },
  ] as const;

  function isActive(routeId: string): boolean {
    return page.route.id === routeId;
  }
</script>

<div class="flex h-screen flex-col overflow-hidden bg-white text-[#111111]">
  <header class="flex h-[46px] items-center justify-between border-b border-[#dbdbdb] bg-[#f7f7f7] px-4">
    <div class="space-y-0.5">
      <p class="text-[11px] leading-4 text-black/35">Preferences</p>
      <h1 class="text-[13px] leading-4 font-semibold">Settings</h1>
    </div>
    <p class="text-[11px] leading-4 text-black/35">renderer-v2</p>
  </header>

  <div class="grid min-h-0 flex-1 grid-cols-[191px_minmax(0,1fr)]">
    <aside class="border-r border-[#e5e5e7] bg-[#efefef] px-4 py-4">
      <nav class="space-y-0.5">
        {#each LIVE_SETTINGS_NAV as item}
          <a
            href={resolve(item.routeId)}
            class="flex h-7 items-center gap-2 rounded-[4px] px-2 text-left text-[13px] leading-4 font-semibold transition-colors {isActive(item.routeId)
              ? 'bg-[#e5e5e5] text-[#3b82f6]'
              : 'text-black hover:bg-[#e5e5e5]/60'}"
          >
            <img src={item.icon} alt="" class="size-4 shrink-0 opacity-80" />
            <span>{item.label}</span>
          </a>
        {/each}

        {#each LATER_SETTINGS_NAV as item}
          <div class="flex h-7 items-center gap-2 rounded-[4px] px-2 text-left text-[13px] leading-4 font-semibold text-black/55">
            <span class="size-4 shrink-0"></span>
            <span>{item.label}</span>
          </div>
        {/each}
      </nav>
    </aside>

    <main class="min-h-0 overflow-y-auto bg-white">
      {@render children()}
    </main>
  </div>
</div>
