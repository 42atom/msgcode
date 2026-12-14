<script lang="ts">
  import { page } from "$app/state";
  import aiLineIcon from "$lib/assets/icons/ai-line.svg";
  import dockerModelIcon from "$lib/assets/icons/docker-model.svg";
  import linkLineIcon from "$lib/assets/icons/link-line.svg";
  import settingsLineIcon from "$lib/assets/icons/settings-line.svg";
  import userLineIcon from "$lib/assets/icons/user-line.svg";
  import workspaceLineIcon from "$lib/assets/icons/workspace-line.svg";
  import { t } from "$lib/i18n.svelte.js";

  let { children } = $props();

  const LIVE_SETTINGS_NAV = [
    { labelKey: "settings.nav.general", routeId: "/settings", icon: settingsLineIcon },
    { labelKey: "settings.nav.capabilities", routeId: "/settings/capabilities", icon: aiLineIcon },
    { labelKey: "settings.nav.identity", routeId: "/settings/my-identity", icon: userLineIcon },
    { labelKey: "settings.nav.workspace", routeId: "/settings/workspace", icon: workspaceLineIcon },
    { labelKey: "settings.nav.providersApi", routeId: "/settings/providers-api", icon: aiLineIcon },
    { labelKey: "settings.nav.providersLocal", routeId: "/settings/providers-local", icon: dockerModelIcon },
    { labelKey: "settings.nav.channels", routeId: "/settings/channels/feishu", icon: linkLineIcon },
  ] as const;

  const LATER_SETTINGS_NAV = [
    { labelKey: "settings.nav.diagnostics" },
    { labelKey: "settings.nav.about" },
  ] as const;

  function isActive(routeId: string): boolean {
    if (routeId === "/settings/channels/feishu") {
      return page.route.id?.startsWith("/settings/channels/") === true;
    }
    return page.route.id === routeId;
  }

  function buildHashHref(routeId: string): string {
    return `#${routeId}`;
  }
</script>

<svelte:head>
  <title>Agata Settings</title>
</svelte:head>

<div class="grid h-screen grid-cols-[156px_minmax(0,1fr)] overflow-hidden bg-white text-[#111111]">
  <aside class="border-r border-[#e5e5e7] bg-[#efefef] px-2 py-2">
      <div class="w-[140px]">
        <nav class="space-y-0.5">
        {#each LIVE_SETTINGS_NAV as item}
          <a
            href={buildHashHref(item.routeId)}
            class="flex h-7 items-center gap-2 rounded-[4px] px-2 text-left text-[13px] leading-4 font-semibold transition-colors {isActive(item.routeId)
              ? 'bg-[#e5e5e5] text-[#3b82f6]'
              : 'text-black hover:bg-[#e5e5e5]/60'}"
          >
            <img src={item.icon} alt="" class="size-4 shrink-0 opacity-80" />
            <span>{t(item.labelKey)}</span>
          </a>
        {/each}

        {#each LATER_SETTINGS_NAV as item}
          <div class="flex h-7 items-center gap-2 rounded-[4px] px-2 text-left text-[13px] leading-4 font-semibold text-black/55">
            <span class="size-4 shrink-0"></span>
            <span>{t(item.labelKey)}</span>
          </div>
        {/each}
        </nav>
      </div>
  </aside>

  <main class="min-h-0 overflow-y-auto bg-white">
    {@render children()}
  </main>
</div>
