<script lang="ts">
  import { onMount, tick } from "svelte";
  import { Dialog, Popover } from "bits-ui";
  import { bridge, type PatchSettingsProvidersRequest } from "$lib/bridge.js";
  import { Button } from "$lib/components/ui/button/index.js";
  import { Separator } from "$lib/components/ui/separator/index.js";
  import { Switch } from "$lib/components/ui/switch/index.js";
  import SettingsSelectionList from "$lib/components/settings/settings-selection-list.svelte";
  import aiLineIcon from "$lib/assets/icons/ai-line.svg";
  import brainLineIcon from "$lib/assets/icons/brain-line.svg";
  import dockerModelIcon from "$lib/assets/icons/docker-model.svg";
  import editLineIcon from "$lib/assets/icons/edit-line.svg";
  import eyeLineIcon from "$lib/assets/icons/eye-line.svg";
  import eyeOffLineIcon from "$lib/assets/icons/eye-off-line.svg";
  import flashLineIcon from "$lib/assets/icons/flash-line.svg";
  import linkLineIcon from "$lib/assets/icons/link-line.svg";
  import newCommonIcon from "$lib/assets/icons/new-common.svg";
  import searchLineIcon from "$lib/assets/icons/search-line.svg";
  import trashLineIcon from "$lib/assets/icons/trash-line.svg";
  import type {
    DiagnosticLike,
    RendererProviderCatalogFile,
    RendererProviderCatalogEntry,
    RendererProviderRecord,
    RendererProvidersFile,
    SettingsEnvelope,
  } from "$lib/types.js";

  type ProviderKind = "api" | "local";
  type PageState = "loading" | "loaded" | "error";
  type SaveState = "idle" | "saving";
  type ProbeAction = "test" | "sync";

  interface ProviderModelDraft {
    id: string;
    name: string;
    enabled: boolean;
    discovered: boolean;
  }

  interface ProviderKeyDraft {
    id: string;
    label: string;
    apiKey: string;
    enabled: boolean;
    secretVisible: boolean;
  }

  interface ProviderDraft {
    id: string;
    name: string;
    kind: ProviderKind;
    protocol: "openai-compatible" | "anthropic-compatible";
    baseUrl: string;
    apiKeys: ProviderKeyDraft[];
    enabled: boolean;
    fallbackTextModel: string;
    models: ProviderModelDraft[];
  }

  interface PatchSettingsProvidersResult {
    providers?: RendererProvidersFile;
  }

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
    bestLatencyMs?: number;
    probing?: boolean;
  }

  interface ProviderKeyProbeResult {
    providerId: string;
    keyId: string;
    status: "ok" | "error";
    message: string;
    latencyMs: number;
    checkedAtMs: number;
    probing?: boolean;
  }

  let {
    kind,
    onStateChange,
  }: {
    kind: ProviderKind;
    onStateChange?: () => void;
  } = $props();

  let pageState = $state<PageState>("loading");
  let saveState = $state<SaveState>("idle");
  let loadError = $state("");
  let saveError = $state("");
  let warnings = $state<DiagnosticLike[]>([]);
  let providerCatalogFile = $state<RendererProviderCatalogFile>({});
  let providerDrafts = $state<ProviderDraft[]>([]);
  let persistedProviderPayloads = $state<Record<string, string>>({});
  let selectedProviderId = $state("");
  let catalogQuery = $state("");
  let catalogOpen = $state(false);
  let manualModelDialogOpen = $state(false);
  let manualModelValue = $state("");
  let manualModelError = $state("");
  let manualModelInput = $state<HTMLInputElement | null>(null);
  let probeResults = $state<Record<string, ProviderProbeResult>>({});
  let keyProbeResults = $state<Record<string, ProviderKeyProbeResult>>({});
  let probingAllKeys = $state<Record<string, boolean>>({});
  const visibleProviderDrafts = $derived(providerDrafts);
  const providerListItems = $derived(
    visibleProviderDrafts.map((provider) => ({
      value: provider.id,
      label: provider.name,
      badge: provider.enabled ? "enabled" : "disabled",
      badgeTone: provider.enabled ? "positive" : "muted",
    })),
  );
  const selectedProviderDirty = $derived(selectedProviderId ? isProviderDirty(selectedProviderId) : false);

  const pageTitle = $derived(kind === "api" ? "API 提供商" : "本地提供商");
  function resolveIcon(icon?: string): string {
    switch (icon) {
      case "brain-line":
        return brainLineIcon;
      case "docker-model":
        return dockerModelIcon;
      case "edit-line":
        return editLineIcon;
      case "link-line":
        return linkLineIcon;
      case "ai-line":
      default:
        return aiLineIcon;
    }
  }

  function slugifyProviderId(value: string): string {
    return value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }

  function buildUniqueProviderId(base: string): string {
    const normalizedBase = slugifyProviderId(base) || `${kind}-provider`;
    const usedIds = new Set(providerDrafts.map((entry) => entry.id));
    if (!usedIds.has(normalizedBase)) {
      return normalizedBase;
    }

    let index = 2;
    while (usedIds.has(`${normalizedBase}-${index}`)) {
      index += 1;
    }
    return `${normalizedBase}-${index}`;
  }

  function buildModelDrafts(record?: RendererProviderRecord): ProviderModelDraft[] {
    return Object.values(record?.models ?? {})
      .map((model) => ({
        id: model.id ?? "",
        name: model.name ?? model.id ?? "",
        enabled: model.enabled !== false,
        discovered: model.discovered === true,
      }))
      .filter((model) => model.id)
      .sort((left, right) => left.id.localeCompare(right.id, "en"));
  }

  function buildProviderKeyDrafts(record?: RendererProviderRecord): ProviderKeyDraft[] {
    return (record?.apiKeys ?? [])
      .map((entry) => ({
        id: entry.id ?? "",
        label: entry.label ?? entry.id ?? "",
        apiKey: entry.apiKey ?? "",
        enabled: entry.enabled !== false,
        secretVisible: false,
      }))
      .filter((entry) => entry.id);
  }

  function buildProviderDrafts(nextProvidersFile?: RendererProvidersFile | null): ProviderDraft[] {
    return Object.values(nextProvidersFile?.data?.providers ?? {})
      .filter((provider): provider is RendererProviderRecord => provider.kind === kind)
      .map((provider) => ({
        id: provider.id ?? "",
        name: provider.name ?? provider.id ?? "",
        kind,
        protocol: provider.protocol ?? "openai-compatible",
        baseUrl: provider.baseUrl ?? "",
        apiKeys: buildProviderKeyDrafts(provider),
        enabled: provider.enabled !== false,
        fallbackTextModel: provider.fallbackTextModel ?? "",
        models: buildModelDrafts(provider),
      }))
      .filter((provider) => provider.id)
      .sort((left, right) => left.name.localeCompare(right.name, "zh-CN"));
  }

  function applyProviderState(
    nextProvidersFile?: RendererProvidersFile | null,
    nextProviderCatalogFile?: RendererProviderCatalogFile | null,
  ): void {
    providerCatalogFile = nextProviderCatalogFile ?? providerCatalogFile ?? {};
    const nextDrafts = buildProviderDrafts(nextProvidersFile);
    providerDrafts = nextDrafts;
    persistedProviderPayloads = buildPersistedProviderPayloads(nextDrafts);

    const draftIds = new Set(providerDrafts.map((provider) => provider.id));
    if (draftIds.has(selectedProviderId)) {
      return;
    }
    selectedProviderId = providerDrafts[0]?.id ?? "";
  }

  function getDraft(providerId: string = selectedProviderId): ProviderDraft | undefined {
    return providerDrafts.find((provider) => provider.id === providerId);
  }

  function getProbeResult(providerId: string): ProviderProbeResult | undefined {
    return probeResults[providerId];
  }

  function updateDraft(
    providerId: string,
    field: keyof Omit<ProviderDraft, "id" | "models" | "apiKeys" | "kind">,
    value: string | boolean,
  ): void {
    providerDrafts = providerDrafts.map((provider) =>
      provider.id === providerId
        ? { ...provider, [field]: value }
        : provider,
    );
  }

  function updateKeys(providerId: string, apiKeys: ProviderKeyDraft[]): void {
    providerDrafts = providerDrafts.map((provider) =>
      provider.id === providerId
        ? { ...provider, apiKeys }
        : provider,
    );
  }

  function buildUniqueProviderKeyId(providerId: string, base: string): string {
    const normalizedBase = slugifyProviderId(base) || `${providerId}-key`;
    const draft = getDraft(providerId);
    const usedIds = new Set(draft?.apiKeys.map((entry) => entry.id) ?? []);
    if (!usedIds.has(normalizedBase)) {
      return normalizedBase;
    }

    let index = 2;
    while (usedIds.has(`${normalizedBase}-${index}`)) {
      index += 1;
    }
    return `${normalizedBase}-${index}`;
  }

  function buildTimestampKeyLabel(providerId: string): string {
    const draft = getDraft(providerId);
    const now = new Date();
    const yy = String(now.getFullYear()).slice(-2);
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const dd = String(now.getDate()).padStart(2, "0");
    const prefix = `${yy}${mm}${dd}`;
    const sameDayIndices = (draft?.apiKeys ?? [])
      .map((entry) => entry.label.trim())
      .map((label) => {
        const match = label.match(new RegExp(`^${prefix}(\\d{2})$`));
        return match ? Number(match[1]) : null;
      })
      .filter((value): value is number => value !== null && Number.isFinite(value));
    const nextIndex = sameDayIndices.length > 0
      ? Math.max(...sameDayIndices) + 1
      : 1;
    return `${prefix}${String(nextIndex).padStart(2, "0")}`;
  }

  function resolveProviderKeyLabel(entry: Pick<ProviderKeyDraft, "id" | "label">): string {
    return entry.label.trim() || entry.id;
  }

  function isUsableProviderKey(entry: Pick<ProviderKeyDraft, "apiKey" | "enabled">): boolean {
    return entry.enabled !== false && Boolean(entry.apiKey.trim());
  }

  function resolveCurrentProviderKey(draft?: ProviderDraft): ProviderKeyDraft | undefined {
    return draft?.apiKeys.find((entry) => isUsableProviderKey(entry));
  }

  function resolveCurrentProviderKeyHint(draft?: ProviderDraft): string {
    if (!draft || draft.apiKeys.length === 0) {
      return "还没有 key。";
    }
    if (resolveCurrentProviderKey(draft)) {
      return "providers.json 会按 apiKeys 顺序取第一把启用且有值的 key。";
    }
    return "当前没有可用 key。只有启用且已填写的 key 才会被使用。";
  }

  function updateKey(
    providerId: string,
    keyId: string,
    field: keyof Omit<ProviderKeyDraft, "id">,
    value: string | boolean,
  ): void {
    const draft = getDraft(providerId);
    if (!draft) {
      return;
    }
    updateKeys(
      providerId,
      draft.apiKeys.map((entry) => entry.id === keyId ? { ...entry, [field]: value } : entry),
    );
  }

  function setCurrentProviderKey(providerId: string, keyId: string): void {
    const draft = getDraft(providerId);
    if (!draft) {
      return;
    }
    const currentIndex = draft.apiKeys.findIndex((entry) => entry.id === keyId);
    if (currentIndex < 0) {
      return;
    }
    const targetKey = draft.apiKeys[currentIndex];
    if (!isUsableProviderKey(targetKey)) {
      return;
    }
    const currentKey = resolveCurrentProviderKey(draft);
    if (currentKey?.id === keyId) {
      return;
    }
    const firstUsableIndex = draft.apiKeys.findIndex((entry) => isUsableProviderKey(entry));
    const nextKeys = [...draft.apiKeys];
    const [selectedKey] = nextKeys.splice(currentIndex, 1);
    nextKeys.splice(firstUsableIndex < 0 ? 0 : firstUsableIndex, 0, selectedKey);
    updateKeys(providerId, nextKeys);
  }

  function toggleKeySecretVisible(providerId: string, keyId: string): void {
    const draft = getDraft(providerId);
    if (!draft) {
      return;
    }
    updateKeys(
      providerId,
      draft.apiKeys.map((entry) =>
        entry.id === keyId
          ? { ...entry, secretVisible: !entry.secretVisible }
          : entry,
      ),
    );
  }

  function addProviderKey(providerId: string): void {
    const draft = getDraft(providerId);
    if (!draft) {
      return;
    }
    const nextLabel = buildTimestampKeyLabel(providerId);
    updateKeys(providerId, [
      ...draft.apiKeys,
      {
        id: buildUniqueProviderKeyId(providerId, nextLabel),
        label: nextLabel,
        apiKey: "",
        enabled: true,
        secretVisible: false,
      },
    ]);
  }

  function removeProviderKey(providerId: string, keyId: string): void {
    const draft = getDraft(providerId);
    if (!draft) {
      return;
    }
    updateKeys(
      providerId,
      draft.apiKeys.filter((entry) => entry.id !== keyId),
    );
    keyProbeResults = Object.fromEntries(
      Object.entries(keyProbeResults).filter(([entryId]) => entryId !== `${providerId}:${keyId}`),
    );
  }

  function moveProviderKey(providerId: string, keyId: string, direction: -1 | 1): void {
    const draft = getDraft(providerId);
    if (!draft) {
      return;
    }
    const nextKeys = [...draft.apiKeys];
    const currentIndex = nextKeys.findIndex((entry) => entry.id === keyId);
    if (currentIndex < 0) {
      return;
    }
    const targetIndex = currentIndex + direction;
    if (targetIndex < 0 || targetIndex >= nextKeys.length) {
      return;
    }
    const [moved] = nextKeys.splice(currentIndex, 1);
    nextKeys.splice(targetIndex, 0, moved);
    updateKeys(providerId, nextKeys);
  }

  function getKeyProbeResult(providerId: string, keyId: string): ProviderKeyProbeResult | undefined {
    return keyProbeResults[`${providerId}:${keyId}`];
  }

  function updateModels(providerId: string, models: ProviderModelDraft[]): void {
    providerDrafts = providerDrafts.map((provider) =>
      provider.id === providerId
        ? { ...provider, models }
        : provider,
    );
  }

  function updateModel(providerId: string, modelId: string, field: keyof Pick<ProviderModelDraft, "enabled">, value: boolean): void {
    const draft = getDraft(providerId);
    if (!draft) {
      return;
    }
    updateModels(
      providerId,
      draft.models.map((model) => {
        if (model.id !== modelId) {
          return model;
        }
        return { ...model, [field]: value };
      }),
    );
  }

  function openManualModelDialog(): void {
    manualModelValue = "";
    manualModelError = "";
    manualModelDialogOpen = true;
  }

  function closeManualModelDialog(): void {
    manualModelDialogOpen = false;
    manualModelValue = "";
    manualModelError = "";
  }

  function addModelRow(providerId: string, modelId: string): void {
    const draft = getDraft(providerId);
    if (!draft) {
      return;
    }
    const normalizedModelId = modelId.trim();
    if (!normalizedModelId) {
      manualModelError = "请输入模型名称";
      return;
    }
    if (draft.models.some((model) => model.id === normalizedModelId)) {
      manualModelError = "模型已存在";
      return;
    }

    updateModels(providerId, [
      ...draft.models,
      {
        id: normalizedModelId,
        name: normalizedModelId,
        enabled: true,
        discovered: false,
      },
    ]);
    closeManualModelDialog();
  }

  function removeModelRow(providerId: string, modelId: string): void {
    const draft = getDraft(providerId);
    if (!draft) {
      return;
    }
    updateModels(providerId, draft.models.filter((model) => model.id !== modelId));
  }

  function buildPersistedProviderPayloads(drafts: ProviderDraft[]): Record<string, string> {
    return Object.fromEntries(
      drafts.map((draft) => [draft.id, serializeProviderDraft(draft)]),
    );
  }

  function buildProviderPatchFromDraft(draft: ProviderDraft): NonNullable<PatchSettingsProvidersRequest["provider"]> {
    return {
      id: draft.id,
      name: draft.name.trim() || draft.id,
      kind: draft.kind,
      protocol: draft.protocol,
      baseUrl: draft.baseUrl.trim(),
      apiKeys: draft.apiKeys.map((entry) => ({
        id: entry.id,
        label: entry.label.trim() || entry.id,
        apiKey: entry.apiKey.trim(),
        enabled: entry.enabled,
      })),
      enabled: draft.enabled,
      fallbackTextModel: draft.fallbackTextModel.trim(),
      models: draft.models
        .map((model) => ({
          id: model.id.trim(),
          name: model.name.trim() || model.id.trim(),
          enabled: model.enabled,
          discovered: model.discovered,
        }))
        .filter((model) => model.id),
    };
  }

  function serializeProviderDraft(draft: ProviderDraft): string {
    return JSON.stringify(buildProviderPatchFromDraft(draft));
  }

  function buildProviderProbePatch(draft: ProviderDraft, keyId?: string): NonNullable<PatchSettingsProvidersRequest["provider"]> {
    const patch = buildProviderPatchFromDraft(draft);
    if (!keyId) {
      return patch;
    }
    return {
      ...patch,
      apiKeys: patch.apiKeys?.filter((entry) => entry.id === keyId) ?? [],
    };
  }

  function isProviderDirty(providerId: string): boolean {
    const draft = getDraft(providerId);
    if (!draft) {
      return false;
    }
    return serializeProviderDraft(draft) !== persistedProviderPayloads[providerId];
  }

  async function loadProviders(): Promise<void> {
    pageState = "loading";
    loadError = "";

    try {
      const envelope = await bridge.runCommand<SettingsEnvelope>({ command: "settings" });
      applyProviderState(
        envelope?.data?.providers,
        envelope?.data?.providerCatalog,
      );
      warnings = envelope?.warnings ?? [];
      pageState = "loaded";
      onStateChange?.();
    } catch (error) {
      loadError = error instanceof Error ? error.message : String(error);
      pageState = "error";
    }
  }

  async function applyPatch(
    request: PatchSettingsProvidersRequest,
    nextSelectedProviderId: string = selectedProviderId,
  ): Promise<void> {
    saveState = "saving";
    saveError = "";

    try {
      const next = await bridge.patchSettingsProviders<PatchSettingsProvidersResult>(request);
      selectedProviderId = nextSelectedProviderId;
      applyProviderState(next.providers, providerCatalogFile);
      warnings = [];
      pageState = "loaded";
      onStateChange?.();
    } catch (error) {
      saveError = error instanceof Error ? error.message : String(error);
      await loadProviders();
    } finally {
      saveState = "idle";
    }
  }

  async function saveProvider(providerId: string): Promise<void> {
    const draft = getDraft(providerId);
    if (!draft || !isProviderDirty(providerId)) {
      return;
    }
    await applyPatch({
      providerId,
      provider: buildProviderPatchFromDraft(draft),
    }, providerId);
  }

  async function deleteSelectedProvider(): Promise<void> {
    if (!selectedProviderId) {
      return;
    }

    await applyPatch({
      providerId: selectedProviderId,
      removeProvider: true,
    }, "");
  }

  function buildCatalogEntries(): RendererProviderCatalogEntry[] {
    const query = catalogQuery.trim().toLowerCase();
    return (providerCatalogFile.data ?? [])
      .filter((entry) => entry.kind === kind)
      .filter((entry) => {
        if (!query) {
          return true;
        }
        return [entry.name, entry.id, entry.protocol]
          .map((value) => value?.toLowerCase() ?? "")
          .some((value) => value.includes(query));
      });
  }

  function isCatalogEntryConfigured(entry: RendererProviderCatalogEntry): boolean {
    return entry.builtin === true && providerDrafts.some((provider) => provider.id === entry.id);
  }

  function handleCatalogOpenChange(nextOpen: boolean): void {
    catalogOpen = nextOpen;
    if (!nextOpen) {
      catalogQuery = "";
    }
  }

  async function addProviderFromCatalog(entry: RendererProviderCatalogEntry): Promise<void> {
    const catalogId = entry.id ?? "";
    const isBuiltin = entry.builtin === true;
    if (isBuiltin && providerDrafts.some((provider) => provider.id === catalogId)) {
      selectedProviderId = catalogId;
      catalogOpen = false;
      return;
    }

    const nextProviderId = isBuiltin
      ? catalogId
      : buildUniqueProviderId(entry.id ?? entry.name ?? `${kind}-provider`);
    const providerPatch: NonNullable<PatchSettingsProvidersRequest["provider"]> = {
      id: nextProviderId,
      name: entry.custom ? `${kind === "api" ? "API" : "Local"} Provider` : (entry.name ?? nextProviderId),
      kind,
      protocol: entry.protocol ?? "openai-compatible",
      baseUrl: entry.baseUrl ?? "",
      apiKeys: [],
      enabled: false,
      fallbackTextModel: kind === "local" ? "auto" : "",
      models: [],
    };

    catalogOpen = false;
    await applyPatch({
      providerId: nextProviderId,
      provider: providerPatch,
    }, nextProviderId);
  }

  async function probeProvider(providerId: string, action: ProbeAction): Promise<void> {
    const draft = getDraft(providerId);
    if (!draft) {
      return;
    }

    probeResults = {
      ...probeResults,
      [providerId]: {
        ...(probeResults[providerId] ?? {
          providerId,
          kind,
          status: "error",
          message: "",
          latencyMs: 0,
          checkedAtMs: 0,
          modelCount: 0,
          models: [],
        }),
        probing: true,
      },
    };

    try {
      const result = await bridge.probeSettingsProvider<ProviderProbeResult>({
        providerId,
        provider: buildProviderProbePatch(draft),
        persistModels: action === "sync",
      });

      probeResults = {
        ...probeResults,
        [providerId]: {
          ...result,
          bestLatencyMs: result.status === "ok"
            ? Math.min(result.latencyMs, probeResults[providerId]?.bestLatencyMs ?? result.latencyMs)
            : probeResults[providerId]?.bestLatencyMs,
          probing: false,
        },
      };

      if (action === "sync" && result.status === "ok") {
        await loadProviders();
      }
    } catch (error) {
      probeResults = {
        ...probeResults,
        [providerId]: {
          providerId,
          kind,
          status: "error",
          message: error instanceof Error ? error.message : String(error),
          latencyMs: 0,
          checkedAtMs: Date.now(),
          modelCount: 0,
          models: [],
          bestLatencyMs: probeResults[providerId]?.bestLatencyMs,
          probing: false,
        },
      };
    }
  }

  async function probeProviderKey(providerId: string, keyId: string): Promise<void> {
    const draft = getDraft(providerId);
    if (!draft) {
      return;
    }
    const resultId = `${providerId}:${keyId}`;
    keyProbeResults = {
      ...keyProbeResults,
      [resultId]: {
        ...(keyProbeResults[resultId] ?? {
          providerId,
          keyId,
          status: "error",
          message: "",
          latencyMs: 0,
          checkedAtMs: 0,
        }),
        probing: true,
      },
    };

    try {
      const result = await bridge.probeSettingsProvider<ProviderProbeResult>({
        providerId,
        provider: buildProviderProbePatch(draft, keyId),
        persistModels: false,
      });

      keyProbeResults = {
        ...keyProbeResults,
        [resultId]: {
          providerId,
          keyId,
          status: result.status,
          message: result.message,
          latencyMs: result.latencyMs,
          checkedAtMs: result.checkedAtMs,
          probing: false,
        },
      };
    } catch (error) {
      keyProbeResults = {
        ...keyProbeResults,
        [resultId]: {
          providerId,
          keyId,
          status: "error",
          message: error instanceof Error ? error.message : String(error),
          latencyMs: 0,
          checkedAtMs: Date.now(),
          probing: false,
        },
      };
    }
  }

  async function probeAllProviderKeys(providerId: string): Promise<void> {
    const draft = getDraft(providerId);
    if (!draft) {
      return;
    }
    const targetKeys = draft.apiKeys.filter((entry) => entry.apiKey.trim());
    if (targetKeys.length === 0) {
      return;
    }
    probingAllKeys = {
      ...probingAllKeys,
      [providerId]: true,
    };
    try {
      for (const entry of targetKeys) {
        await probeProviderKey(providerId, entry.id);
      }
    } finally {
      probingAllKeys = {
        ...probingAllKeys,
        [providerId]: false,
      };
    }
  }

  function resolveProbeChipLabel(result?: ProviderProbeResult): string {
    if (!result?.checkedAtMs) {
      return "";
    }
    if (result.probing) {
      return "检测中";
    }
    if (result.status === "ok") {
      return `${result.bestLatencyMs ?? result.latencyMs}ms`;
    }
    return result.latencyMs > 0 ? `未连接 | ${result.latencyMs}ms` : "未连接";
  }

  function resolveKeyProbeLabel(result?: ProviderKeyProbeResult): string {
    if (!result?.checkedAtMs) {
      return "";
    }
    if (result.probing) {
      return "检测中";
    }
    if (result.status === "ok") {
      return `${result.latencyMs}ms`;
    }
    return result.latencyMs > 0 ? `未连 ${result.latencyMs}ms` : "未连接";
  }

  onMount(() => {
    void loadProviders();
  });

  $effect(() => {
    if (!manualModelDialogOpen) {
      return;
    }
    void tick().then(() => {
      manualModelInput?.focus();
    });
  });
</script>

<div class="space-y-4">
  {#if pageState === "error"}
    <section class="rounded-xl border border-red-200 bg-red-50 px-4 py-3">
      <p class="text-[13px] font-medium text-red-700">{pageTitle}加载失败</p>
      <p class="mt-2 text-[12px] leading-5 text-red-600">{loadError}</p>
    </section>
  {:else}
    {#if warnings.length > 0}
      <section class="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
        <p class="text-[13px] font-medium text-amber-800">告警</p>
        <div class="mt-3 space-y-2">
          {#each warnings as warning}
            <div class="rounded-lg border border-amber-200/80 bg-white/80 px-4 py-3">
              <p class="text-[12px] font-medium text-amber-900">{warning.message ?? warning.code ?? "provider warning"}</p>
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

    <div
      data-surface="settings-provider-split-pane"
      class="grid min-h-screen min-w-0 grid-cols-[168px_minmax(0,1fr)]"
    >
        <section
          data-pane="provider-list"
          class="flex min-h-0 flex-col border-r border-[#dfe1e6] bg-[#f6f7f8]"
        >
          <div class="border-b border-[#e1e3e8] px-2.5 py-3">
            <div class="flex items-start justify-between gap-2">
              <div>
                <p class="text-[13px] font-semibold tracking-[0.02em] text-[#161616]">{pageTitle}</p>
              </div>
              <div class="flex items-center gap-1.5">
                <Popover.Root bind:open={catalogOpen} onOpenChange={handleCatalogOpenChange}>
                  <Popover.Trigger
                    aria-label="添加 provider"
                    class="inline-flex h-6 w-6 items-center justify-center rounded-[8px] border border-[#d7d8dc] bg-white transition hover:bg-[#f3f4f6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black/10"
                  >
                    <img src={newCommonIcon} alt="" class="h-3.5 w-3.5 opacity-70" />
                  </Popover.Trigger>

                  <Popover.Portal>
                    <Popover.Content
                      data-pane="provider-catalog"
                      side="bottom"
                      align="start"
                      sideOffset={8}
                      class="z-50 w-[268px] overflow-hidden rounded-[12px] border border-[#d7d8dc] bg-white shadow-[0_16px_40px_rgba(15,23,42,0.16)] outline-none"
                    >
                      <div class="border-b border-[#e1e3e8] px-3 py-2.5">
                        <div class="flex items-center justify-between gap-2">
                          <p class="text-[12px] font-semibold text-[#111111]">添加 provider</p>
                          <span class="text-[10px] text-black/35">{buildCatalogEntries().length} 项</span>
                        </div>

                        <label class="relative mt-2 block">
                          <img src={searchLineIcon} alt="" class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 opacity-40" />
                          <input
                            type="text"
                            value={catalogQuery}
                            placeholder="搜索 provider"
                            class="h-8 w-full rounded-[9px] border border-[#d7d8dc] bg-white pr-3 pl-9 text-[12px] outline-none focus:border-[#bfc3cb]"
                            oninput={(event) => {
                              catalogQuery = (event.currentTarget as HTMLInputElement).value;
                            }}
                          />
                        </label>
                      </div>

                      <div class="max-h-[320px] overflow-y-auto py-1.5">
                        {#each buildCatalogEntries() as entry ((entry.id ?? "") + (entry.kind ?? ""))}
                          {@const configured = isCatalogEntryConfigured(entry)}
                          <button
                            type="button"
                            class="flex w-full items-center justify-between gap-3 px-3 py-2 text-left transition hover:bg-[#f7f8fa]"
                            onclick={() => void addProviderFromCatalog(entry)}
                          >
                            <div class="flex min-w-0 items-center gap-2.5">
                              <div class="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] border border-[#ececf0] bg-[#f3f4f6]">
                                <img src={resolveIcon(entry.icon)} alt="" class="h-3.5 w-3.5 opacity-80" />
                              </div>
                              <div class="min-w-0">
                                <p class="truncate text-[12px] font-medium text-[#111111]">{entry.name ?? entry.id}</p>
                                <p class="truncate text-[10px] text-black/40">{entry.custom ? "custom" : entry.protocol}</p>
                              </div>
                            </div>

                            {#if configured}
                              <span class="shrink-0 rounded-full bg-[#f1f2f4] px-2 py-1 text-[10px] font-medium text-black/45">
                                已添加
                              </span>
                            {:else}
                              <span class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[#d7d8dc] bg-white text-[13px] leading-none text-black/65">
                                +
                              </span>
                            {/if}
                          </button>
                        {/each}
                      </div>
                    </Popover.Content>
                  </Popover.Portal>
                </Popover.Root>

                <Button
                  variant="outline"
                  size="icon-xs"
                  aria-label="删除 provider"
                  class="h-6 w-6 rounded-[8px] border-[#d7d8dc] bg-white hover:bg-[#f3f4f6]"
                  disabled={!selectedProviderId || saveState === "saving"}
                  onclick={() => void deleteSelectedProvider()}
                >
                  <img src={trashLineIcon} alt="" class="h-3.5 w-3.5 opacity-65" />
                </Button>
              </div>
            </div>
          </div>

          <div class="min-h-0 flex-1 overflow-y-auto px-0 py-0">
            {#if providerDrafts.length === 0}
              <div class="rounded-[10px] border border-dashed border-[#d7d8dc] bg-[#fafafb] px-4 py-6 text-center text-[12px] text-black/45">
                还没有 provider。先添加 provider。
              </div>
            {:else}
              <SettingsSelectionList
                bind:value={selectedProviderId}
                ariaLabel={`${pageTitle}列表`}
                items={providerListItems}
              />
            {/if}
          </div>

        </section>

        <section
          data-pane="provider-detail"
          class="flex min-h-0 flex-col bg-[#fcfcfd]"
        >
          {#if !selectedProviderId}
            <div class="flex min-h-full items-center justify-center text-[13px] text-black/45">
              左栏选择 provider，右栏维护基础字段和模型清单。
            </div>
          {:else}
            {@const draft = getDraft(selectedProviderId)}
            {@const probe = getProbeResult(selectedProviderId)}
            {#if draft}
              {@const currentKey = resolveCurrentProviderKey(draft)}
              <div class="flex min-h-0 flex-1 flex-col">
                    <div class="border-b border-[#e1e3e8] px-4 py-2.5">
                      <div class="flex items-start justify-between gap-4">
                        <div class="space-y-1">
                          <p class="text-[17px] font-semibold tracking-[-0.02em] text-[#111111]">{draft.name}</p>
                        </div>

                        <div class="flex items-center gap-2">
                          <label class="flex items-center gap-2 text-[11px] font-medium text-black/45">
                            <span>启用</span>
                            <Switch
                              checked={draft.enabled}
                              size="sm"
                              aria-label="启用 provider"
                              disabled={saveState === "saving"}
                              class="data-checked:bg-[#3b82f6] data-unchecked:bg-[#d4d4d8]"
                              onCheckedChange={(checked) => updateDraft(selectedProviderId, "enabled", checked)}
                            />
                          </label>
                          <Button
                            variant="outline"
                            size="sm"
                        class="h-8 rounded-[9px] border-[#1f2937] bg-[#1f2937] text-white hover:bg-[#27282c]"
                        disabled={saveState === "saving" || !selectedProviderDirty}
                        onclick={() => void saveProvider(selectedProviderId)}
                      >
                        {saveState === "saving" ? "保存中" : "保存"}
                      </Button>
                    </div>
                  </div>
                </div>

                <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3">
                  <div class="space-y-3">
                    <div class="space-y-2.5">
                      <div class="flex items-center justify-between gap-3">
                        <div class="flex items-center gap-2">
                          <button
                            type="button"
                            class={`inline-flex h-8 items-center gap-1.5 rounded-[9px] border px-2.5 text-[11px] font-medium transition ${
                              probe?.status === "ok"
                                ? "border-[#cfe9dc] bg-[#eef9f2] text-[#157347] hover:bg-[#e3f4ea]"
                                : probe?.checkedAtMs
                                  ? "border-[#f1d3d3] bg-[#fff6f6] text-[#b42318] hover:bg-[#ffecec]"
                                  : "border-[#d7d8dc] bg-white text-black/60 hover:bg-[#f3f4f6]"
                            }`}
                            disabled={probe?.probing}
                            onclick={() => void probeProvider(selectedProviderId, "test")}
                          >
                            <img src={flashLineIcon} alt="" class="h-3.5 w-3.5" />
                            {#if resolveProbeChipLabel(probe)}
                              <span>{resolveProbeChipLabel(probe)}</span>
                            {/if}
                          </button>
                          {#if probe?.status === "ok"}
                            <span class="text-[11px] text-black/35">{probe.modelCount} 个模型</span>
                          {/if}
                        </div>

                        <Button
                          variant="outline"
                          size="sm"
                          class="h-8 rounded-[9px] border-[#1f2937] bg-[#1f2937] text-white hover:bg-[#27282c]"
                          disabled={probe?.probing}
                          onclick={() => void probeProvider(selectedProviderId, "sync")}
                        >
                          {probe?.probing ? "加载中" : "获取模型"}
                        </Button>
                      </div>

                      <div class="grid gap-2.5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                        <label class="space-y-1">
                          <span class="text-[11px] font-medium text-black/45">Name</span>
                          <input
                            type="text"
                            value={draft.name}
                            class="h-8 w-full rounded-[9px] border border-[#d7d8dc] bg-white px-3 text-[12px] font-medium text-[#111111] outline-none focus:border-[#bfc3cb]"
                            oninput={(event) => updateDraft(selectedProviderId, "name", (event.currentTarget as HTMLInputElement).value)}
                          />
                        </label>

                        <label class="space-y-1">
                          <span class="text-[11px] font-medium text-black/45">协议类型</span>
                          <select
                            class="h-8 w-full rounded-[9px] border border-[#d7d8dc] bg-white px-3 text-[12px] font-medium text-[#111111] outline-none focus:border-[#bfc3cb]"
                            value={draft.protocol}
                            onchange={(event) => updateDraft(selectedProviderId, "protocol", (event.currentTarget as HTMLSelectElement).value)}
                          >
                            <option value="openai-compatible">openai-compatible</option>
                            <option value="anthropic-compatible">anthropic-compatible</option>
                          </select>
                        </label>

                        <label class="space-y-1 xl:col-span-2">
                          <span class="text-[11px] font-medium text-black/45">Base URL</span>
                          <input
                            type="text"
                            value={draft.baseUrl}
                            placeholder={kind === "api" ? "https://api.example.com" : "http://127.0.0.1:1234"}
                            class="h-8 w-full rounded-[9px] border border-[#d7d8dc] bg-white px-3 text-[12px] font-medium text-[#111111] outline-none focus:border-[#bfc3cb]"
                            oninput={(event) => updateDraft(selectedProviderId, "baseUrl", (event.currentTarget as HTMLInputElement).value)}
                          />
                        </label>

                        <div class="space-y-2 xl:col-span-2">
                          <div class="flex items-center justify-between gap-3">
                            <span class="text-[11px] font-medium text-black/45">Keys</span>
                            <div class="flex items-center gap-1.5">
                              <Button
                                variant="outline"
                                size="xs"
                                class="h-7 rounded-[8px] border-[#d7d8dc] bg-white text-black/70 hover:bg-[#f3f4f6]"
                                onclick={() => addProviderKey(selectedProviderId)}
                              >
                                添加 key
                              </Button>
                              <Button
                                variant="outline"
                                size="xs"
                                class="h-7 rounded-[8px] border-[#d7d8dc] bg-white text-black/70 hover:bg-[#f3f4f6]"
                                disabled={probingAllKeys[selectedProviderId] === true || draft.apiKeys.filter((entry) => entry.apiKey.trim()).length === 0}
                                onclick={() => void probeAllProviderKeys(selectedProviderId)}
                              >
                                {probingAllKeys[selectedProviderId] === true ? "检测中" : "全部测通"}
                              </Button>
                            </div>
                          </div>

                          <div class="rounded-[12px] border border-[#e5e6eb] bg-[#fafafb] px-3 py-3">
                            <div class="space-y-1">
                              <p class="text-[11px] font-medium text-black/45">当前 key</p>
                              <p class="text-[12px] font-semibold text-[#111111]">
                                {currentKey ? resolveProviderKeyLabel(currentKey) : "暂无可用 key"}
                              </p>
                              <p class="text-[11px] text-black/45">
                                {currentKey
                                  ? `${currentKey.id} · providers.json 会按 apiKeys 顺序取第一把启用且有值的 key。`
                                  : resolveCurrentProviderKeyHint(draft)}
                              </p>
                            </div>
                          </div>

                          <div class="overflow-hidden rounded-[12px] border border-[#e5e6eb] bg-white">
                            <div class="grid grid-cols-[108px_minmax(0,1fr)_44px_72px_208px] gap-2 border-b border-[#ececf0] bg-[#f7f8fb] px-3 py-2 text-[10px] font-medium tracking-[0.12em] text-black/40 uppercase">
                              <div>Label</div>
                              <div>Key</div>
                              <div class="text-center">On</div>
                              <div>状态</div>
                              <div class="text-right">操作</div>
                            </div>

                            {#if draft.apiKeys.length === 0}
                              <div class="px-3 py-8 text-center text-[12px] text-black/45">还没有 key。先添加 key，再手动测通或获取模型。</div>
                            {:else}
                              <div class="max-h-[240px] overflow-auto">
                                {#each draft.apiKeys as key, index (key.id)}
                                  {@const keyProbe = getKeyProbeResult(selectedProviderId, key.id)}
                                  {@const keyIsCurrent = currentKey?.id === key.id}
                                  {@const keyIsUsable = isUsableProviderKey(key)}
                                  <div class="grid grid-cols-[108px_minmax(0,1fr)_44px_72px_208px] gap-2 border-b border-[#f0f1f4] px-3 py-2 last:border-b-0">
                                    <input
                                      type="text"
                                      value={key.label}
                                      placeholder={key.id}
                                      class="h-7 min-w-0 rounded-[8px] border border-[#d7d8dc] bg-white px-2.5 text-[11px] font-medium text-[#111111] outline-none focus:border-[#bfc3cb]"
                                      oninput={(event) => updateKey(selectedProviderId, key.id, "label", (event.currentTarget as HTMLInputElement).value)}
                                    />

                                    <input
                                      type={key.secretVisible ? "text" : "password"}
                                      value={key.apiKey}
                                      class="h-7 min-w-0 rounded-[8px] border border-[#d7d8dc] bg-white px-2.5 text-[11px] font-medium text-[#111111] outline-none focus:border-[#bfc3cb]"
                                      oninput={(event) => updateKey(selectedProviderId, key.id, "apiKey", (event.currentTarget as HTMLInputElement).value)}
                                    />

                                    <label class="flex h-7 items-center justify-center">
                                      <input
                                        type="checkbox"
                                        class="h-3.5 w-3.5 rounded-[4px] border border-[#c9ccd3] accent-[#3b82f6]"
                                        checked={key.enabled}
                                        onchange={(event) => updateKey(selectedProviderId, key.id, "enabled", (event.currentTarget as HTMLInputElement).checked)}
                                      />
                                    </label>

                                    <div
                                      class={`flex h-7 items-center text-[11px] font-medium ${
                                        keyProbe?.status === "ok"
                                          ? "text-[#157347]"
                                          : keyProbe?.checkedAtMs
                                            ? "text-[#b42318]"
                                            : "text-black/35"
                                      }`}
                                      title={keyProbe?.message ?? ""}
                                    >
                                      <span class="truncate">{resolveKeyProbeLabel(keyProbe) || "未测"}</span>
                                    </div>

                                    <div class="flex flex-wrap items-center justify-end gap-1">
                                      {#if keyIsCurrent}
                                        <span class="inline-flex h-7 items-center rounded-[8px] border border-[#cfe9dc] bg-[#eef9f2] px-2 text-[11px] font-medium text-[#157347]">
                                          当前使用
                                        </span>
                                      {:else}
                                        <Button
                                          variant="outline"
                                          size="xs"
                                          aria-label={`设为当前 key ${resolveProviderKeyLabel(key)}`}
                                          class="h-7 rounded-[8px] border-[#d7d8dc] bg-white px-2 text-[11px] text-black/70 hover:bg-[#f3f4f6]"
                                          disabled={!keyIsUsable}
                                          onclick={() => setCurrentProviderKey(selectedProviderId, key.id)}
                                        >
                                          设为当前
                                        </Button>
                                      {/if}
                                      <Button
                                        variant="ghost"
                                        size="icon-xs"
                                        aria-label={key.secretVisible ? `隐藏 key ${resolveProviderKeyLabel(key)}` : `显示 key ${resolveProviderKeyLabel(key)}`}
                                        class="h-7 w-7 rounded-[8px] text-black/55 hover:bg-[#f3f4f6]"
                                        onclick={() => toggleKeySecretVisible(selectedProviderId, key.id)}
                                      >
                                        <img
                                          src={key.secretVisible ? eyeOffLineIcon : eyeLineIcon}
                                          alt=""
                                          class="h-3.5 w-3.5"
                                        />
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        size="icon-xs"
                                        aria-label={`测通 key ${resolveProviderKeyLabel(key)}`}
                                        class="h-7 w-7 rounded-[8px] text-black/55 hover:bg-[#f3f4f6]"
                                        disabled={keyProbe?.probing === true || !key.apiKey.trim()}
                                        onclick={() => void probeProviderKey(selectedProviderId, key.id)}
                                      >
                                        <img src={flashLineIcon} alt="" class="h-3.5 w-3.5" />
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        size="icon-xs"
                                        aria-label={`上移 key ${resolveProviderKeyLabel(key)}`}
                                        class="h-7 w-7 rounded-[8px] text-black/55 hover:bg-[#f3f4f6]"
                                        disabled={index === 0}
                                        onclick={() => moveProviderKey(selectedProviderId, key.id, -1)}
                                      >
                                        ↑
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        size="icon-xs"
                                        aria-label={`下移 key ${resolveProviderKeyLabel(key)}`}
                                        class="h-7 w-7 rounded-[8px] text-black/55 hover:bg-[#f3f4f6]"
                                        disabled={index === draft.apiKeys.length - 1}
                                        onclick={() => moveProviderKey(selectedProviderId, key.id, 1)}
                                      >
                                        ↓
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        size="icon-xs"
                                        aria-label={`删除 key ${resolveProviderKeyLabel(key)}`}
                                        class="h-7 w-7 rounded-[8px] text-[#b42318] hover:bg-[#fff1f1] hover:text-[#b42318]"
                                        onclick={() => removeProviderKey(selectedProviderId, key.id)}
                                      >
                                        <img src={trashLineIcon} alt="" class="h-3.5 w-3.5" />
                                      </Button>
                                    </div>
                                  </div>
                                {/each}
                              </div>
                            {/if}
                          </div>
                        </div>
                      </div>
                    </div>

                    <Separator class="bg-[#ececf0]" />

                    <div class="space-y-2.5">
                      <div class="flex items-center justify-between gap-3">
                        <p class="text-[11px] font-semibold tracking-[0.12em] text-black/35 uppercase">模型清单</p>
                        <Button
                          variant="outline"
                          size="xs"
                          class="h-7 rounded-[8px] border-[#d7d8dc] bg-white text-black/70 hover:bg-[#f3f4f6]"
                          onclick={openManualModelDialog}
                        >
                          手动添加
                        </Button>
                      </div>

                      <div class="overflow-hidden rounded-[12px] border border-[#e5e6eb] bg-white">
                        <div class="grid grid-cols-[minmax(0,1fr)_56px_40px] gap-2 border-b border-[#ececf0] bg-[#f7f8fb] px-3 py-2 text-[10px] font-medium tracking-[0.12em] text-black/40 uppercase">
                          <div>Model ID</div>
                          <div class="text-center">Enabled</div>
                          <div></div>
                        </div>

                        <div class="max-h-[360px] overflow-auto">
                          {#if draft.models.length === 0}
                            <div class="px-3 py-8 text-center text-[12px] text-black/45">还没有模型。点击“获取模型”或手动添加。</div>
                          {:else}
                            {#each draft.models as model (model.id)}
                              <div class="grid grid-cols-[minmax(0,1fr)_56px_40px] gap-2 border-b border-[#f0f1f4] px-3 py-2 last:border-b-0">
                                <div class="flex min-w-0 h-7 items-center text-[12px] font-medium text-[#111111]">
                                  <span class="truncate">{model.id}</span>
                                </div>
                                <label class="flex h-7 items-center justify-center">
                                  <input
                                    type="checkbox"
                                    class="h-3.5 w-3.5 rounded-[4px] border border-[#c9ccd3] accent-[#3b82f6]"
                                    checked={model.enabled}
                                    onchange={(event) => updateModel(selectedProviderId, model.id, "enabled", (event.currentTarget as HTMLInputElement).checked)}
                                  />
                                </label>
                                <Button
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label={`删除模型 ${model.id}`}
                                  class="h-7 w-7 rounded-[8px] text-[#b42318] hover:bg-[#fff1f1] hover:text-[#b42318]"
                                  onclick={() => removeModelRow(selectedProviderId, model.id)}
                                >
                                  <img src={trashLineIcon} alt="" class="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            {/each}
                          {/if}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <Dialog.Root bind:open={manualModelDialogOpen}>
                <Dialog.Portal>
                  <Dialog.Overlay class="fixed inset-0 z-40 bg-black/20 backdrop-blur-[1px]" />
                  <Dialog.Content
                    class="fixed left-1/2 top-1/2 z-50 w-[min(420px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-[14px] border border-[#e1e3e8] bg-white p-4 shadow-[0_24px_60px_rgba(15,23,42,0.18)] outline-none"
                  >
                    <div class="space-y-4">
                      <div class="space-y-1">
                        <Dialog.Title class="text-[15px] font-semibold text-[#111111]">手动添加模型</Dialog.Title>
                        <Dialog.Description class="text-[12px] text-black/45">
                          输入模型名称，保存后会写入当前 provider 的模型清单。
                        </Dialog.Description>
                      </div>

                      <label class="block space-y-1">
                        <span class="text-[11px] font-medium text-black/45">模型名称</span>
                        <input
                          type="text"
                          value={manualModelValue}
                          bind:this={manualModelInput}
                          class="h-9 w-full rounded-[10px] border border-[#d7d8dc] bg-white px-3 text-[12px] font-medium text-[#111111] outline-none focus:border-[#bfc3cb]"
                          oninput={(event) => {
                            manualModelValue = (event.currentTarget as HTMLInputElement).value;
                            manualModelError = "";
                          }}
                        />
                      </label>

                      {#if manualModelError}
                        <p class="text-[11px] font-medium text-[#b42318]">{manualModelError}</p>
                      {/if}

                      <div class="flex justify-end gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          class="h-8 rounded-[9px] border-[#d7d8dc] bg-white text-black/70 hover:bg-[#f3f4f6]"
                          onclick={closeManualModelDialog}
                        >
                          取消
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          class="h-8 rounded-[9px] border-[#1f2937] bg-[#1f2937] text-white hover:bg-[#27282c]"
                          onclick={() => addModelRow(selectedProviderId, manualModelValue)}
                        >
                          添加
                        </Button>
                      </div>
                    </div>
                  </Dialog.Content>
                </Dialog.Portal>
              </Dialog.Root>
            {/if}
          {/if}
        </section>
    </div>
  {/if}
</div>
