<script lang="ts">
  import { onMount } from "svelte";
  import { bridge } from "$lib/bridge.js";
  import { Button } from "$lib/components/ui/button/index.js";
  import { Switch } from "$lib/components/ui/switch/index.js";
  import type {
    DiagnosticLike,
    RendererAgentDefaultsData,
    RendererProviderRecord,
    SettingsEnvelope,
  } from "$lib/types.js";

  type PageState = "loading" | "loaded" | "error";
  type SaveState = "idle" | "saving";
  type EditableCapabilityId = "brain" | "vision";

  interface CapabilityCandidateDraft {
    providerId: string;
    modelId: string;
    enabled: boolean;
  }

  interface CapabilityDraftState {
    brain: CapabilityCandidateDraft[];
    vision: CapabilityCandidateDraft[];
  }

  interface CapabilityOption {
    value: string;
    label: string;
    note?: string;
  }

  const EMPTY_DRAFT: CapabilityDraftState = {
    brain: [],
    vision: [],
  };

  let pageState = $state<PageState>("loading");
  let saveState = $state<SaveState>("idle");
  let loadError = $state("");
  let saveError = $state("");
  let warnings = $state<DiagnosticLike[]>([]);
  let providers = $state<Record<string, RendererProviderRecord>>({});
  let draft = $state<CapabilityDraftState>(structuredClone(EMPTY_DRAFT));
  let persisted = $state("");

  const dirty = $derived(JSON.stringify(draft) !== persisted);

  function cloneDraft(value: CapabilityDraftState): CapabilityDraftState {
    return {
      brain: value.brain.map((candidate) => ({ ...candidate })),
      vision: value.vision.map((candidate) => ({ ...candidate })),
    };
  }

  function normalizeCandidates(
    value: RendererAgentDefaultsData["capabilities"] extends infer T ? T : never,
    capabilityId: EditableCapabilityId,
  ): CapabilityCandidateDraft[] {
    const candidates = value?.[capabilityId]?.candidates ?? [];
    return candidates.map((candidate) => ({
      providerId: candidate.providerId ?? "",
      modelId: candidate.modelId ?? "",
      enabled: candidate.enabled !== false,
    }));
  }

  function applyEnvelope(envelope?: SettingsEnvelope | null): void {
    warnings = envelope?.warnings ?? [];
    providers = envelope?.data?.providers?.data?.providers ?? {};
    draft = {
      brain: normalizeCandidates(envelope?.data?.agentDefaults?.data?.capabilities, "brain"),
      vision: normalizeCandidates(envelope?.data?.agentDefaults?.data?.capabilities, "vision"),
    };
    persisted = JSON.stringify(draft);
  }

  async function loadPage(): Promise<void> {
    pageState = "loading";
    loadError = "";

    try {
      const envelope = await bridge.runCommand<SettingsEnvelope>({ command: "settings" });
      applyEnvelope(envelope);
      pageState = "loaded";
    } catch (error) {
      loadError = error instanceof Error ? error.message : String(error);
      pageState = "error";
    }
  }

  function buildProviderOptions(capabilityId: EditableCapabilityId): CapabilityOption[] {
    return Object.values(providers)
      .filter((provider) => provider.enabled !== false)
      .filter((provider) => capabilityId !== "vision" || provider.protocol === "openai-compatible")
      .map((provider) => ({
        value: provider.id ?? "",
        label: provider.name ?? provider.id ?? "",
        note: provider.kind === "local" ? "本地" : "API",
      }))
      .filter((option) => option.value);
  }

  function buildModelOptions(capabilityId: EditableCapabilityId, providerId: string): CapabilityOption[] {
    const provider = providers[providerId];
    if (!provider?.models) {
      return [];
    }
    return Object.values(provider.models)
      .filter((model) => model.enabled !== false)
      .map((model) => ({
        value: model.id ?? "",
        label: model.name ?? model.id ?? "",
        note: capabilityId === "vision" ? provider.name : undefined,
      }))
      .filter((option) => option.value);
  }

  function createEmptyCandidate(capabilityId: EditableCapabilityId): CapabilityCandidateDraft {
    const providerId = buildProviderOptions(capabilityId)[0]?.value ?? "";
    const modelId = buildModelOptions(capabilityId, providerId)[0]?.value ?? "";
    return {
      providerId,
      modelId,
      enabled: true,
    };
  }

  function updateCandidate(
    capabilityId: EditableCapabilityId,
    index: number,
    mutate: (candidate: CapabilityCandidateDraft) => CapabilityCandidateDraft,
  ): void {
    const nextDraft = cloneDraft(draft);
    nextDraft[capabilityId][index] = mutate(nextDraft[capabilityId][index]);
    draft = nextDraft;
  }

  function addCandidate(capabilityId: EditableCapabilityId): void {
    const nextDraft = cloneDraft(draft);
    nextDraft[capabilityId].push(createEmptyCandidate(capabilityId));
    draft = nextDraft;
  }

  function removeCandidate(capabilityId: EditableCapabilityId, index: number): void {
    const nextDraft = cloneDraft(draft);
    nextDraft[capabilityId].splice(index, 1);
    draft = nextDraft;
  }

  function moveCandidate(capabilityId: EditableCapabilityId, index: number, direction: -1 | 1): void {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= draft[capabilityId].length) {
      return;
    }
    const nextDraft = cloneDraft(draft);
    const [item] = nextDraft[capabilityId].splice(index, 1);
    nextDraft[capabilityId].splice(nextIndex, 0, item);
    draft = nextDraft;
  }

  async function savePreferences(): Promise<void> {
    saveState = "saving";
    saveError = "";
    try {
      await bridge.patchSettingsCapabilityPreferences({
        capabilities: {
          brain: { candidates: draft.brain },
          vision: { candidates: draft.vision },
        },
      });
      await loadPage();
    } catch (error) {
      saveError = error instanceof Error ? error.message : String(error);
    } finally {
      saveState = "idle";
    }
  }

  onMount(() => {
    void loadPage();
  });
</script>

<div class="px-6 py-6">
  <div class="w-[860px] space-y-5">
    {#if pageState === "error"}
      <section class="rounded-xl border border-red-200 bg-red-50 px-4 py-3">
        <p class="text-[13px] font-medium text-red-700">能力偏好加载失败</p>
        <p class="mt-2 text-[12px] leading-5 text-red-600">{loadError}</p>
      </section>
    {:else}
      {#if warnings.length > 0}
        <section class="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <p class="text-[13px] font-medium text-amber-800">告警</p>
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
          <p class="text-[13px] font-medium text-red-700">保存失败</p>
          <p class="mt-2 text-[12px] leading-5 text-red-600">{saveError}</p>
        </section>
      {/if}

      <section class="space-y-4">
        <div class="flex items-center justify-between gap-4">
          <div class="space-y-1">
            <p class="text-[13px] font-semibold">能力偏好</p>
            <p class="text-[11px] leading-4 text-black/45">表达每种能力优先用谁，不混 key 和体检。</p>
          </div>
          <Button
            variant="outline"
            size="sm"
            class="h-8 rounded-[9px] border-[#1f2937] bg-[#1f2937] text-white hover:bg-[#27282c]"
            disabled={!dirty || saveState === "saving"}
            onclick={() => void savePreferences()}
          >
            {saveState === "saving" ? "保存中" : "保存"}
          </Button>
        </div>

        {#each [
          { id: "brain", title: "大脑模型", description: "聊天时按顺序尝试候选链。" },
          { id: "vision", title: "视觉模型", description: "看图时按顺序尝试候选链。" },
        ] as capability}
          <section class="rounded-[14px] border border-[#e5e5e7] bg-white">
            <div class="flex items-center justify-between border-b border-[#ececef] px-4 py-3">
              <div class="space-y-1">
                <p class="text-[13px] font-semibold text-[#111111]">{capability.title}</p>
                <p class="text-[11px] leading-4 text-black/45">{capability.description}</p>
              </div>
              <Button
                variant="outline"
                size="sm"
                class="h-7 rounded-[8px] border-[#d7d8dc] bg-white px-3 text-[12px] text-[#111111]"
                onclick={() => addCandidate(capability.id as EditableCapabilityId)}
              >
                添加候选
              </Button>
            </div>

            {#if draft[capability.id as EditableCapabilityId].length === 0}
              <div class="px-4 py-6 text-[12px] text-black/45">还没有候选。先选 provider，再选模型。</div>
            {:else}
              <div class="divide-y divide-[#ececef]">
                {#each draft[capability.id as EditableCapabilityId] as candidate, index}
                  {@const modelOptions = buildModelOptions(capability.id as EditableCapabilityId, candidate.providerId)}
                  <div class="grid grid-cols-[28px_minmax(0,1fr)_minmax(0,1fr)_74px_176px] items-center gap-3 px-4 py-3">
                    <div class="text-[11px] font-semibold text-black/35">{index + 1}</div>

                    <label class="space-y-1">
                      <span class="text-[10px] font-medium tracking-[0.14em] text-black/35 uppercase">Provider</span>
                      <select
                        class="h-9 w-full rounded-[10px] border border-[#d7d8dc] bg-white px-3 text-[12px] font-medium text-[#111111] outline-none"
                        value={candidate.providerId}
                        onchange={(event) => {
                          const providerId = (event.currentTarget as HTMLSelectElement).value;
                          const modelId = buildModelOptions(capability.id as EditableCapabilityId, providerId)[0]?.value ?? "";
                          updateCandidate(capability.id as EditableCapabilityId, index, () => ({
                            providerId,
                            modelId,
                            enabled: candidate.enabled,
                          }));
                        }}
                      >
                        {#each buildProviderOptions(capability.id as EditableCapabilityId) as option}
                          <option value={option.value}>{option.label}</option>
                        {/each}
                      </select>
                    </label>

                    <label class="space-y-1">
                      <span class="text-[10px] font-medium tracking-[0.14em] text-black/35 uppercase">Model</span>
                      <select
                        class="h-9 w-full rounded-[10px] border border-[#d7d8dc] bg-white px-3 text-[12px] font-medium text-[#111111] outline-none"
                        value={candidate.modelId}
                        disabled={modelOptions.length === 0}
                        onchange={(event) => {
                          const modelId = (event.currentTarget as HTMLSelectElement).value;
                          updateCandidate(capability.id as EditableCapabilityId, index, (current) => ({
                            ...current,
                            modelId,
                          }));
                        }}
                      >
                        {#if modelOptions.length === 0}
                          <option value="">还没有模型</option>
                        {:else}
                          {#each modelOptions as option}
                            <option value={option.value}>{option.label}</option>
                          {/each}
                        {/if}
                      </select>
                      {#if modelOptions.length === 0}
                        <p class="text-[11px] leading-4 text-black/45">当前 provider 还没有模型。先回 provider 页获取模型或手动补齐。</p>
                      {/if}
                    </label>

                    <div class="flex items-center gap-2 pt-5">
                      <Switch
                        checked={candidate.enabled}
                        onCheckedChange={(checked) => {
                          updateCandidate(capability.id as EditableCapabilityId, index, (current) => ({
                            ...current,
                            enabled: checked,
                          }));
                        }}
                      />
                      <span class="text-[11px] text-black/45">{candidate.enabled ? "启用" : "关闭"}</span>
                    </div>

                    <div class="flex items-center justify-end gap-2 pt-5">
                      <Button
                        variant="outline"
                        size="sm"
                        class="h-7 rounded-[8px] border-[#d7d8dc] bg-white px-2 text-[11px] text-[#111111]"
                        disabled={index === 0}
                        onclick={() => moveCandidate(capability.id as EditableCapabilityId, index, -1)}
                      >
                        上移
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        class="h-7 rounded-[8px] border-[#d7d8dc] bg-white px-2 text-[11px] text-[#111111]"
                        disabled={index === draft[capability.id as EditableCapabilityId].length - 1}
                        onclick={() => moveCandidate(capability.id as EditableCapabilityId, index, 1)}
                      >
                        下移
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        class="h-7 rounded-[8px] border-[#f0d4d4] bg-white px-2 text-[11px] text-[#c05353]"
                        onclick={() => removeCandidate(capability.id as EditableCapabilityId, index)}
                      >
                        删除
                      </Button>
                    </div>
                  </div>
                {/each}
              </div>
            {/if}
          </section>
        {/each}

        {#each [
          { id: "tts", title: "语音输出" },
          { id: "asr", title: "听觉识别" },
        ] as capability}
          <section class="rounded-[14px] border border-dashed border-[#d9dade] bg-[#fafafa] px-4 py-4">
            <div class="space-y-1">
              <p class="text-[13px] font-semibold text-[#111111]">{capability.title}</p>
              <p class="text-[12px] leading-5 text-black/45">暂未接入 provider 主链</p>
            </div>
          </section>
        {/each}
      </section>
    {/if}
  </div>
</div>
