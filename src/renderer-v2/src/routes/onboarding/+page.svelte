<script lang="ts">
  import { onMount } from "svelte";
  import { bridge, type PatchSettingsProvidersRequest } from "$lib/bridge.js";
  import SettingsProvidersEditor from "$lib/components/settings/settings-providers-editor.svelte";
  import { Button } from "$lib/components/ui/button/index.js";
  import { Separator } from "$lib/components/ui/separator/index.js";
  import { syncRendererLanguage, t } from "$lib/i18n.svelte.js";
  import type {
    DiagnosticLike,
    RendererProviderRecord,
    SettingsEnvelope,
    WorkspaceTreeEnvelope,
  } from "$lib/types.js";

  type LoadState = "loading" | "loaded" | "error";
  type Step = "workspace" | "provider" | "test" | "ready";
  type ProviderKind = "api" | "local";

  interface ProviderProbeResult {
    providerId: string;
    kind: ProviderKind;
    status: "ok" | "error";
    message: string;
    latencyMs: number;
    checkedAtMs: number;
    modelCount: number;
    suggestedTextModel?: string;
    models: Array<{
      id: string;
      label: string;
    }>;
  }

  let loadState = $state<LoadState>("loading");
  let currentStep = $state<Step>("workspace");
  let loadError = $state("");
  let saveError = $state("");
  let testError = $state("");
  let testMessage = $state("");
  let warnings = $state<DiagnosticLike[]>([]);
  let setupData = $state<SettingsEnvelope["data"]>({});
  const workspaceRootInputId = "onboarding-workspace-root";
  let workspaceRootDraft = $state("");
  let providerKind = $state<ProviderKind>("api");
  let selectedProviderId = $state("");
  let savingWorkspaceRoot = $state(false);
  let bindingProvider = $state(false);
  let probingProvider = $state(false);

  function providerOptions(kind: ProviderKind): RendererProviderRecord[] {
    return Object.values(setupData?.providers?.data?.providers ?? {})
      .filter((provider): provider is RendererProviderRecord => provider.kind === kind)
      .sort((left, right) => {
        const leftName = left.name ?? left.id ?? "";
        const rightName = right.name ?? right.id ?? "";
        return leftName.localeCompare(rightName, "zh-CN");
      });
  }

  function selectedProviderRecord(): RendererProviderRecord | undefined {
    return providerOptions(providerKind).find((provider) => provider.id === selectedProviderId);
  }

  function resolveDefaultWorkspaceDir(): string {
    return setupData?.runtimeGlobal?.data?.workspace?.defaultDir?.trim() || "default";
  }

  function applySetupEnvelope(envelope: SettingsEnvelope): void {
    setupData = envelope?.data ?? {};
    warnings = envelope?.warnings ?? [];
    syncRendererLanguage(envelope?.data?.settings?.data?.language);

    const explicitWorkspaceRoot = envelope?.data?.runtimeGlobal?.data?.workspace?.root?.trim() ?? "";
    const defaultWorkspaceRoot = envelope?.data?.defaultWorkspaceRoot?.trim() ?? "";
    workspaceRootDraft = explicitWorkspaceRoot || defaultWorkspaceRoot;

    const nextLane = envelope?.data?.agentDefaults?.data?.activeLane === "local" ? "local" : "api";
    providerKind = nextLane;
    selectedProviderId = nextLane === "local"
      ? envelope?.data?.agentDefaults?.data?.defaults?.local?.provider?.trim() ?? ""
      : envelope?.data?.agentDefaults?.data?.defaults?.api?.provider?.trim() ?? "";

    if (!explicitWorkspaceRoot) {
      currentStep = "workspace";
      return;
    }
    if (!selectedProviderId) {
      currentStep = "provider";
      return;
    }
    if (currentStep === "workspace" || currentStep === "provider") {
      currentStep = "test";
    }
  }

  async function loadSetup(): Promise<void> {
    loadState = "loading";
    loadError = "";

    try {
      const envelope = await bridge.runCommand<SettingsEnvelope>({ command: "settings" });
      applySetupEnvelope(envelope);
      loadState = "loaded";
    } catch (error) {
      loadError = error instanceof Error ? error.message : String(error);
      loadState = "error";
    }
  }

  async function saveWorkspaceRoot(): Promise<void> {
    savingWorkspaceRoot = true;
    saveError = "";

    try {
      await bridge.patchRuntimeGlobalWorkspace({
        workspaceRoot: workspaceRootDraft,
      });
      await loadSetup();
      currentStep = "provider";
    } catch (error) {
      saveError = error instanceof Error ? error.message : String(error);
    } finally {
      savingWorkspaceRoot = false;
    }
  }

  async function bindCurrentProvider(): Promise<void> {
    if (!selectedProviderId) {
      return;
    }

    bindingProvider = true;
    saveError = "";

    try {
      await bridge.patchSettingsProviders({
        defaults: providerKind === "api"
          ? { api: { provider: selectedProviderId } }
          : { local: { provider: selectedProviderId } },
      });
      await loadSetup();
      currentStep = "test";
    } catch (error) {
      saveError = error instanceof Error ? error.message : String(error);
    } finally {
      bindingProvider = false;
    }
  }

  function buildProviderPatch(provider: RendererProviderRecord): NonNullable<PatchSettingsProvidersRequest["provider"]> {
    return {
      id: provider.id,
      name: provider.name,
      kind: provider.kind as ProviderKind,
      protocol: provider.protocol,
      baseUrl: provider.baseUrl,
      apiKeys: (provider.apiKeys ?? []).map((entry) => ({
        id: entry.id ?? "",
        label: entry.label,
        apiKey: entry.apiKey,
        enabled: entry.enabled !== false,
      })),
      enabled: provider.enabled !== false,
      fallbackTextModel: provider.fallbackTextModel,
      models: Object.values(provider.models ?? {}).map((model) => ({
        id: model.id ?? "",
        name: model.name,
        enabled: model.enabled !== false,
        discovered: model.discovered === true,
      })),
    };
  }

  async function ensureDefaultWorkspace(): Promise<void> {
    const workspaceTree = await bridge.runCommand<WorkspaceTreeEnvelope>({
      command: "workspace-tree",
    });
    const defaultWorkspaceDir = resolveDefaultWorkspaceDir();
    const hasDefaultWorkspace = (workspaceTree?.data?.workspaces ?? [])
      .some((workspace) => workspace.name === defaultWorkspaceDir);

    if (hasDefaultWorkspace) {
      return;
    }

    await bridge.createWorkspace({
      workspaceRoot: workspaceRootDraft.trim(),
      name: defaultWorkspaceDir,
    });
  }

  async function runProviderProbe(): Promise<void> {
    const provider = selectedProviderRecord();
    if (!provider?.id) {
      testError = t("onboarding.provider.none");
      return;
    }

    probingProvider = true;
    testError = "";
    testMessage = "";

    try {
      const result = await bridge.probeSettingsProvider<ProviderProbeResult>({
        providerId: provider.id,
        provider: buildProviderPatch(provider),
        persistModels: true,
      });

      if (result.status !== "ok") {
        testError = result.message || t("onboarding.error.test");
        return;
      }

      await loadSetup();
      await ensureDefaultWorkspace();
      testMessage = result.suggestedTextModel
        ? `${t("onboarding.test.success")} ${result.suggestedTextModel}`
        : t("onboarding.test.success");
      currentStep = "ready";
    } catch (error) {
      testError = error instanceof Error ? error.message : String(error);
    } finally {
      probingProvider = false;
    }
  }

  function enterWorkbench(): void {
    window.location.hash = "/";
  }

  function handleProviderStateChange(): void {
    void loadSetup();
  }

  onMount(() => {
    syncRendererLanguage();
    void loadSetup();
  });
</script>

<svelte:head>
  <title>{t("onboarding.title")} · Agata</title>
</svelte:head>

<div class="min-h-screen bg-[#f6f7f8] px-6 py-8 text-[#111111]">
  <div class="mx-auto max-w-[1180px] space-y-6">
    <section class="rounded-[18px] border border-[#e2e4e8] bg-white px-6 py-5">
      <div class="space-y-2">
        <p class="text-[18px] font-semibold tracking-[-0.02em]">{t("onboarding.title")}</p>
        <p class="max-w-[760px] text-[13px] leading-5 text-black/55">{t("onboarding.summary")}</p>
      </div>

      <div class="mt-5 grid grid-cols-4 gap-3">
        <div class="rounded-[12px] border px-3 py-3 {currentStep === 'workspace' ? 'border-[#1f2937] bg-[#f3f4f6]' : 'border-[#e2e4e8] bg-white'}">
          <p class="text-[11px] font-medium text-black/45">{t("onboarding.step.workspace")}</p>
        </div>
        <div class="rounded-[12px] border px-3 py-3 {currentStep === 'provider' ? 'border-[#1f2937] bg-[#f3f4f6]' : 'border-[#e2e4e8] bg-white'}">
          <p class="text-[11px] font-medium text-black/45">{t("onboarding.step.provider")}</p>
        </div>
        <div class="rounded-[12px] border px-3 py-3 {currentStep === 'test' ? 'border-[#1f2937] bg-[#f3f4f6]' : 'border-[#e2e4e8] bg-white'}">
          <p class="text-[11px] font-medium text-black/45">{t("onboarding.step.test")}</p>
        </div>
        <div class="rounded-[12px] border px-3 py-3 {currentStep === 'ready' ? 'border-[#1f2937] bg-[#f3f4f6]' : 'border-[#e2e4e8] bg-white'}">
          <p class="text-[11px] font-medium text-black/45">{t("onboarding.step.ready")}</p>
        </div>
      </div>
    </section>

    {#if loadState === "error"}
      <section class="rounded-xl border border-red-200 bg-red-50 px-4 py-3">
        <p class="text-[13px] font-medium text-red-700">{t("onboarding.error.load")}</p>
        <p class="mt-2 text-[12px] leading-5 text-red-600">{loadError}</p>
      </section>
    {:else}
      {#if warnings.length > 0}
        <section class="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <p class="text-[13px] font-medium text-amber-800">Warnings</p>
          <div class="mt-3 space-y-2">
            {#each warnings as warning}
              <div class="rounded-lg border border-amber-200/80 bg-white/80 px-4 py-3">
                <p class="text-[12px] font-medium text-amber-900">{warning.message ?? warning.code ?? "warning"}</p>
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
          <p class="text-[13px] font-medium text-red-700">{t("onboarding.error.save")}</p>
          <p class="mt-2 text-[12px] leading-5 text-red-600">{saveError}</p>
        </section>
      {/if}

      {#if testError}
        <section class="rounded-xl border border-red-200 bg-red-50 px-4 py-3">
          <p class="text-[13px] font-medium text-red-700">{t("onboarding.error.test")}</p>
          <p class="mt-2 text-[12px] leading-5 text-red-600">{testError}</p>
        </section>
      {/if}

      {#if testMessage}
        <section class="rounded-xl border border-[#cfe9dc] bg-[#eef9f2] px-4 py-3">
          <p class="text-[13px] font-medium text-[#157347]">{testMessage}</p>
        </section>
      {/if}

      <section class="rounded-[18px] border border-[#e2e4e8] bg-white px-6 py-6">
        <div class="space-y-3">
          <p class="text-[15px] font-semibold">{t("onboarding.workspace.title")}</p>
          <p class="text-[13px] leading-5 text-black/55">{t("onboarding.workspace.summary")}</p>
        </div>

        <div class="mt-5 space-y-3">
          <label for={workspaceRootInputId} class="block text-[11px] font-medium text-black/40">{t("onboarding.workspace.label")}</label>
          <input
            id={workspaceRootInputId}
            bind:value={workspaceRootDraft}
            class="h-11 w-full rounded-[12px] border border-[#d7d8dc] bg-white px-4 text-[13px] font-medium text-[#111111] outline-none focus:border-[#1f2937]"
            placeholder={setupData?.defaultWorkspaceRoot ?? ""}
          />
          <div class="flex justify-end">
            <Button
              variant="outline"
              size="sm"
              class="h-9 rounded-[10px] border-[#1f2937] bg-[#1f2937] px-4 text-white hover:bg-[#27282c]"
              disabled={savingWorkspaceRoot || !workspaceRootDraft.trim()}
              onclick={() => void saveWorkspaceRoot()}
            >
              {savingWorkspaceRoot ? "..." : t("onboarding.workspace.save")}
            </Button>
          </div>
        </div>
      </section>

      <section class="rounded-[18px] border border-[#e2e4e8] bg-white px-6 py-6">
        <div class="space-y-3">
          <p class="text-[15px] font-semibold">{t("onboarding.provider.title")}</p>
          <p class="text-[13px] leading-5 text-black/55">{t("onboarding.provider.summary")}</p>
        </div>

        <div class="mt-5 flex items-center gap-2">
          <button
            class="rounded-[10px] border px-4 py-2 text-[13px] font-semibold {providerKind === 'api' ? 'border-[#1f2937] bg-[#1f2937] text-white' : 'border-[#d7d8dc] bg-white text-black/70'}"
            onclick={() => {
              providerKind = "api";
              selectedProviderId = setupData?.agentDefaults?.data?.defaults?.api?.provider?.trim() ?? "";
            }}
          >
            {t("onboarding.provider.kind.api")}
          </button>
          <button
            class="rounded-[10px] border px-4 py-2 text-[13px] font-semibold {providerKind === 'local' ? 'border-[#1f2937] bg-[#1f2937] text-white' : 'border-[#d7d8dc] bg-white text-black/70'}"
            onclick={() => {
              providerKind = "local";
              selectedProviderId = setupData?.agentDefaults?.data?.defaults?.local?.provider?.trim() ?? "";
            }}
          >
            {t("onboarding.provider.kind.local")}
          </button>
        </div>

        <div class="mt-5 rounded-[16px] border border-[#e2e4e8] bg-[#fafafb] p-4">
          <SettingsProvidersEditor kind={providerKind} onStateChange={handleProviderStateChange} />
        </div>

        <Separator class="my-5 bg-[#e5e5e7]" />

        <div class="space-y-3">
          <p class="text-[11px] font-medium text-black/40">{t("onboarding.provider.current")}</p>
          {#if providerOptions(providerKind).length === 0}
            <p class="text-[13px] text-black/55">{t("onboarding.provider.none")}</p>
          {:else}
            <div class="grid grid-cols-1 gap-2">
              {#each providerOptions(providerKind) as provider (provider.id)}
                <button
                  class="flex items-center justify-between rounded-[12px] border px-4 py-3 text-left {selectedProviderId === provider.id ? 'border-[#1f2937] bg-[#f3f4f6]' : 'border-[#e2e4e8] bg-white'}"
                  onclick={() => {
                    selectedProviderId = provider.id ?? "";
                  }}
                >
                  <span class="text-[13px] font-semibold text-[#111111]">{provider.name ?? provider.id}</span>
                  <span class="text-[11px] text-black/45">{provider.id}</span>
                </button>
              {/each}
            </div>
          {/if}

          <div class="flex justify-end">
            <Button
              variant="outline"
              size="sm"
              class="h-9 rounded-[10px] border-[#1f2937] bg-[#1f2937] px-4 text-white hover:bg-[#27282c]"
              disabled={bindingProvider || !selectedProviderId}
              onclick={() => void bindCurrentProvider()}
            >
              {bindingProvider ? "..." : t("onboarding.provider.bind")}
            </Button>
          </div>
        </div>
      </section>

      <section class="rounded-[18px] border border-[#e2e4e8] bg-white px-6 py-6">
        <div class="space-y-3">
          <p class="text-[15px] font-semibold">{t("onboarding.test.title")}</p>
          <p class="text-[13px] leading-5 text-black/55">{t("onboarding.test.summary")}</p>
        </div>

        <div class="mt-5 flex justify-end">
          <Button
            variant="outline"
            size="sm"
            class="h-9 rounded-[10px] border-[#1f2937] bg-[#1f2937] px-4 text-white hover:bg-[#27282c]"
            disabled={probingProvider || !selectedProviderId}
            onclick={() => void runProviderProbe()}
          >
            {probingProvider ? t("onboarding.test.running") : t("onboarding.test.run")}
          </Button>
        </div>
      </section>

      <section class="rounded-[18px] border border-[#e2e4e8] bg-white px-6 py-6">
        <div class="space-y-3">
          <p class="text-[15px] font-semibold">{t("onboarding.ready.title")}</p>
          <p class="text-[13px] leading-5 text-black/55">{t("onboarding.ready.summary")}</p>
        </div>

        <div class="mt-5 flex justify-end">
          <Button
            variant="outline"
            size="sm"
            class="h-9 rounded-[10px] border-[#1f2937] bg-[#1f2937] px-4 text-white hover:bg-[#27282c]"
            disabled={currentStep !== "ready"}
            onclick={enterWorkbench}
          >
            {t("onboarding.ready.enter")}
          </Button>
        </div>
      </section>
    {/if}
  </div>
</div>
