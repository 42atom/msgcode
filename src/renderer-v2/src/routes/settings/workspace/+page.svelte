<script lang="ts">
  import { onMount } from "svelte";
  import { bridge } from "$lib/bridge.js";
  import { Button } from "$lib/components/ui/button/index.js";
  import { Separator } from "$lib/components/ui/separator/index.js";
  import newWorkspaceIcon from "$lib/assets/icons/new-workspace.svg";
  import type { DiagnosticLike, WorkspaceTreeEnvelope } from "$lib/types.js";

  type PageState = "loading" | "loaded" | "error";

  let pageState = $state<PageState>("loading");
  let loadError = $state("");
  let saveError = $state("");
  let warnings = $state<DiagnosticLike[]>([]);
  let workspaceRoot = $state("");

  async function loadWorkspaceRoot(): Promise<void> {
    pageState = "loading";
    loadError = "";

    try {
      const envelope = await bridge.runCommand<WorkspaceTreeEnvelope>({
        command: "workspace-tree",
      });
      workspaceRoot = envelope?.data?.workspaceRoot?.trim() ?? "";
      warnings = envelope?.warnings ?? [];
      pageState = "loaded";
    } catch (error) {
      loadError = error instanceof Error ? error.message : String(error);
      pageState = "error";
    }
  }

  async function openPathInFinder(targetPath?: string): Promise<void> {
    const path = targetPath?.trim();
    if (!path) {
      return;
    }
    try {
      await bridge.showPathInFinder({ path });
      saveError = "";
    } catch (error) {
      saveError = error instanceof Error ? error.message : String(error);
    }
  }

  function formatSketchPath(value?: string): string {
    const path = value?.trim();
    if (!path) {
      return "路径不可用";
    }
    return path.replace(/^\/Users\/[^/]+/, "~");
  }

  onMount(() => {
    void loadWorkspaceRoot();
  });
</script>

<div class="px-6 py-6">
  <div class="w-[488px] space-y-5">
    {#if pageState === "error"}
      <section class="rounded-xl border border-red-200 bg-red-50 px-4 py-3">
        <p class="text-[13px] font-medium text-red-700">工作空间设置加载失败</p>
        <p class="mt-2 text-[12px] leading-5 text-red-600">{loadError}</p>
      </section>
    {:else}
      {#if warnings.length > 0}
        <section class="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <p class="text-[13px] font-medium text-amber-800">告警</p>
          <div class="mt-3 space-y-2">
            {#each warnings as warning}
              <div class="rounded-lg border border-amber-200/80 bg-white/80 px-4 py-3">
                <p class="text-[12px] font-medium text-amber-900">{warning.message ?? warning.code ?? "workspace warning"}</p>
                {#if warning.hint}
                  <p class="mt-1 text-[12px] leading-5 text-amber-700">{warning.hint}</p>
                {/if}
              </div>
            {/each}
          </div>
        </section>
      {/if}

      {#if saveError}
        <section class="rounded-xl border border-red-200 bg-red-50 px-4 py-3">
          <p class="text-[13px] font-medium text-red-700">入口动作失败</p>
          <p class="mt-2 text-[12px] leading-5 text-red-600">{saveError}</p>
        </section>
      {/if}

      <section class="space-y-[26px]">
        <div class="flex items-center justify-between">
          <p class="text-[13px] leading-5 font-semibold italic text-[#606060]">目录</p>
          {#if pageState === "loading"}
            <span class="text-[11px] leading-4 text-black/40">加载中</span>
          {/if}
        </div>

        <div class="space-y-4">
          <div class="space-y-2.5">
            <p class="text-[11px] leading-4 font-medium text-black/40">项目默认根目录</p>
            <Button
              variant="link"
              class="h-auto p-0 text-[13px] font-medium text-[#2563eb] no-underline hover:text-[#1d4ed8]"
              disabled={pageState !== "loaded" || !workspaceRoot}
              onclick={() => void openPathInFinder(workspaceRoot)}
            >
              {formatSketchPath(workspaceRoot)}
            </Button>
          </div>

          <Separator class="bg-[#e5e5e7]" />

          <div class="space-y-2.5">
            <p class="text-[11px] leading-4 font-medium text-black/40">其他目录</p>
            <div class="flex items-center justify-between gap-4">
              <p class="text-[11px] leading-4 font-medium text-black/40">把其他目录加入工作空间候选</p>
              <Button
                variant="outline"
                size="sm"
                class="h-7 gap-2 rounded-[10px] border-[#e5e5e7] bg-[#f3f3f4] px-4 text-[13px] font-semibold text-black hover:bg-[#ededee]"
                disabled={pageState !== "loaded" || !workspaceRoot}
                onclick={() => void openPathInFinder(workspaceRoot)}
              >
                <img src={newWorkspaceIcon} alt="" class="size-4 shrink-0 opacity-75" />
                <span>添加</span>
              </Button>
            </div>
          </div>

          <Separator class="bg-[#e5e5e7]" />
        </div>
      </section>
    {/if}
  </div>
</div>
