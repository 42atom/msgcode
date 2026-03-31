<script lang="ts">
  import { onMount } from "svelte";
  import { bridge, type PatchGlobalSettingsRequest } from "$lib/bridge.js";
  import SettingsSelectRow from "$lib/components/settings/settings-select-row.svelte";
  import SettingsSwitchRow from "$lib/components/settings/settings-switch-row.svelte";
  import type {
    RendererSettingsFile,
    SettingsCompletionNotification,
    SettingsDensity,
    SettingsEnvelope,
    SettingsLongTextSendKey,
    SettingsTheme,
  } from "$lib/types.js";

  type PageState = "loading" | "loaded" | "error";
  type SaveState = "idle" | "saving";

  interface GeneralSettingsFormState {
    theme: SettingsTheme;
    density: SettingsDensity;
    motionEnabled: boolean;
    completionPolicy: SettingsCompletionNotification;
    soundEnabled: boolean;
    enterToSend: boolean;
    longTextSendKey: SettingsLongTextSendKey;
    preventSleepWhileRunning: boolean;
  }

  const THEME_OPTIONS = [
    { value: "system", label: "system" },
    { value: "light", label: "light" },
    { value: "dark", label: "dark" },
  ] as const;

  const DENSITY_OPTIONS = [
    { value: "standard", label: "standard" },
    { value: "compact", label: "compact" },
  ] as const;

  const COMPLETION_POLICY_OPTIONS = [
    { value: "always", label: "always" },
    { value: "unfocused-only", label: "unfocused-only" },
    { value: "off", label: "off" },
  ] as const;

  const LONG_TEXT_SEND_KEY_OPTIONS = [
    { value: "cmd-enter", label: "cmd-enter" },
    { value: "enter", label: "enter" },
  ] as const;

  const DEFAULT_GENERAL_STATE: GeneralSettingsFormState = {
    theme: "system",
    density: "standard",
    motionEnabled: true,
    completionPolicy: "unfocused-only",
    soundEnabled: true,
    enterToSend: true,
    longTextSendKey: "cmd-enter",
    preventSleepWhileRunning: false,
  };

  let pageState = $state<PageState>("loading");
  let saveState = $state<SaveState>("idle");
  let loadError = $state("");
  let saveError = $state("");
  let warnings = $state<SettingsEnvelope["warnings"]>([]);
  let settingsFile = $state<RendererSettingsFile>({});
  let general = $state<GeneralSettingsFormState>({ ...DEFAULT_GENERAL_STATE });

  function applySettingsFile(nextFile?: RendererSettingsFile | null): void {
    settingsFile = nextFile ?? {};
    const data = nextFile?.data;
    general = {
      theme: data?.appearance?.theme ?? DEFAULT_GENERAL_STATE.theme,
      density: data?.appearance?.density ?? DEFAULT_GENERAL_STATE.density,
      motionEnabled: data?.appearance?.motionEnabled ?? DEFAULT_GENERAL_STATE.motionEnabled,
      completionPolicy: data?.notifications?.completionPolicy ?? DEFAULT_GENERAL_STATE.completionPolicy,
      soundEnabled: data?.notifications?.soundEnabled ?? DEFAULT_GENERAL_STATE.soundEnabled,
      enterToSend: data?.input?.enterToSend ?? DEFAULT_GENERAL_STATE.enterToSend,
      longTextSendKey: data?.input?.longTextSendKey ?? DEFAULT_GENERAL_STATE.longTextSendKey,
      preventSleepWhileRunning:
        data?.window?.preventSleepWhileRunning ?? DEFAULT_GENERAL_STATE.preventSleepWhileRunning,
    };
  }

  async function loadSettings(): Promise<void> {
    pageState = "loading";
    loadError = "";

    try {
      const envelope = await bridge.runCommand<SettingsEnvelope>({ command: "settings" });
      applySettingsFile(envelope?.data?.settings);
      warnings = envelope?.warnings ?? [];
      pageState = "loaded";
    } catch (error) {
      loadError = error instanceof Error ? error.message : String(error);
      pageState = "error";
    }
  }

  async function applyPatch(patch: PatchGlobalSettingsRequest): Promise<void> {
    saveState = "saving";
    saveError = "";

    try {
      const nextFile = await bridge.patchGlobalSettings<RendererSettingsFile>(patch);
      applySettingsFile(nextFile);
      warnings = [];
      pageState = "loaded";
    } catch (error) {
      saveError = error instanceof Error ? error.message : String(error);
      await loadSettings();
    } finally {
      saveState = "idle";
    }
  }

  async function updateTheme(nextValue: string): Promise<void> {
    if (nextValue === general.theme) return;
    general.theme = nextValue as SettingsTheme;
    await applyPatch({ appearance: { theme: general.theme } });
  }

  async function updateDensity(nextValue: string): Promise<void> {
    if (nextValue === general.density) return;
    general.density = nextValue as SettingsDensity;
    await applyPatch({ appearance: { density: general.density } });
  }

  async function updateCompletionPolicy(nextValue: string): Promise<void> {
    if (nextValue === general.completionPolicy) return;
    general.completionPolicy = nextValue as SettingsCompletionNotification;
    await applyPatch({ notifications: { completionPolicy: general.completionPolicy } });
  }

  async function updateLongTextSendKey(nextValue: string): Promise<void> {
    if (nextValue === general.longTextSendKey) return;
    general.longTextSendKey = nextValue as SettingsLongTextSendKey;
    await applyPatch({ input: { longTextSendKey: general.longTextSendKey } });
  }

  async function updateMotionEnabled(nextValue: boolean): Promise<void> {
    if (nextValue === general.motionEnabled) return;
    general.motionEnabled = nextValue;
    await applyPatch({ appearance: { motionEnabled: general.motionEnabled } });
  }

  async function updateSoundEnabled(nextValue: boolean): Promise<void> {
    if (nextValue === general.soundEnabled) return;
    general.soundEnabled = nextValue;
    await applyPatch({ notifications: { soundEnabled: general.soundEnabled } });
  }

  async function updateEnterToSend(nextValue: boolean): Promise<void> {
    if (nextValue === general.enterToSend) return;
    general.enterToSend = nextValue;
    await applyPatch({ input: { enterToSend: general.enterToSend } });
  }

  async function updatePreventSleepWhileRunning(nextValue: boolean): Promise<void> {
    if (nextValue === general.preventSleepWhileRunning) return;
    general.preventSleepWhileRunning = nextValue;
    await applyPatch({ window: { preventSleepWhileRunning: general.preventSleepWhileRunning } });
  }

  function formatUpdatedAt(updatedAtMs?: number): string {
    if (!updatedAtMs) {
      return "Not saved yet";
    }
    try {
      return new Date(updatedAtMs).toLocaleString("zh-CN", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return String(updatedAtMs);
    }
  }

  function getSwitchStatus(checked: boolean): string {
    return checked ? "开启" : "关闭";
  }

  onMount(() => {
    void loadSettings();
  });
</script>

<div class="px-6 py-6">
  <div class="w-[488px] space-y-5">
    {#if pageState === "error"}
      <section class="rounded-xl border border-red-200 bg-red-50 px-4 py-3">
        <p class="text-[13px] font-medium text-red-700">设置页加载失败</p>
        <p class="mt-2 text-[12px] leading-5 text-red-600">{loadError}</p>
      </section>
    {:else}
      {#if warnings && warnings.length > 0}
        <section class="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <p class="text-[13px] font-medium text-amber-800">告警</p>
          <div class="mt-3 space-y-2">
            {#each warnings as warning}
              <div class="rounded-lg border border-amber-200/80 bg-white/80 px-4 py-3">
                <p class="text-[12px] font-medium text-amber-900">{warning.message ?? warning.code ?? "settings warning"}</p>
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
          <p class="text-[13px] font-medium text-red-700">最新写入失败</p>
          <p class="mt-2 text-[12px] leading-5 text-red-600">{saveError}</p>
        </section>
      {/if}

      <section class="space-y-[26px]">
        <div class="flex items-center justify-between">
          <p class="text-[13px] leading-5 font-semibold italic text-[#606060]">外观</p>
          {#if pageState === "loading"}
            <span class="text-[11px] leading-4 text-black/40">加载中</span>
          {/if}
        </div>

        <div class="space-y-4">
          <SettingsSelectRow
            label="主题"
            value={general.theme}
            options={[...THEME_OPTIONS]}
            disabled={saveState === "saving" || pageState !== "loaded"}
            ariaLabel="主题"
            onValueChange={(value) => void updateTheme(value)}
          />
          <SettingsSelectRow
            label="密度"
            value={general.density}
            options={[...DENSITY_OPTIONS]}
            disabled={saveState === "saving" || pageState !== "loaded"}
            ariaLabel="密度"
            onValueChange={(value) => void updateDensity(value)}
          />
          <SettingsSwitchRow
            label="动效"
            status={getSwitchStatus(general.motionEnabled)}
            checked={general.motionEnabled}
            disabled={saveState === "saving" || pageState !== "loaded"}
            ariaLabel="动效"
            onCheckedChange={(checked) => void updateMotionEnabled(checked)}
          />
        </div>
      </section>

      <section class="space-y-[26px]">
        <p class="text-[13px] leading-5 font-semibold italic text-[#606060]">通知</p>

        <div class="space-y-4">
          <SettingsSelectRow
            label="完成提醒"
            value={general.completionPolicy}
            options={[...COMPLETION_POLICY_OPTIONS]}
            disabled={saveState === "saving" || pageState !== "loaded"}
            ariaLabel="完成提醒"
            onValueChange={(value) => void updateCompletionPolicy(value)}
          />
          <SettingsSwitchRow
            label="声音提醒"
            status={getSwitchStatus(general.soundEnabled)}
            checked={general.soundEnabled}
            disabled={saveState === "saving" || pageState !== "loaded"}
            ariaLabel="声音提醒"
            onCheckedChange={(checked) => void updateSoundEnabled(checked)}
          />
        </div>
      </section>

      <section class="space-y-[26px]">
        <p class="text-[13px] leading-5 font-semibold italic text-[#606060]">输入与窗口</p>

        <div class="space-y-4">
          <SettingsSwitchRow
            label="Enter 直接发送"
            status={getSwitchStatus(general.enterToSend)}
            checked={general.enterToSend}
            disabled={saveState === "saving" || pageState !== "loaded"}
            ariaLabel="Enter 直接发送"
            onCheckedChange={(checked) => void updateEnterToSend(checked)}
          />
          <SettingsSelectRow
            label="长文本发送方式"
            value={general.longTextSendKey}
            options={[...LONG_TEXT_SEND_KEY_OPTIONS]}
            disabled={saveState === "saving" || pageState !== "loaded"}
            ariaLabel="长文本发送方式"
            onValueChange={(value) => void updateLongTextSendKey(value)}
          />
          <SettingsSwitchRow
            label="运行时防休眠"
            status={getSwitchStatus(general.preventSleepWhileRunning)}
            checked={general.preventSleepWhileRunning}
            disabled={saveState === "saving" || pageState !== "loaded"}
            ariaLabel="运行时防休眠"
            onCheckedChange={(checked) => void updatePreventSleepWhileRunning(checked)}
          />
        </div>
      </section>

      <section class="rounded-xl border border-[#e5e5e7] bg-[#fafafa] px-4 py-3">
        <p class="text-[11px] leading-4 font-medium text-black/40">settings.json</p>
        <p class="mt-2 text-[12px] leading-5 text-black/70">{settingsFile.path ?? "settings.json path unavailable"}</p>
        <p class="mt-2 text-[11px] leading-4 text-black/40">更新于 {formatUpdatedAt(settingsFile.data?.updatedAtMs)}</p>
      </section>
    {/if}
  </div>
</div>
