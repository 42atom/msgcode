<script lang="ts">
  import { onMount } from "svelte";
  import { bridge, type PatchGlobalSettingsRequest } from "$lib/bridge.js";
  import SettingsSelectRow from "$lib/components/settings/settings-select-row.svelte";
  import SettingsSwitchRow from "$lib/components/settings/settings-switch-row.svelte";
  import {
    currentRendererLanguage,
    rendererLocaleTag,
    syncRendererLanguage,
    t,
  } from "$lib/i18n.svelte.js";
  import type {
    RendererSettingsFile,
    SettingsCompletionNotification,
    SettingsDensity,
    SettingsEnvelope,
    SettingsLanguage,
    SettingsLongTextSendKey,
    SettingsTheme,
  } from "$lib/types.js";

  type PageState = "loading" | "loaded" | "error";
  type SaveState = "idle" | "saving";

  interface GeneralSettingsFormState {
    language: SettingsLanguage;
    theme: SettingsTheme;
    density: SettingsDensity;
    motionEnabled: boolean;
    completionPolicy: SettingsCompletionNotification;
    soundEnabled: boolean;
    enterToSend: boolean;
    longTextSendKey: SettingsLongTextSendKey;
    preventSleepWhileRunning: boolean;
  }

  const DEFAULT_GENERAL_STATE: GeneralSettingsFormState = {
    language: "en",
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
    syncRendererLanguage(data?.language);
    general = {
      language: data?.language ?? currentRendererLanguage(),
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

  function languageOptions() {
    return [
      { value: "zh", label: t("settings.option.language.zh") },
      { value: "en", label: t("settings.option.language.en") },
    ] as const;
  }

  function themeOptions() {
    return [
      { value: "system", label: t("settings.option.theme.system") },
      { value: "light", label: t("settings.option.theme.light") },
      { value: "dark", label: t("settings.option.theme.dark") },
    ] as const;
  }

  function densityOptions() {
    return [
      { value: "standard", label: t("settings.option.density.standard") },
      { value: "compact", label: t("settings.option.density.compact") },
    ] as const;
  }

  function completionPolicyOptions() {
    return [
      { value: "always", label: t("settings.option.notification.always") },
      { value: "unfocused-only", label: t("settings.option.notification.unfocused-only") },
      { value: "off", label: t("settings.option.notification.off") },
    ] as const;
  }

  function longTextSendKeyOptions() {
    return [
      { value: "cmd-enter", label: t("settings.option.longTextSendKey.cmd-enter") },
      { value: "enter", label: t("settings.option.longTextSendKey.enter") },
    ] as const;
  }

  async function updateLanguage(nextValue: string): Promise<void> {
    if (nextValue === general.language) return;
    general.language = nextValue as SettingsLanguage;
    syncRendererLanguage(general.language);
    await applyPatch({ language: general.language });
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
      return t("settings.file.notSaved");
    }
    try {
      return new Date(updatedAtMs).toLocaleString(rendererLocaleTag(), {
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
    return checked ? t("settings.status.on") : t("settings.status.off");
  }

  onMount(() => {
    syncRendererLanguage();
    void loadSettings();
  });
</script>

<div class="px-6 py-6">
  <div class="w-[488px] space-y-5">
    {#if pageState === "error"}
      <section class="rounded-xl border border-red-200 bg-red-50 px-4 py-3">
        <p class="text-[13px] font-medium text-red-700">{t("settings.error.load")}</p>
        <p class="mt-2 text-[12px] leading-5 text-red-600">{loadError}</p>
      </section>
    {:else}
      {#if warnings && warnings.length > 0}
        <section class="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <p class="text-[13px] font-medium text-amber-800">{t("settings.warning.title")}</p>
          <div class="mt-3 space-y-2">
            {#each warnings as warning}
              <div class="rounded-lg border border-amber-200/80 bg-white/80 px-4 py-3">
                <p class="text-[12px] font-medium text-amber-900">{warning.message ?? warning.code ?? t("settings.warning.fallback")}</p>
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
          <p class="text-[13px] font-medium text-red-700">{t("settings.error.save")}</p>
          <p class="mt-2 text-[12px] leading-5 text-red-600">{saveError}</p>
        </section>
      {/if}

      <section class="space-y-[26px]">
        <div class="flex items-center justify-between">
          <p class="text-[13px] leading-5 font-semibold italic text-[#606060]">{t("settings.section.appearance")}</p>
          {#if pageState === "loading"}
            <span class="text-[11px] leading-4 text-black/40">{t("settings.loading")}</span>
          {/if}
        </div>

        <div class="space-y-4">
          <SettingsSelectRow
            label={t("settings.field.language")}
            value={general.language}
            options={[...languageOptions()]}
            disabled={saveState === "saving" || pageState !== "loaded"}
            ariaLabel={t("settings.field.language")}
            onValueChange={(value) => void updateLanguage(value)}
          />
          <SettingsSelectRow
            label={t("settings.field.theme")}
            value={general.theme}
            options={[...themeOptions()]}
            disabled={saveState === "saving" || pageState !== "loaded"}
            ariaLabel={t("settings.field.theme")}
            onValueChange={(value) => void updateTheme(value)}
          />
          <SettingsSelectRow
            label={t("settings.field.density")}
            value={general.density}
            options={[...densityOptions()]}
            disabled={saveState === "saving" || pageState !== "loaded"}
            ariaLabel={t("settings.field.density")}
            onValueChange={(value) => void updateDensity(value)}
          />
          <SettingsSwitchRow
            label={t("settings.field.motion")}
            status={getSwitchStatus(general.motionEnabled)}
            checked={general.motionEnabled}
            disabled={saveState === "saving" || pageState !== "loaded"}
            ariaLabel={t("settings.field.motion")}
            onCheckedChange={(checked) => void updateMotionEnabled(checked)}
          />
        </div>
      </section>

      <section class="space-y-[26px]">
        <p class="text-[13px] leading-5 font-semibold italic text-[#606060]">{t("settings.section.notifications")}</p>

        <div class="space-y-4">
          <SettingsSelectRow
            label={t("settings.field.completionPolicy")}
            value={general.completionPolicy}
            options={[...completionPolicyOptions()]}
            disabled={saveState === "saving" || pageState !== "loaded"}
            ariaLabel={t("settings.field.completionPolicy")}
            onValueChange={(value) => void updateCompletionPolicy(value)}
          />
          <SettingsSwitchRow
            label={t("settings.field.sound")}
            status={getSwitchStatus(general.soundEnabled)}
            checked={general.soundEnabled}
            disabled={saveState === "saving" || pageState !== "loaded"}
            ariaLabel={t("settings.field.sound")}
            onCheckedChange={(checked) => void updateSoundEnabled(checked)}
          />
        </div>
      </section>

      <section class="space-y-[26px]">
        <p class="text-[13px] leading-5 font-semibold italic text-[#606060]">{t("settings.section.inputWindow")}</p>

        <div class="space-y-4">
          <SettingsSwitchRow
            label={t("settings.field.enterToSend")}
            status={getSwitchStatus(general.enterToSend)}
            checked={general.enterToSend}
            disabled={saveState === "saving" || pageState !== "loaded"}
            ariaLabel={t("settings.field.enterToSend")}
            onCheckedChange={(checked) => void updateEnterToSend(checked)}
          />
          <SettingsSelectRow
            label={t("settings.field.longTextSendKey")}
            value={general.longTextSendKey}
            options={[...longTextSendKeyOptions()]}
            disabled={saveState === "saving" || pageState !== "loaded"}
            ariaLabel={t("settings.field.longTextSendKey")}
            onValueChange={(value) => void updateLongTextSendKey(value)}
          />
          <SettingsSwitchRow
            label={t("settings.field.preventSleep")}
            status={getSwitchStatus(general.preventSleepWhileRunning)}
            checked={general.preventSleepWhileRunning}
            disabled={saveState === "saving" || pageState !== "loaded"}
            ariaLabel={t("settings.field.preventSleep")}
            onCheckedChange={(checked) => void updatePreventSleepWhileRunning(checked)}
          />
        </div>
      </section>

      <section class="rounded-xl border border-[#e5e5e7] bg-[#fafafa] px-4 py-3">
        <p class="text-[11px] leading-4 font-medium text-black/40">{t("settings.file.label")}</p>
        <p class="mt-2 text-[12px] leading-5 text-black/70">{settingsFile.path ?? t("settings.file.pathUnavailable")}</p>
        <p class="mt-2 text-[11px] leading-4 text-black/40">{t("settings.file.updatedAt", { value: formatUpdatedAt(settingsFile.data?.updatedAtMs) })}</p>
      </section>
    {/if}
  </div>
</div>
