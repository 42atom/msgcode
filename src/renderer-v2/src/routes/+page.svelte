<script lang="ts">
  import { onMount } from "svelte";
  import { Popover } from "bits-ui";
  import { bridge } from "$lib/bridge.js";
  import arrowLeftLineIcon from "$lib/assets/icons/arrow-left-line.svg";
  import arrowRightLineIcon from "$lib/assets/icons/arrow-right-line.svg";
  import baseLineIcon from "$lib/assets/icons/base-line.svg";
  import brainLineIcon from "$lib/assets/icons/brain-line.svg";
  import chevronDownIcon from "$lib/assets/icons/chevron-down.svg";
  import finderLineIcon from "$lib/assets/icons/finder-line.svg";
  import neighborLineIcon from "$lib/assets/icons/neighbor-line.svg";
  import newThreadIcon from "$lib/assets/icons/new-thread.svg";
  import newWorkspaceIcon from "$lib/assets/icons/new-workspace.svg";
  import searchLineIcon from "$lib/assets/icons/search-line.svg";
  import settingsLineIcon from "$lib/assets/icons/settings-line.svg";
  import workspaceLineIcon from "$lib/assets/icons/workspace-line.svg";
  import WorkspaceContactsPanel from "$lib/components/main/workspace-contacts-panel.svelte";
  import {
    rendererLocaleTag,
    syncRendererLanguage,
    t,
    type TranslationKey,
  } from "$lib/i18n.svelte.js";
  import type {
    SettingsEnvelope,
    ThreadSurfaceSection,
    WorkspacePeopleEnvelope,
    WorkspaceTreeItem,
  } from "$lib/types.js";
  import {
    mainWindow,
    buildThreadKey,
    observerSectionKey,
    pendingComposerErrors,
    pendingComposerThreads,
    toggleSection,
  } from "$lib/state.svelte.js";
  import { bindActiveThreadUpdates } from "$lib/thread-update.js";

  interface SectionItem {
    section: ThreadSurfaceSection;
    labelKey: TranslationKey;
    icon: string;
  }

  interface CreatedWorkspaceResult {
    name: string;
    path: string;
  }

  interface CreatedThreadResult {
    threadId: string;
    workspacePath: string;
  }

  interface BaseCapabilityCard {
    id: string;
    title: string;
    statusLabel: string;
    actionLabel: string;
    sourceLabel: string;
    engineLabel: string;
    missingLabel: string;
    tone: "pass" | "warning" | "error" | "muted";
  }

  interface BaseAssetCard {
    id: string;
    title: string;
    sourceLabel: string;
    statusLabel: string;
    actionLabel: string;
    summary: string;
    hint: string;
    tone: "pass" | "warning" | "error";
  }

  ////// shell
  const SECTION_ITEMS: SectionItem[] = [
    { section: "neighbor", labelKey: "main.section.neighbor", icon: neighborLineIcon },
    { section: "base", labelKey: "main.section.base", icon: baseLineIcon },
    { section: "workspace", labelKey: "main.section.workspace", icon: workspaceLineIcon },
  ];

  let composerInput = $state("");
  let isSubmitting = $state(false);
  let isLeftPanelCollapsed = $state(false);
  let isRightPanelCollapsed = $state(false);
  let composerArmOpen = $state(false);
  let composerArmItems = $state<Array<{
    key: string;
    kind: "agent" | "tmux";
    provider: string;
    label: string;
    note?: string;
  }>>([]);
  let composerArmState = $state<"idle" | "loading" | "loaded" | "error">("idle");
  let composerArmError = $state("");
  let isSavingComposerArm = $state(false);
  let composerModelOpen = $state(false);
  let composerModelItems = $state<Array<{
    key: string;
    value: string;
    label: string;
    note?: string;
  }>>([]);
  let composerModelState = $state<"idle" | "loading" | "loaded" | "error">("idle");
  let composerModelError = $state("");
  let composerModelQuery = $state("");
  let isSavingComposerModel = $state(false);

  const CLEAR_COMPOSER_MODEL_VALUE = "__clear__";
  function composerModelClearLabel(): string {
    return t("main.model.clear");
  }

  function composerModelClearNote(): string {
    return t("main.model.clearHint");
  }

  ////// lifecycle
  onMount(async () => {
    syncRendererLanguage();
    await loadInitialState();
  });

  onMount(() => {
    return bindActiveThreadUpdates(bridge, {
      getSelection() {
        return {
          workspace: mainWindow.selectedWorkspace,
          workspacePath: mainWindow.selectedWorkspacePath,
          threadId: mainWindow.selectedThreadId,
        };
      },
      setThread(thread) {
        mainWindow.thread = thread ?? null;
      },
      clearPending(threadKey) {
        pendingComposerThreads.delete(threadKey);
        pendingComposerErrors.delete(threadKey);
      },
      onReloadError(error) {
        console.error("Thread update reload error:", error);
      },
    });
  });

  ////// data loading
  async function readWorkspaceTree(): Promise<WorkspaceTreeItem[]> {
    const tree = await bridge.runCommand<{ data?: { workspaces?: WorkspaceTreeItem[] } }>({
      command: "workspace-tree",
    });
    mainWindow.workspaceTree = tree ?? {};
    return tree?.data?.workspaces ?? [];
  }

  async function refreshWorkspaceTree(
    selection: {
      selectedWorkspacePath?: string;
      selectedThreadId?: string;
    } = {},
  ): Promise<WorkspaceTreeItem[]> {
    const workspaces = await readWorkspaceTree();
    const selectedWorkspacePath = selection.selectedWorkspacePath?.trim() || mainWindow.selectedWorkspacePath;
    const selectedWorkspace = workspaces.find((workspace) => workspace.path === selectedWorkspacePath) ?? null;

    if (!selectedWorkspace) {
      return workspaces;
    }

    mainWindow.selectedWorkspace = selectedWorkspace.name;
    mainWindow.selectedWorkspacePath = selectedWorkspace.path;
    mainWindow.selectedThreadId = selection.selectedThreadId?.trim() || selectedWorkspace.threads[0]?.threadId || "";
    return workspaces;
  }

  async function loadInitialState(): Promise<void> {
    mainWindow.loadState = "loading";
    mainWindow.loadingError = null;

    try {
      const [workspaces, settingsEnvelope] = await Promise.all([
        readWorkspaceTree(),
        bridge.runCommand<SettingsEnvelope>({ command: "settings" }),
      ]);
      syncRendererLanguage(settingsEnvelope?.data?.settings?.data?.language);
      const firstWithThreads = workspaces.find((workspace) => workspace.threads.length > 0);
      const fallbackWorkspace = workspaces[0] ?? null;
      const targetWorkspace = firstWithThreads ?? fallbackWorkspace;

      if (!targetWorkspace) {
        mainWindow.selectedWorkspace = "";
        mainWindow.selectedWorkspacePath = "";
        mainWindow.selectedThreadId = "";
        mainWindow.thread = null;
        mainWindow.shared = null;
        mainWindow.people = null;
        mainWindow.loadState = "loaded";
        return;
      }

      mainWindow.selectedWorkspace = targetWorkspace.name;
      mainWindow.selectedWorkspacePath = targetWorkspace.path;
      mainWindow.selectedThreadId = targetWorkspace.threads[0]?.threadId ?? "";
      await hydrateWorkspaceSurface(
        targetWorkspace.name,
        targetWorkspace.path,
        mainWindow.selectedThreadId,
      );
    } catch (error) {
      mainWindow.loadingError = error instanceof Error ? error.message : String(error);
      mainWindow.loadState = "error";
    }
  }

  async function hydrateWorkspaceSurface(
    workspaceName: string,
    workspacePath: string,
    threadId: string,
  ): Promise<void> {
    mainWindow.selectedWorkspace = workspaceName;
    mainWindow.selectedWorkspacePath = workspacePath;
    mainWindow.selectedThreadId = threadId;
    mainWindow.loadingError = null;

    if (!threadId) {
      const [shared, people] = await Promise.all([
        bridge.runCommand<typeof mainWindow.shared>({
          command: "shared",
          workspace: workspaceName,
        }),
        bridge.runCommand<WorkspacePeopleEnvelope>({
          command: "people",
          workspace: workspaceName,
        }),
      ]);
      mainWindow.thread = null;
      mainWindow.shared = shared ?? null;
      mainWindow.people = people ?? null;
      mainWindow.loadState = "loaded";
      return;
    }

    const [thread, shared, people] = await Promise.all([
      bridge.runCommand<typeof mainWindow.thread>({
        command: "thread",
        workspace: workspaceName,
        threadId,
      }),
      bridge.runCommand<typeof mainWindow.shared>({
        command: "shared",
        workspace: workspaceName,
      }),
      bridge.runCommand<WorkspacePeopleEnvelope>({
        command: "people",
        workspace: workspaceName,
      }),
    ]);

    mainWindow.thread = thread ?? null;
    mainWindow.shared = shared ?? null;
    mainWindow.people = people ?? null;
    mainWindow.loadState = "loaded";
  }

  async function selectWorkspace(workspace: WorkspaceTreeItem): Promise<void> {
    if (workspace.name === mainWindow.selectedWorkspace) {
      return;
    }

    mainWindow.loadState = "loading";
    mainWindow.thread = null;
    mainWindow.people = null;

    try {
      await hydrateWorkspaceSurface(
        workspace.name,
        workspace.path,
        workspace.threads[0]?.threadId ?? "",
      );
    } catch (error) {
      mainWindow.loadingError = error instanceof Error ? error.message : String(error);
      mainWindow.loadState = "error";
    }
  }

  async function selectThread(workspace: WorkspaceTreeItem, threadId: string): Promise<void> {
    if (threadId === mainWindow.selectedThreadId) {
      return;
    }

    mainWindow.loadState = "loading";
    mainWindow.thread = null;
    mainWindow.people = null;

    try {
      await hydrateWorkspaceSurface(workspace.name, workspace.path, threadId);
    } catch (error) {
      mainWindow.loadingError = error instanceof Error ? error.message : String(error);
      mainWindow.loadState = "error";
    }
  }

  async function createWorkspaceFromHeader(): Promise<void> {
    mainWindow.loadState = "loading";
    mainWindow.loadingError = null;

    try {
      const created = await bridge.createWorkspace<CreatedWorkspaceResult>();
      const workspaces = await refreshWorkspaceTree({
        selectedWorkspacePath: created.path,
      });
      const workspace = workspaces.find((entry) => entry.path === created.path);
      if (!workspace) {
        throw new Error(`workspace tree missing created workspace: ${created.path}`);
      }

      await hydrateWorkspaceSurface(workspace.name, workspace.path, "");
    } catch (error) {
      mainWindow.loadingError = error instanceof Error ? error.message : String(error);
      mainWindow.loadState = "error";
    }
  }

  async function createThreadFromWorkspace(workspace: WorkspaceTreeItem): Promise<void> {
    mainWindow.loadState = "loading";
    mainWindow.loadingError = null;

    try {
      const created = await bridge.createThread<CreatedThreadResult>({ workspacePath: workspace.path });
      const workspaces = await refreshWorkspaceTree({
        selectedWorkspacePath: workspace.path,
        selectedThreadId: created.threadId,
      });
      const nextWorkspace = workspaces.find((entry) => entry.path === workspace.path) ?? workspace;
      await hydrateWorkspaceSurface(nextWorkspace.name, nextWorkspace.path, created.threadId);
    } catch (error) {
      mainWindow.loadingError = error instanceof Error ? error.message : String(error);
      mainWindow.loadState = "error";
    }
  }

  ////// shell actions
  function switchSection(section: ThreadSurfaceSection): void {
    mainWindow.section = section;
  }

  function toggleLeftPanel(): void {
    isLeftPanelCollapsed = !isLeftPanelCollapsed;
  }

  function toggleRightPanel(): void {
    isRightPanelCollapsed = !isRightPanelCollapsed;
  }

  async function openSettingsWindow(): Promise<void> {
    await bridge.openSettingsWindow({ route: "/settings" });
  }

  async function openPathInFinder(targetPath?: string): Promise<void> {
    const path = targetPath?.trim();
    if (!path) {
      return;
    }
    await bridge.showPathInFinder({ path });
  }

  ////// display helpers
  function workspaceItems(): WorkspaceTreeItem[] {
    return mainWindow.workspaceTree.data?.workspaces ?? [];
  }

  function selectedWorkspaceItem(): WorkspaceTreeItem | null {
    return workspaceItems().find((workspace) => workspace.name === mainWindow.selectedWorkspace) ?? null;
  }

  function currentThreadRuntime(): {
    kind: "agent" | "tmux";
    provider: string;
    model: string;
  } {
    return {
      kind: mainWindow.thread?.data?.thread?.runtime?.kind === "tmux" ? "tmux" : "agent",
      provider: mainWindow.thread?.data?.thread?.runtime?.provider?.trim() || "",
      model: mainWindow.thread?.data?.thread?.runtime?.model?.trim() || "",
    };
  }

  function currentBrainModel(): string {
    return currentThreadRuntime().model;
  }

  function composerArmButtonLabel(): string {
    const runtime = currentThreadRuntime();
    if (!runtime.provider) {
      return t("main.arm.select");
    }
    return runtime.kind === "tmux" ? `tmux · ${runtime.provider}` : runtime.provider;
  }

  function composerModelButtonLabel(): string {
    return currentBrainModel() || t("main.model.select");
  }

  function normalizeComposerModelQuery(value: string): string {
    return value.trim().toLowerCase();
  }

  function resolveComposerArmItems(settingsEnvelope: SettingsEnvelope): Array<{
    key: string;
    kind: "agent" | "tmux";
    provider: string;
    label: string;
    note?: string;
  }> {
    const providerItems = Object.values(settingsEnvelope.data?.providers?.data?.providers ?? {})
      .filter((provider) => provider.enabled !== false && Boolean(provider.id?.trim()))
      .map((provider) => ({
        key: `agent:${provider.id}`,
        kind: "agent" as const,
        provider: provider.id?.trim() ?? "",
        label: provider.name?.trim() || provider.id?.trim() || "",
        note: provider.kind === "local" ? t("main.arm.local") : t("main.arm.api"),
      }))
      .filter((entry) => entry.provider)
      .sort((left, right) => left.label.localeCompare(right.label, rendererLocaleTag()));

    return [
      ...providerItems,
      { key: "tmux:codex", kind: "tmux", provider: "codex", label: "Codex", note: t("main.arm.tmux") },
      { key: "tmux:claude-code", kind: "tmux", provider: "claude-code", label: "Claude Code", note: t("main.arm.tmux") },
    ];
  }

  function resolveComposerModelItems(
    settingsEnvelope: SettingsEnvelope,
    runtime = currentThreadRuntime(),
  ): Array<{
    key: string;
    value: string;
    label: string;
    note?: string;
  }> {
    if (!runtime.provider || runtime.kind === "tmux") {
      return [];
    }

    const provider = Object.values(settingsEnvelope.data?.providers?.data?.providers ?? {})
      .find((entry) => entry.id?.trim() === runtime.provider);
    if (!provider) {
      return runtime.model
        ? [{ key: `current:${runtime.model}`, value: runtime.model, label: runtime.model, note: t("main.model.current") }]
        : [];
    }

    const items = Object.values(provider.models ?? {})
      .filter((entry) => Boolean(entry?.id?.trim()) && entry.enabled !== false)
      .map((entry) => ({
        key: `${provider.id}:${entry.id}`,
        value: entry.id?.trim() ?? "",
        label: entry.name?.trim() || entry.id?.trim() || "",
        note: entry.name?.trim() && entry.name?.trim() !== entry.id?.trim()
          ? entry.id?.trim() ?? ""
          : undefined,
      }))
      .filter((entry) => entry.value)
      .sort((left, right) => left.label.localeCompare(right.label, rendererLocaleTag()));

    if (runtime.model && !items.some((entry) => entry.value === runtime.model)) {
      items.unshift({
        key: `current:${runtime.model}`,
        value: runtime.model,
        label: runtime.model,
        note: t("main.model.current"),
      });
    }

    return items;
  }

  function shouldClearComposerModelAfterArmChange(
    settingsEnvelope: SettingsEnvelope,
    runtime: { kind: "agent" | "tmux"; provider: string; model: string },
  ): boolean {
    if (!runtime.model) {
      return false;
    }
    const items = resolveComposerModelItems(settingsEnvelope, runtime);
    return !items.some((item) => item.value === runtime.model);
  }

  const filteredComposerArmItems = $derived.by(() => {
    const query = normalizeComposerModelQuery(composerModelQuery);
    return composerArmItems.filter((item) =>
      !query
      || [item.label, item.provider, item.note]
        .filter(Boolean)
        .some((candidate) => candidate.toLowerCase().includes(query)),
    );
  });

  const filteredComposerModelItems = $derived.by(() => {
    const query = normalizeComposerModelQuery(composerModelQuery);
    return composerModelItems.filter((item) =>
      !query
      || [item.label, item.value, item.note]
        .filter(Boolean)
        .some((candidate) => candidate.toLowerCase().includes(query)),
    );
  });

  const composerModelClearVisible = $derived.by(() => {
    const currentModel = currentBrainModel();
    if (!currentModel) {
      return false;
    }
    const query = normalizeComposerModelQuery(composerModelQuery);
    if (!query) {
      return true;
    }
    return [composerModelClearLabel(), composerModelClearNote(), currentModel]
      .some((candidate) => candidate.toLowerCase().includes(query));
  });

  const hasComposerModelMatch = $derived(
    composerModelClearVisible || filteredComposerModelItems.length > 0,
  );

  function hasAnyComposerModelCandidate(): boolean {
    return composerModelItems.length > 0;
  }

  function canOpenComposerModelSwitcher(): boolean {
    const runtime = currentThreadRuntime();
    return runtime.kind === "agent" && Boolean(runtime.provider.trim());
  }

  async function reloadCurrentThread(): Promise<void> {
    if (!mainWindow.selectedWorkspace || !mainWindow.selectedThreadId) {
      return;
    }
    mainWindow.thread = await bridge.runCommand<typeof mainWindow.thread>({
      command: "thread",
      workspace: mainWindow.selectedWorkspace,
      threadId: mainWindow.selectedThreadId,
    }) ?? null;
  }

  async function loadComposerArmItems(): Promise<void> {
    const workspacePath = mainWindow.selectedWorkspacePath.trim();
    if (!workspacePath) {
      composerArmItems = [];
      composerArmState = "error";
      composerArmError = t("main.workspace.unselected");
      return;
    }

    composerArmState = "loading";
    composerArmError = "";
    try {
      const settingsEnvelope = await bridge.runCommand<SettingsEnvelope>({ command: "settings" });
      composerArmItems = resolveComposerArmItems(settingsEnvelope);
      composerArmState = "loaded";
    } catch (error) {
      composerArmItems = [];
      composerArmState = "error";
      composerArmError = error instanceof Error ? error.message : String(error);
    }
  }

  async function loadComposerModelItems(): Promise<void> {
    const workspacePath = mainWindow.selectedWorkspacePath.trim();
    if (!workspacePath) {
      composerModelItems = [];
      composerModelState = "error";
      composerModelError = t("main.workspace.unselected");
      return;
    }

    composerModelState = "loading";
    composerModelError = "";
    try {
      const settingsEnvelope = await bridge.runCommand<SettingsEnvelope>({ command: "settings" });
      composerModelItems = resolveComposerModelItems(settingsEnvelope);
      composerModelState = "loaded";
    } catch (error) {
      composerModelItems = [];
      composerModelState = "error";
      composerModelError = error instanceof Error ? error.message : String(error);
    }
  }

  async function handleComposerModelOpenChange(nextOpen: boolean): Promise<void> {
    composerModelOpen = nextOpen;
    composerModelQuery = "";
    if (nextOpen) {
      await loadComposerModelItems();
    }
  }

  async function handleComposerArmOpenChange(nextOpen: boolean): Promise<void> {
    composerArmOpen = nextOpen;
    composerModelQuery = "";
    if (nextOpen) {
      await loadComposerArmItems();
    }
  }

  async function applyComposerArmSelection(kind: "agent" | "tmux", provider: string): Promise<void> {
    const workspacePath = mainWindow.selectedWorkspacePath.trim();
    const threadId = mainWindow.selectedThreadId.trim();
    if (!workspacePath || !threadId || isSavingComposerArm) {
      return;
    }

    const currentRuntime = currentThreadRuntime();
    if (currentRuntime.kind === kind && currentRuntime.provider === provider) {
      composerArmOpen = false;
      return;
    }

    isSavingComposerArm = true;
    composerArmError = "";
    try {
      const settingsEnvelope = await bridge.runCommand<SettingsEnvelope>({ command: "settings" });
      const shouldClearModel = shouldClearComposerModelAfterArmChange(settingsEnvelope, {
        kind,
        provider,
        model: currentRuntime.model,
      });
      await bridge.patchThreadRuntime({
        workspacePath,
        threadId,
        ...(shouldClearModel ? { clearModel: true } : {}),
        runtime: {
          kind,
          provider,
        },
      });
      await reloadCurrentThread();
      composerArmOpen = false;
      composerModelOpen = false;
    } catch (error) {
      composerArmError = error instanceof Error ? error.message : String(error);
    } finally {
      isSavingComposerArm = false;
    }
  }

  async function applyComposerModelSelection(value: string): Promise<void> {
    const workspacePath = mainWindow.selectedWorkspacePath.trim();
    const threadId = mainWindow.selectedThreadId.trim();
    if (!workspacePath || !threadId || isSavingComposerModel) {
      return;
    }

    const currentModel = currentBrainModel();
    const nextModel = value === CLEAR_COMPOSER_MODEL_VALUE ? "" : value.trim();
    if (nextModel === currentModel || (!nextModel && !currentModel)) {
      composerModelOpen = false;
      return;
    }

    isSavingComposerModel = true;
    composerModelError = "";
    try {
      await bridge.patchThreadRuntime({
        workspacePath,
        threadId,
        ...(nextModel ? { runtime: { model: nextModel } } : { clearModel: true }),
      });
      await reloadCurrentThread();
      composerModelOpen = false;
    } catch (error) {
      composerModelError = error instanceof Error ? error.message : String(error);
    } finally {
      isSavingComposerModel = false;
    }
  }

  function currentThreadTitle(): string {
    return mainWindow.thread?.data?.thread?.title ?? mainWindow.selectedThreadId ?? t("main.thread.current");
  }

  function currentWorkbenchPath(): string {
    if (mainWindow.section === "base") {
      return `${mainWindow.selectedWorkspace || t("main.path.workspaceFallback")} / ${sectionLabel()}`;
    }
    return `${mainWindow.selectedWorkspace || t("main.path.workspaceFallback")} / ${sectionLabel()} / ${currentThreadTitle()}`;
  }

  function sectionLabel(section = mainWindow.section): string {
    const item = SECTION_ITEMS.find((entry) => entry.section === section);
    return item ? t(item.labelKey) : t("main.section.workspace");
  }

  function sectionCount(section: ThreadSurfaceSection): number {
    if (section === "workspace") {
      return workspaceItems().length;
    }

    if (section === "base") {
      const capabilityCount = mainWindow.shared?.data?.capabilities?.capabilities?.length ?? 0;
      const assetCount = mainWindow.shared?.data?.hall?.assets?.length ?? 0;
      const builtinCount = mainWindow.shared?.data?.hall?.packs?.builtin?.length ?? 0;
      const userCount = mainWindow.shared?.data?.hall?.packs?.user?.length ?? 0;
      const siteCount = mainWindow.shared?.data?.hall?.sites?.length ?? 0;
      return capabilityCount + assetCount + builtinCount + userCount + siteCount;
    }

    return mainWindow.shared?.data?.neighbor?.neighbors?.length ?? 0;
  }

  function runtimeSummaryLabel(): string {
    const runtimeStatus = mainWindow.shared?.data?.hall?.runtime?.summary?.status ?? "";
    if (runtimeStatus === "ok") {
      return t("main.runtime.ok");
    }
    if (runtimeStatus) {
      return `runtime ${runtimeStatus}`;
    }
    return t("main.runtime.ready");
  }

  function baseToneClass(tone: "pass" | "warning" | "error" | "muted"): string {
    if (tone === "pass") {
      return "border-[#d7ead8] bg-[#edf8ef] text-[#1f6a33]";
    }
    if (tone === "warning") {
      return "border-[#eadfb7] bg-[#fff7df] text-[#8b6400]";
    }
    if (tone === "error") {
      return "border-[#eccfca] bg-[#fff0ee] text-[#8b3a2f]";
    }
    return "border-black/8 bg-[#f3f1eb] text-black/55";
  }

  function capabilitySourceLabel(source?: string): string {
    if (source === "api") {
      return t("main.base.source.api");
    }
    if (source === "local") {
      return t("main.base.source.local");
    }
    if (source === "tmux") {
      return t("main.base.source.tmux");
    }
    return t("main.base.source.none");
  }

  function assetSourceLabel(source?: string): string {
    if (source === "service") {
      return t("main.base.asset.service");
    }
    if (source === "runner") {
      return t("main.base.asset.runner");
    }
    return t("main.base.asset.local");
  }

  function runtimeCategoryLabel(key?: string, fallback?: string): string {
    if (key === "daemon") {
      return t("main.base.category.daemon");
    }
    if (key === "deps") {
      return t("main.base.category.deps");
    }
    if (key === "runner") {
      return t("main.base.category.runner");
    }
    if (key === "inbound") {
      return t("main.base.category.inbound");
    }
    return fallback || key || t("main.summary.none");
  }

  function hallRuntimeCategory(key: string) {
    return (mainWindow.shared?.data?.hall?.runtime?.categories ?? []).find((entry) => entry.key === key) ?? null;
  }

  function hallAssetById(id: string) {
    return (mainWindow.shared?.data?.hall?.assets ?? []).find((entry) => entry.id === id) ?? null;
  }

  function baseVitalEntries() {
    const categories = mainWindow.shared?.data?.hall?.runtime?.categories ?? [];
    const priorityKeys = ["daemon", "deps", "runner", "inbound"];
    const priority = priorityKeys
      .map((key) => categories.find((entry) => entry.key === key))
      .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
    const issues = categories.filter((entry) => entry.status && entry.status !== "pass" && !priorityKeys.includes(entry.key ?? ""));
    return [...priority, ...issues].slice(0, 4);
  }

  function baseCapabilityCards(): BaseCapabilityCard[] {
    const capabilities = mainWindow.shared?.data?.capabilities?.capabilities ?? [];
    return capabilities.map((entry) => {
      const missingAsset = entry.id === "tts"
        ? hallAssetById("qwen-tts")
        : entry.id === "asr"
          ? hallAssetById("whisper")
          : null;
      const hasUnifiedTruth = entry.note !== "当前无统一真相源";
      let statusLabel = t("main.base.state.unavailable");
      let actionLabel = t("main.base.action.configure");
      let tone: BaseCapabilityCard["tone"] = "warning";

      if (entry.configured) {
        statusLabel = t("main.base.state.available");
        actionLabel = t("main.base.action.ready");
        tone = "pass";
      } else if (missingAsset && missingAsset.status !== "installed") {
        actionLabel = t("main.base.action.install");
        tone = missingAsset.status === "broken" ? "error" : "warning";
      } else if (!hasUnifiedTruth) {
        actionLabel = t("main.base.source.none");
        tone = "muted";
      } else if ((entry.note ?? "").includes("tmux")) {
        tone = "muted";
      }

      return {
        id: entry.id ?? "",
        title: entry.title ?? "",
        statusLabel,
        actionLabel,
        sourceLabel: capabilitySourceLabel(entry.source),
        engineLabel: entry.model?.trim() || t("main.summary.none"),
        missingLabel: missingAsset?.summary || entry.note?.trim() || t("main.summary.none"),
        tone,
      };
    });
  }

  function baseAssetCards(): BaseAssetCard[] {
    return (mainWindow.shared?.data?.hall?.assets ?? []).map((entry) => ({
      id: entry.id ?? "",
      title: entry.title ?? "",
      sourceLabel: assetSourceLabel(entry.source),
      statusLabel: entry.status === "installed"
        ? t("main.base.state.installed")
        : entry.status === "broken"
          ? t("main.base.state.broken")
          : t("main.base.state.missing"),
      actionLabel: entry.action === "configure"
        ? t("main.base.action.configure")
        : entry.action === "install"
          ? t("main.base.action.install")
          : t("main.base.action.ready"),
      summary: entry.summary?.trim() || t("main.summary.none"),
      hint: entry.hint?.trim() || t("main.summary.none"),
      tone: entry.status === "installed" ? "pass" : entry.status === "broken" ? "error" : "warning",
    }));
  }

  function isBaseWideLayout(): boolean {
    return mainWindow.section === "base" && !isRightPanelCollapsed;
  }

  function fmtDate(iso?: string): string {
    if (!iso) {
      return "—";
    }

    try {
      return new Date(iso).toLocaleString(rendererLocaleTag(), {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return iso;
    }
  }

  function isCollapsed(key: string): boolean {
    return mainWindow.collapsedSections.has(key);
  }

  function threadSourceLabel(source?: string): string {
    if (source === "web") {
      return t("main.transport.web");
    }
    if (source === "feishu") {
      return t("main.transport.feishu");
    }
    if (source === "neighbor") {
      return t("main.transport.neighbor");
    }
    return source || t("main.transport.unknown");
  }

  function currentPackCount(): number {
    const builtinCount = mainWindow.shared?.data?.hall?.packs?.builtin?.length ?? 0;
    const userCount = mainWindow.shared?.data?.hall?.packs?.user?.length ?? 0;
    return builtinCount + userCount;
  }

  function currentCapabilityCount(): number {
    return mainWindow.shared?.data?.capabilities?.capabilities?.length ?? 0;
  }

  function formatEntrySummary(entry: unknown): string {
    if (typeof entry === "string") {
      return entry;
    }

    if (typeof entry === "number" || typeof entry === "boolean") {
      return String(entry);
    }

    if (entry && typeof entry === "object") {
      const record = entry as Record<string, unknown>;
      const preferred = [
        record.summary,
        record.message,
        record.title,
        record.status,
        record.kind,
        record.type,
      ].find((value) => typeof value === "string" && value.trim().length > 0);

      if (typeof preferred === "string") {
        return preferred;
      }

      return JSON.stringify(record);
    }

    return t("main.summary.none");
  }

  function recentStatusEntries(): string[] {
    return (mainWindow.thread?.data?.workStatus?.recentEntries ?? [])
      .slice(0, 3)
      .map((entry) => formatEntrySummary(entry));
  }

  function recentMailboxEntries(): string[] {
    return (mainWindow.shared?.data?.neighbor?.mailbox?.entries ?? [])
      .slice(0, 3)
      .map((entry) => formatEntrySummary(entry));
  }

  function workbenchGridClass(): string {
    if (isBaseWideLayout()) {
      if (isLeftPanelCollapsed) {
        return "grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)]";
      }
      return "grid min-h-0 flex-1 grid-cols-[248px_minmax(0,1fr)]";
    }

    if (isLeftPanelCollapsed && isRightPanelCollapsed) {
      return "grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)]";
    }

    if (isLeftPanelCollapsed) {
      return "grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_292px]";
    }

    if (isRightPanelCollapsed) {
      return "grid min-h-0 flex-1 grid-cols-[248px_minmax(0,1fr)]";
    }

    return "grid min-h-0 flex-1 grid-cols-[248px_minmax(0,1fr)_292px]";
  }

  function headerGridClass(): string {
    if (isBaseWideLayout()) {
      if (isLeftPanelCollapsed) {
        return "grid grid-cols-[minmax(0,1fr)] items-center border-b border-black/8 bg-white";
      }
      return "grid grid-cols-[248px_minmax(0,1fr)] items-center border-b border-black/8 bg-white";
    }

    if (isLeftPanelCollapsed && isRightPanelCollapsed) {
      return "grid grid-cols-[148px_minmax(0,1fr)_40px] items-center border-b border-black/8 bg-white";
    }

    if (isLeftPanelCollapsed) {
      return "grid grid-cols-[148px_minmax(0,1fr)_292px] items-center border-b border-black/8 bg-white";
    }

    if (isRightPanelCollapsed) {
      return "grid grid-cols-[248px_minmax(0,1fr)_40px] items-center border-b border-black/8 bg-white";
    }

    return "grid grid-cols-[248px_minmax(0,1fr)_292px] items-center border-b border-black/8 bg-white";
  }

  function threadViewportWidthClass(): string {
    if (mainWindow.section === "base") {
      return "w-full max-w-[1180px]";
    }

    if (isLeftPanelCollapsed && isRightPanelCollapsed) {
      return "w-full max-w-[1180px]";
    }

    if (isLeftPanelCollapsed || isRightPanelCollapsed) {
      return "w-full max-w-[960px]";
    }

    return "w-full max-w-[760px]";
  }

  ////// composer
  async function refreshThreadAfterSubmit(params: {
    workspace: string;
    workspacePath: string;
    threadId: string;
  }): Promise<void> {
    const threadKey = buildThreadKey(params.workspacePath, params.threadId);

    try {
      const refreshedThread = await bridge.runCommand<typeof mainWindow.thread>({
        command: "thread",
        workspace: params.workspace,
        threadId: params.threadId,
      });

      const currentThreadKey = buildThreadKey(
        mainWindow.selectedWorkspacePath,
        mainWindow.selectedThreadId,
      );
      if (currentThreadKey !== threadKey) {
        return;
      }

      mainWindow.thread = refreshedThread ?? null;

      const messages = mainWindow.thread?.data?.thread?.messages ?? [];
      const latestMessage = messages[messages.length - 1];
      if (!latestMessage || latestMessage.assistant) {
        pendingComposerThreads.delete(threadKey);
        pendingComposerErrors.delete(threadKey);
      }
    } catch (error) {
      console.error("Composer submit reload error:", error);
    }
  }

  async function submitComposer(): Promise<void> {
    const text = composerInput.trim();
    if (!text || isSubmitting || !mainWindow.selectedWorkspacePath || !mainWindow.selectedThreadId) {
      return;
    }

    const threadKey = buildThreadKey(
      mainWindow.selectedWorkspacePath,
      mainWindow.selectedThreadId,
    );
    const selectedWorkspace = mainWindow.selectedWorkspace;
    const selectedWorkspacePath = mainWindow.selectedWorkspacePath;
    const selectedThreadId = mainWindow.selectedThreadId;
    isSubmitting = true;
    pendingComposerErrors.delete(threadKey);

    try {
      await bridge.sendThreadInput({
        workspacePath: selectedWorkspacePath,
        threadId: selectedThreadId,
        text,
      });

      composerInput = "";
      pendingComposerThreads.add(threadKey);
      void refreshThreadAfterSubmit({
        workspace: selectedWorkspace,
        workspacePath: selectedWorkspacePath,
        threadId: selectedThreadId,
      });
    } catch (error) {
      pendingComposerThreads.delete(threadKey);
      const errorMessage = error instanceof Error ? error.message : String(error);
      pendingComposerErrors.set(threadKey, errorMessage);
    } finally {
      isSubmitting = false;
    }
  }

  function handleComposerKeydown(event: KeyboardEvent): void {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submitComposer();
    }
  }
</script>

<div class="grid h-screen grid-rows-[46px_minmax(0,1fr)] bg-[#f3f4f6] text-[#1b1b1d] select-none">
  <header class={headerGridClass()}>
    <div class="app-region-drag flex h-full items-center justify-end border-r border-black/8 px-3">
      <button
        type="button"
        class="window-back-icon app-region-no-drag inline-flex size-7 items-center justify-center rounded-[8px] border border-black/8 bg-white transition hover:bg-black/[0.03] disabled:opacity-35"
        onclick={toggleLeftPanel}
        aria-label={isLeftPanelCollapsed ? t("main.left.expand") : t("main.left.collapse")}
      >
        <img
          src={isLeftPanelCollapsed ? arrowRightLineIcon : arrowLeftLineIcon}
          alt=""
          class="size-4 shrink-0 opacity-80"
        />
      </button>
    </div>

    <div class="app-region-drag flex h-full items-center justify-between gap-4 px-4">
      <div class="min-w-0">
        <p class="text-[11px] font-semibold uppercase tracking-[0.18em] text-black/28">Agata</p>
        <p class="truncate text-[12px] italic text-[#7a8090]">
          {currentWorkbenchPath()}
        </p>
      </div>

      <div class="shrink-0 flex items-center gap-2 text-[11px] text-black/45">
        <span>{runtimeSummaryLabel()}</span>
        <span>·</span>
        <span>{t("main.runtime.connected")}</span>
      </div>
    </div>

    <div class="app-region-drag flex h-full items-center justify-end gap-2 border-l border-black/8 px-3">
      <button
        type="button"
        class="window-expand-icon app-region-no-drag inline-flex size-7 items-center justify-center rounded-[8px] border border-black/8 bg-white transition hover:bg-black/[0.03] disabled:opacity-35"
        onclick={toggleRightPanel}
        aria-label={isRightPanelCollapsed ? t("main.right.expand") : t("main.right.collapse")}
      >
        <img
          src={isRightPanelCollapsed ? arrowLeftLineIcon : arrowRightLineIcon}
          alt=""
          class="size-4 shrink-0 opacity-80"
        />
      </button>
    </div>
  </header>

  <div class={workbenchGridClass()}>
    {#if !isLeftPanelCollapsed}
      <aside class="flex min-h-0 flex-col border-r border-black/8 bg-[#efefef]">
          <div class="border-b border-black/6 px-3 py-3">
            <nav class="space-y-1">
              {#each SECTION_ITEMS as item}
                <button
                  type="button"
                  class="flex w-full items-center justify-between rounded-[12px] px-2.5 py-2 text-left transition-colors {mainWindow.section === item.section
                    ? 'bg-white text-[#1a1a1c] shadow-[0_1px_0_rgba(0,0,0,0.03)]'
                    : 'text-black/60 hover:bg-white/70'}"
                  onclick={() => switchSection(item.section)}
                >
                  <span class="flex items-center gap-2">
                    <img src={item.icon} alt="" class="size-4 shrink-0 opacity-80" />
                    <span class="text-[13px] font-semibold">{t(item.labelKey)}</span>
                  </span>
                  <span class="rounded-full bg-black/[0.04] px-2 py-0.5 text-[11px] text-black/45">
                    {sectionCount(item.section)}
                  </span>
                </button>
              {/each}
            </nav>
          </div>

          <div class="min-h-0 flex-1 overflow-y-auto px-3 py-3">
            <div class="mb-2 flex items-center justify-between">
              <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-black/35">
                {t("main.workspaceList.title")}
              </p>
              <div class="flex items-center gap-2">
                <span class="text-[11px] text-black/35">{workspaceItems().length}</span>
                <button
                  type="button"
                  class="inline-flex size-7 items-center justify-center rounded-[10px] border border-black/8 bg-white text-black/55 transition hover:bg-black/[0.03] hover:text-[#1a1a1c]"
                  onclick={() => void createWorkspaceFromHeader()}
                  aria-label={t("main.workspace.create")}
                >
                  <img src={newWorkspaceIcon} alt="" class="size-4 shrink-0 opacity-75" />
                </button>
              </div>
            </div>

            {#if workspaceItems().length === 0}
              <div class="rounded-[14px] border border-dashed border-black/8 bg-white/70 px-3 py-4 text-[12px] text-black/40">
                {t("main.workspace.empty")}
              </div>
            {:else}
              <div class="space-y-1.5">
                {#each workspaceItems() as workspace}
                  <div class="overflow-hidden rounded-[14px] border transition-colors {workspace.name === mainWindow.selectedWorkspace
                    ? 'border-black/10 bg-white'
                    : 'border-transparent bg-white/65 hover:border-black/8 hover:bg-white'}">
                    <div class="flex items-start gap-3 px-3 py-2.5">
                      <button
                        type="button"
                        class="min-w-0 flex-1 text-left"
                        onclick={() => void selectWorkspace(workspace)}
                      >
                        <div class="min-w-0">
                          <p class="truncate text-[13px] font-semibold text-[#1a1a1c]">{workspace.name}</p>
                          <p class="mt-1 truncate text-[11px] text-black/40">{workspace.path}</p>
                        </div>
                      </button>
                      <div class="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          class="inline-flex size-7 items-center justify-center rounded-[10px] border border-black/8 bg-white text-black/55 transition hover:bg-black/[0.03] hover:text-[#1a1a1c]"
                          onclick={() => void createThreadFromWorkspace(workspace)}
                          aria-label={t("main.thread.createNamed", { value: workspace.name })}
                        >
                          <img src={newThreadIcon} alt="" class="size-4 shrink-0 opacity-75" />
                        </button>
                        <span class="rounded-full bg-black/[0.04] px-2 py-0.5 text-[11px] text-black/45">
                          {workspace.threads.length}
                        </span>
                      </div>
                    </div>

                    {#if workspace.name === mainWindow.selectedWorkspace && workspace.threads.length > 0}
                      <div class="px-2.5 pb-2.5">
                        <div class="space-y-1 rounded-[12px] bg-[#f5f5f6] p-1.5">
                          {#each workspace.threads.slice(0, 8) as thread}
                            <button
                              type="button"
                              class="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-2 text-left text-[12px] transition-colors {thread.threadId === mainWindow.selectedThreadId
                                ? 'bg-white font-medium text-[#1a1a1c]'
                                : 'text-black/55 hover:bg-white/70 hover:text-[#1a1a1c]'}"
                              onclick={() => void selectThread(workspace, thread.threadId)}
                            >
                              <div class="min-w-0 flex-1">
                                <div class="truncate">{thread.title || thread.threadId}</div>
                                <div class="mt-0.5 text-[10px] uppercase tracking-[0.14em] text-black/30">
                                  {threadSourceLabel(thread.source)}
                                </div>
                              </div>
                            </button>
                          {/each}
                        </div>
                      </div>
                    {/if}
                  </div>
                {/each}
              </div>
            {/if}
          </div>

          <div class="border-t border-black/6 px-3 py-2.5">
            <button
              type="button"
              class="flex h-9 w-full items-center gap-2 rounded-[12px] px-2.5 text-[12px] font-semibold text-black/60 transition hover:bg-white hover:text-[#1a1a1c]"
              onclick={() => void openSettingsWindow()}
            >
              <img src={settingsLineIcon} alt="" class="size-4 shrink-0 opacity-75" />
              <span>{t("main.settings")}</span>
            </button>
          </div>
      </aside>
    {/if}

    <main class:hidden={isBaseWideLayout()} class="flex min-h-0 flex-col bg-white">
      <div class="border-b border-black/8 bg-white px-5 py-4">
          <div class="flex items-start justify-between gap-4">
            <div class="min-w-0">
              <p class="text-[11px] font-semibold uppercase tracking-[0.18em] text-black/35">
                {sectionLabel()}
              </p>
              <h1 class="mt-1 truncate text-[18px] font-semibold tracking-[-0.01em] text-[#161618]">
                {currentThreadTitle()}
              </h1>
              <p class="mt-1 truncate text-[12px] text-black/42">
                {mainWindow.selectedWorkspacePath || t("main.workspace.unselected")}
              </p>
            </div>

            {#if mainWindow.thread?.data?.thread}
              {@const threadData = mainWindow.thread.data.thread}
              <div class="flex flex-col items-end gap-2 text-[11px] text-black/45">
                <div class="flex items-center gap-2">
                  <span class="rounded-full border border-black/8 bg-white px-2.5 py-1 font-medium text-black/48">
                    {threadSourceLabel(threadData.source)}
                  </span>
                  <span class="rounded-full border border-black/8 bg-[#f4f4f5] px-2.5 py-1 font-medium text-[#5f6678]">
                    {threadData.writable ? t("main.thread.writable") : t("main.thread.readonly")}
                  </span>
                </div>
                {#if threadData.lastTurnAt}
                  <span>{fmtDate(threadData.lastTurnAt)}</span>
                {/if}
              </div>
            {/if}
          </div>
        </div>

      <div class="min-h-0 flex-1 overflow-y-auto bg-white px-6 py-5">
          {#if mainWindow.loadState === "loading"}
            <div class="flex h-full items-center justify-center">
              <p class="text-[13px] text-black/40">{t("main.loading.workbench")}</p>
            </div>
          {:else if mainWindow.loadState === "error"}
            <div class="flex h-full items-center justify-center">
              <div class="rounded-[16px] border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-600">
                {mainWindow.loadingError}
              </div>
            </div>
          {:else if !mainWindow.thread?.data?.thread}
            <div class="flex h-full items-center justify-center">
              <div class="rounded-[18px] border border-dashed border-black/8 bg-white px-5 py-6 text-center">
                <p class="text-[13px] font-semibold text-[#1a1a1c]">{t("main.thread.none")}</p>
                <p class="mt-1 text-[12px] text-black/42">{t("main.thread.noneHint")}</p>
              </div>
            </div>
          {:else}
            <div class={`mx-auto flex ${threadViewportWidthClass()} flex-col gap-4`}>
              {#if (mainWindow.thread.data.thread.messages ?? []).length === 0}
                <div class="rounded-[18px] border border-dashed border-black/8 bg-[#fbfbfc] px-5 py-6 text-center">
                  <p class="text-[13px] font-semibold text-[#1a1a1c]">{t("main.thread.new")}</p>
                  <p class="mt-1 text-[12px] text-black/42">{t("main.thread.newHint")}</p>
                </div>
              {:else}
                {#each mainWindow.thread.data.thread.messages ?? [] as message, index}
                  <div class="space-y-2">
                    <div class="text-[10px] uppercase tracking-[0.16em] text-black/28">
                      {t("main.turn", { value: index + 1 })}
                    </div>

                    {#if message.user}
                      <div class="flex justify-end">
                        <div class="max-w-[82%] rounded-[18px] rounded-tr-[6px] bg-[#f0f1f4] px-4 py-3 text-[13px] leading-6 text-[#171719]">
                          <p class="whitespace-pre-wrap">{message.user}</p>
                        </div>
                      </div>
                    {/if}

                    {#if message.assistant}
                      <div class="flex justify-start">
                        <div class="max-w-[82%] rounded-[18px] rounded-tl-[6px] bg-white px-4 py-3 text-[13px] leading-6 text-[#171719]">
                          <p class="whitespace-pre-wrap">{message.assistant}</p>
                        </div>
                      </div>
                    {/if}
                  </div>
                {/each}
              {/if}
            </div>
          {/if}
        </div>

      {#if mainWindow.thread?.data?.thread?.writable}
        {@const threadKey = buildThreadKey(mainWindow.selectedWorkspacePath, mainWindow.selectedThreadId)}
        {@const isPending = pendingComposerThreads.has(threadKey)}
        {@const isComposerLocked = isPending || isSubmitting}
        {@const composerError = pendingComposerErrors.get(threadKey)}
        <div class="border-t border-black/8 bg-white px-5 py-3">
          <div class={`mx-auto flex ${threadViewportWidthClass()} items-end gap-3 rounded-[14px] border border-black/8 bg-[#fbfbfc] px-3 py-2.5`}>
            <div class="min-w-0 flex-1">
              {#if isPending}
                <p class="mb-1 text-[12px] text-black/42">{t("main.pendingReply")}</p>
              {/if}
              {#if composerError}
                <p class="mb-1 text-[12px] text-red-500">{composerError}</p>
              {/if}

              <textarea
                class="min-h-[72px] w-full resize-none bg-transparent text-[13px] leading-6 text-[#171719] outline-none placeholder:text-black/28 disabled:text-black/30"
                placeholder={t("main.composer.placeholder")}
                bind:value={composerInput}
                onkeydown={handleComposerKeydown}
                disabled={isComposerLocked}
              ></textarea>

              <div class="mt-1 flex items-center gap-2">
                <Popover.Root bind:open={composerArmOpen} onOpenChange={handleComposerArmOpenChange}>
                  <Popover.Trigger
                    aria-label={t("main.arm.switch")}
                    class="inline-flex h-7 max-w-full items-center gap-2 rounded-full border border-black/10 bg-white px-2.5 text-[11px] font-medium text-[#171719] transition hover:bg-[#f4f5f7]"
                  >
                    <img src={baseLineIcon} alt="" class="h-3.5 w-3.5 shrink-0 opacity-80" />
                    <span class="truncate">{composerArmButtonLabel()}</span>
                    <img src={chevronDownIcon} alt="" class="h-3.5 w-3.5 shrink-0 opacity-60" />
                  </Popover.Trigger>

                  <Popover.Portal>
                    <Popover.Content
                      side="top"
                      align="start"
                      sideOffset={10}
                      class="z-50 w-[260px] overflow-hidden rounded-[14px] border border-[#d7d8dc] bg-white shadow-[0_16px_40px_rgba(15,23,42,0.16)] outline-none"
                    >
                      <div class="border-b border-[#ececf0] px-3 py-2.5">
                        <p class="text-[12px] font-semibold text-[#111111]">{t("main.arm.switch")}</p>
                        <p class="mt-1 text-[11px] text-black/45">{t("main.arm.scope")}</p>
                        <label class="mt-2 flex items-center gap-2 rounded-[10px] border border-[#e4e5e8] bg-[#f7f7f8] px-2.5 py-2">
                          <img src={searchLineIcon} alt="" class="h-3.5 w-3.5 shrink-0 opacity-45" />
                          <input
                            bind:value={composerModelQuery}
                            class="w-full bg-transparent text-[12px] text-[#111111] outline-none placeholder:text-black/28"
                            placeholder={t("main.arm.search")}
                          />
                        </label>
                      </div>

                      {#if composerArmState === "loading"}
                        <div class="px-3 py-4 text-[12px] text-black/45">{t("main.arm.loading")}</div>
                      {:else if composerArmState === "error"}
                        <div class="px-3 py-4 text-[12px] text-red-500">{composerArmError || t("main.arm.loadFailed")}</div>
                      {:else if filteredComposerArmItems.length === 0}
                        <div class="px-3 py-4 text-[12px] text-black/45">{t("main.arm.none")}</div>
                      {:else}
                        <div class="max-h-[320px] overflow-auto py-1.5">
                          {#each filteredComposerArmItems as item (item.key)}
                            {@const selected = currentThreadRuntime().kind === item.kind && currentThreadRuntime().provider === item.provider}
                            <button
                              type="button"
                              class={`flex w-full items-start justify-between gap-3 px-3 py-2 text-left transition ${
                                selected
                                  ? "bg-[#f1f2f4] text-[#111111]"
                                  : "text-[#171719] hover:bg-[#f7f8fa]"
                              }`}
                              onclick={() => void applyComposerArmSelection(item.kind, item.provider)}
                              disabled={isSavingComposerArm}
                            >
                              <div class="min-w-0">
                                <p class="truncate text-[12px] font-semibold">{item.label}</p>
                                {#if item.note}
                                  <p class="mt-0.5 text-[10px] text-black/40">{item.note}</p>
                                {/if}
                              </div>
                              {#if selected}
                                <span class="shrink-0 text-[10px] font-medium text-black/40">{t("main.current")}</span>
                              {/if}
                            </button>
                          {/each}
                        </div>
                      {/if}
                    </Popover.Content>
                  </Popover.Portal>
                </Popover.Root>

                <Popover.Root bind:open={composerModelOpen} onOpenChange={handleComposerModelOpenChange}>
                  <Popover.Trigger
                    aria-label={t("main.model.switch")}
                    disabled={!canOpenComposerModelSwitcher()}
                    class={`inline-flex h-7 max-w-full items-center gap-2 rounded-full border px-2.5 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-45 ${
                      currentBrainModel()
                        ? "border-black/10 bg-white text-[#171719] hover:bg-[#f4f5f7]"
                        : "border-[#f0c36d] bg-[#fff7e7] text-[#8a5a00] hover:bg-[#fff1cf]"
                    }`}
                  >
                    <img src={brainLineIcon} alt="" class="h-3.5 w-3.5 shrink-0 opacity-80" />
                    <span class="truncate">{composerModelButtonLabel()}</span>
                    <img src={chevronDownIcon} alt="" class="h-3.5 w-3.5 shrink-0 opacity-60" />
                  </Popover.Trigger>

                  <Popover.Portal>
                    <Popover.Content
                      side="top"
                      align="start"
                      sideOffset={10}
                      class="z-50 w-[280px] overflow-hidden rounded-[14px] border border-[#d7d8dc] bg-white shadow-[0_16px_40px_rgba(15,23,42,0.16)] outline-none"
                    >
                      <div class="border-b border-[#ececf0] px-3 py-2.5">
                        <p class="text-[12px] font-semibold text-[#111111]">{t("main.model.switch")}</p>
                        <p class="mt-1 text-[11px] text-black/45">{t("main.model.scope")}</p>
                        <label class="mt-2 flex items-center gap-2 rounded-[10px] border border-[#e4e5e8] bg-[#f7f7f8] px-2.5 py-2">
                          <img src={searchLineIcon} alt="" class="h-3.5 w-3.5 shrink-0 opacity-45" />
                          <input
                            bind:value={composerModelQuery}
                            class="w-full bg-transparent text-[12px] text-[#111111] outline-none placeholder:text-black/28"
                            placeholder={t("main.model.search")}
                          />
                        </label>
                      </div>

                      {#if composerModelState === "loading"}
                        <div class="px-3 py-4 text-[12px] text-black/45">{t("main.model.loading")}</div>
                      {:else if composerModelState === "error"}
                        <div class="px-3 py-4 text-[12px] text-red-500">{composerModelError || t("main.model.loadFailed")}</div>
                      {:else if !hasAnyComposerModelCandidate()}
                        <div class="px-3 py-4 text-[12px] text-black/45">{t("main.model.none")}</div>
                      {:else if !hasComposerModelMatch}
                        <div class="px-3 py-4 text-[12px] text-black/45">{t("main.model.noMatch")}</div>
                      {:else}
                        <div class="max-h-[320px] overflow-auto py-1.5">
                          {#if composerModelClearVisible}
                            <button
                              type="button"
                              class="flex w-full items-start justify-between gap-3 px-3 py-2 text-left text-[#171719] transition hover:bg-[#f7f8fa]"
                              onclick={() => void applyComposerModelSelection(CLEAR_COMPOSER_MODEL_VALUE)}
                              disabled={isSavingComposerModel}
                            >
                              <div class="min-w-0">
                                <p class="truncate text-[12px] font-semibold">{composerModelClearLabel()}</p>
                                <p class="mt-0.5 text-[10px] text-black/40">{composerModelClearNote()}</p>
                              </div>
                            </button>
                          {/if}

                          {#each filteredComposerModelItems as item (item.key)}
                            {@const selected = item.value === currentBrainModel()}
                            <button
                              type="button"
                              class={`flex w-full items-start justify-between gap-3 px-3 py-2 text-left transition ${
                                selected
                                  ? "bg-[#f1f2f4] text-[#111111]"
                                  : "text-[#171719] hover:bg-[#f7f8fa]"
                              }`}
                              onclick={() => void applyComposerModelSelection(item.value)}
                              disabled={isSavingComposerModel}
                            >
                              <div class="min-w-0">
                                <p class="truncate text-[12px] font-semibold">{item.label}</p>
                                {#if item.note}
                                  <p class="mt-0.5 text-[10px] text-black/40">{item.note}</p>
                                {/if}
                              </div>
                              {#if selected}
                                <span class="shrink-0 text-[10px] font-medium text-black/40">{t("main.current")}</span>
                              {/if}
                            </button>
                          {/each}
                        </div>
                      {/if}
                    </Popover.Content>
                  </Popover.Portal>
                </Popover.Root>
              </div>
            </div>

            <button
              type="button"
              class="inline-flex h-8 shrink-0 items-center rounded-full bg-[#111214] px-3.5 text-[12px] font-semibold text-white transition hover:bg-[#27282c] disabled:bg-black/18 disabled:text-white/80"
              onclick={() => void submitComposer()}
              disabled={isComposerLocked || !composerInput.trim()}
              title={t("main.composer.sendHint")}
            >
              {t("main.composer.send")}
            </button>
          </div>
        </div>
      {:else if mainWindow.thread?.data?.thread}
        <div class="border-t border-black/8 bg-white px-5 py-4">
          <div class={`mx-auto ${threadViewportWidthClass()} text-[12px] text-black/42`}>
            {t("main.composer.readonly")}
          </div>
        </div>
      {/if}
    </main>

    {#if !isRightPanelCollapsed}
      <aside class={`flex min-h-0 flex-col ${isBaseWideLayout() ? "bg-white" : "border-l border-black/8 bg-[#fafafa]"}`}>
          <div class="min-h-0 flex-1 overflow-y-auto px-3 py-4">
            {#if mainWindow.section === "workspace"}
              {@const workspaceInfoKey = observerSectionKey("workspace-info")}
              {@const contactsInfoKey = observerSectionKey("contacts-info")}
              {@const threadInfoKey = observerSectionKey("thread-info")}
              {@const activeWorkspace = selectedWorkspaceItem()}
              {@const statusEntries = recentStatusEntries()}
              <div class="space-y-3">
                <section class="overflow-hidden border-b border-black/8 bg-transparent">
                  <button
                    type="button"
                    class="flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
                    onclick={() => toggleSection(workspaceInfoKey)}
                  >
                    <div>
                      <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-black/35">
                        {t("main.workspace.current")}
                      </p>
                      <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                        {mainWindow.selectedWorkspace || t("main.none")}
                      </p>
                    </div>
                    <img
                      src={chevronDownIcon}
                      alt=""
                      class="size-4 shrink-0 opacity-55 transition-transform {isCollapsed(workspaceInfoKey) ? '-rotate-90' : ''}"
                    />
                  </button>

                  {#if !isCollapsed(workspaceInfoKey)}
                    <div class="border-t border-black/6 px-3 py-3">
                      <div class="space-y-3 text-[12px]">
                        <div class="space-y-1">
                          <div class="text-black/38">{t("main.path")}</div>
                          <div class="flex items-center gap-2">
                            <p class="min-w-0 flex-1 truncate text-[#1a1a1c]">
                              {mainWindow.selectedWorkspacePath || "—"}
                            </p>
                            {#if mainWindow.selectedWorkspacePath}
                              <button
                                type="button"
                                class="inline-flex size-7 items-center justify-center rounded-[9px] border border-black/8 bg-white transition hover:bg-black/[0.03]"
                                onclick={() => void openPathInFinder(mainWindow.selectedWorkspacePath)}
                                aria-label={t("main.openInFinder")}
                              >
                                <img src={finderLineIcon} alt="" class="size-4 shrink-0 opacity-75" />
                              </button>
                            {/if}
                          </div>
                        </div>

                        <div class="grid grid-cols-2 gap-2">
                          <div class="border border-black/6 bg-white px-3 py-2.5">
                            <p class="text-black/38">{t("main.threads")}</p>
                            <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                              {activeWorkspace?.threads.length ?? 0}
                            </p>
                          </div>
                          <div class="border border-black/6 bg-white px-3 py-2.5">
                            <p class="text-black/38">{t("main.capabilities")}</p>
                            <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                              {currentCapabilityCount()}
                            </p>
                          </div>
                          <div class="border border-black/6 bg-white px-3 py-2.5">
                            <p class="text-black/38">{t("main.packs")}</p>
                            <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                              {currentPackCount()}
                            </p>
                          </div>
                          <div class="border border-black/6 bg-white px-3 py-2.5">
                            <p class="text-black/38">{t("main.memory")}</p>
                            <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                              {mainWindow.shared?.data?.profile?.memory?.enabled ? t("main.memory.enabled") : t("main.memory.disabled")}
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>
                  {/if}
                </section>

                <WorkspaceContactsPanel
                  collapsed={isCollapsed(contactsInfoKey)}
                  envelope={mainWindow.people}
                  onToggle={() => toggleSection(contactsInfoKey)}
                  {fmtDate}
                />

                <section class="overflow-hidden border-b border-black/8 bg-transparent">
                  <button
                    type="button"
                    class="flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
                    onclick={() => toggleSection(threadInfoKey)}
                  >
                    <div>
                      <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-black/35">
                        {t("main.thread.current")}
                      </p>
                      <p class="mt-1 truncate text-[13px] font-semibold text-[#1a1a1c]">
                        {currentThreadTitle()}
                      </p>
                    </div>
                    <img
                      src={chevronDownIcon}
                      alt=""
                      class="size-4 shrink-0 opacity-55 transition-transform {isCollapsed(threadInfoKey) ? '-rotate-90' : ''}"
                    />
                  </button>

                  {#if !isCollapsed(threadInfoKey)}
                    <div class="border-t border-black/6 px-3 py-3">
                      <div class="grid grid-cols-2 gap-2 text-[12px]">
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">{t("main.status")}</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {mainWindow.thread?.data?.thread?.writable ? t("main.thread.writable") : t("main.thread.readonly")}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">{t("main.messages")}</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {mainWindow.thread?.data?.thread?.messages?.length ?? 0}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">{t("main.schedules")}</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {mainWindow.thread?.data?.schedules?.length ?? 0}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">{t("main.updatedAt")}</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {fmtDate(mainWindow.thread?.data?.thread?.lastTurnAt)}
                          </p>
                        </div>
                      </div>

                      {#if statusEntries.length > 0}
                        <div class="mt-3 space-y-2">
                          <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-black/35">
                            {t("main.events.recent")}
                          </p>
                          {#each statusEntries as entry}
                            <div class="border border-black/6 bg-white px-3 py-2.5 text-[12px] leading-5 text-[#1a1a1c]">
                              {entry}
                            </div>
                          {/each}
                        </div>
                      {/if}
                    </div>
                  {/if}
                </section>
              </div>
            {:else if mainWindow.section === "base"}
              {@const runtimeInfoKey = observerSectionKey("runtime-info")}
              {@const capabilityInfoKey = observerSectionKey("capability-info")}
              {@const assetInfoKey = observerSectionKey("asset-info")}
              {@const resourceInfoKey = observerSectionKey("resource-info")}
              <div class="space-y-3">
                <section class="overflow-hidden border-b border-black/8 bg-transparent">
                  <button
                    type="button"
                    class="flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
                    onclick={() => toggleSection(capabilityInfoKey)}
                  >
                    <div>
                      <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-black/35">
                        {t("main.base.capabilityPanel")}
                      </p>
                      <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                        {t("main.base.capabilitySummary")}
                      </p>
                    </div>
                    <img
                      src={chevronDownIcon}
                      alt=""
                      class="size-4 shrink-0 opacity-55 transition-transform {isCollapsed(capabilityInfoKey) ? '-rotate-90' : ''}"
                    />
                  </button>

                  {#if !isCollapsed(capabilityInfoKey)}
                    <div class="border-t border-black/6 px-3 py-3">
                      <div class="grid grid-cols-2 gap-2 text-[12px]">
                        {#each baseCapabilityCards() as capability}
                          <div class="border border-black/6 bg-white px-3 py-2.5">
                            <div class="flex items-start justify-between gap-3">
                              <p class="font-semibold text-[#1a1a1c]">{capability.title}</p>
                              <span class={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${baseToneClass(capability.tone)}`}>
                                {capability.statusLabel}
                              </span>
                            </div>
                            <div class="mt-2 space-y-1 leading-5 text-black/70">
                              <p><span class="text-black/38">{t("main.base.field.source")}:</span> {capability.sourceLabel}</p>
                              <p><span class="text-black/38">{t("main.base.field.engine")}:</span> {capability.engineLabel}</p>
                              <p><span class="text-black/38">{t("main.base.field.missing")}:</span> {capability.missingLabel}</p>
                              <p class="text-black/45">{capability.actionLabel}</p>
                            </div>
                          </div>
                        {/each}
                      </div>
                    </div>
                  {/if}
                </section>

                <section class="overflow-hidden border-b border-black/8 bg-transparent">
                  <button
                    type="button"
                    class="flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
                    onclick={() => toggleSection(assetInfoKey)}
                  >
                    <div>
                      <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-black/35">
                        {t("main.base.assetsPanel")}
                      </p>
                      <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                        {t("main.base.assetsSummary")}
                      </p>
                    </div>
                    <img
                      src={chevronDownIcon}
                      alt=""
                      class="size-4 shrink-0 opacity-55 transition-transform {isCollapsed(assetInfoKey) ? '-rotate-90' : ''}"
                    />
                  </button>

                  {#if !isCollapsed(assetInfoKey)}
                    <div class="border-t border-black/6 px-3 py-3">
                      <div class="grid grid-cols-2 gap-2 text-[12px]">
                        {#each baseAssetCards() as asset}
                          <div class="border border-black/6 bg-white px-3 py-2.5">
                            <div class="flex items-start justify-between gap-3">
                              <p class="font-semibold text-[#1a1a1c]">{asset.title}</p>
                              <span class={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${baseToneClass(asset.tone)}`}>
                                {asset.statusLabel}
                              </span>
                            </div>
                            <div class="mt-2 space-y-1 leading-5 text-black/70">
                              <p><span class="text-black/38">{t("main.base.field.source")}:</span> {asset.sourceLabel}</p>
                              <p>{asset.summary}</p>
                              <p><span class="text-black/38">{t("main.base.field.missing")}:</span> {asset.hint}</p>
                              <p class="text-black/45">{asset.actionLabel}</p>
                            </div>
                          </div>
                        {/each}
                      </div>
                    </div>
                  {/if}
                </section>

                <section class="overflow-hidden border-b border-black/8 bg-transparent">
                  <button
                    type="button"
                    class="flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
                    onclick={() => toggleSection(resourceInfoKey)}
                  >
                    <div>
                      <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-black/35">
                        {t("main.base.resourcesPanel")}
                      </p>
                      <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                        {t("main.base.resourcesSummary")}
                      </p>
                    </div>
                    <img
                      src={chevronDownIcon}
                      alt=""
                      class="size-4 shrink-0 opacity-55 transition-transform {isCollapsed(resourceInfoKey) ? '-rotate-90' : ''}"
                    />
                  </button>

                  {#if !isCollapsed(resourceInfoKey)}
                    <div class="border-t border-black/6 px-3 py-3">
                      <div class="grid grid-cols-3 gap-2 text-[12px]">
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">{t("main.base.builtin")}</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {mainWindow.shared?.data?.hall?.packs?.builtin?.length ?? 0}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">{t("main.base.user")}</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {mainWindow.shared?.data?.hall?.packs?.user?.length ?? 0}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">{t("main.base.sites")}</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {mainWindow.shared?.data?.hall?.sites?.length ?? 0}
                          </p>
                        </div>
                      </div>
                    </div>
                  {/if}
                </section>

                <section class="overflow-hidden border-b border-black/8 bg-transparent">
                  <button
                    type="button"
                    class="flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
                    onclick={() => toggleSection(runtimeInfoKey)}
                  >
                    <div>
                      <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-black/35">
                        {t("main.base.vitalsPanel")}
                      </p>
                      <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                        {t("main.base.vitalsSummary")}
                      </p>
                    </div>
                    <img
                      src={chevronDownIcon}
                      alt=""
                      class="size-4 shrink-0 opacity-55 transition-transform {isCollapsed(runtimeInfoKey) ? '-rotate-90' : ''}"
                    />
                  </button>

                  {#if !isCollapsed(runtimeInfoKey)}
                    {@const runtime = mainWindow.shared?.data?.hall?.runtime}
                    <div class="border-t border-black/6 px-3 py-3">
                      <div class="grid grid-cols-2 gap-2 text-[12px]">
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">{t("main.base.version")}</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {runtime?.appVersion ?? "—"}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">{t("main.base.daemon")}</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {hallRuntimeCategory("daemon")?.message ?? runtime?.summary?.status ?? "—"}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">{t("main.base.warnings")}</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {runtime?.summary?.warnings ?? 0}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">{t("main.base.errors")}</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {runtime?.summary?.errors ?? 0}
                          </p>
                        </div>
                      </div>
                      <div class="mt-3 space-y-2 text-[12px]">
                        {#each baseVitalEntries() as entry}
                          <div class="border border-black/6 bg-white px-3 py-2.5">
                            <div class="flex items-start justify-between gap-3">
                              <p class="font-semibold text-[#1a1a1c]">
                                {runtimeCategoryLabel(entry.key, entry.name)}
                              </p>
                              <span class={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${baseToneClass(entry.status === "error" ? "error" : entry.status === "warning" ? "warning" : "pass")}`}>
                                {entry.status ?? "—"}
                              </span>
                            </div>
                            <p class="mt-1 leading-5 text-black/70">{entry.message ?? "—"}</p>
                            {#if entry.fixHint}
                              <p class="mt-1 leading-5 text-black/45">{entry.fixHint}</p>
                            {/if}
                          </div>
                        {/each}
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">{t("main.base.logPath")}</p>
                          <p class="mt-1 break-all text-[12px] leading-5 text-[#1a1a1c]">
                            {runtime?.logPath ?? "—"}
                          </p>
                        </div>
                      </div>
                    </div>
                  {/if}
                </section>
              </div>
            {:else}
              {@const neighborInfoKey = observerSectionKey("neighbor-info")}
              {@const mailboxInfoKey = observerSectionKey("mailbox-info")}
              {@const mailboxEntries = recentMailboxEntries()}
              <div class="space-y-3">
                <section class="overflow-hidden border-b border-black/8 bg-transparent">
                  <button
                    type="button"
                    class="flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
                    onclick={() => toggleSection(neighborInfoKey)}
                  >
                    <div>
                      <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-black/35">
                        {t("main.neighbor.panel")}
                      </p>
                      <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                        {t("main.neighbor.summary")}
                      </p>
                    </div>
                    <img
                      src={chevronDownIcon}
                      alt=""
                      class="size-4 shrink-0 opacity-55 transition-transform {isCollapsed(neighborInfoKey) ? '-rotate-90' : ''}"
                    />
                  </button>

                  {#if !isCollapsed(neighborInfoKey)}
                    {@const neighbor = mainWindow.shared?.data?.neighbor}
                    <div class="border-t border-black/6 px-3 py-3">
                      <div class="grid grid-cols-2 gap-2 text-[12px]">
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">{t("main.neighbor.reachable")}</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {neighbor?.summary?.reachableCount ?? 0}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">{t("main.neighbor.unread")}</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {neighbor?.summary?.unreadCount ?? 0}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">{t("main.neighbor.count")}</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {neighbor?.neighbors?.length ?? 0}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">{t("main.neighbor.lastMessage")}</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {fmtDate(neighbor?.summary?.lastMessageAt)}
                          </p>
                        </div>
                      </div>
                    </div>
                  {/if}
                </section>

                <section class="overflow-hidden border-b border-black/8 bg-transparent">
                  <button
                    type="button"
                    class="flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
                    onclick={() => toggleSection(mailboxInfoKey)}
                  >
                    <div>
                      <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-black/35">
                        {t("main.mailbox.panel")}
                      </p>
                      <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                        {t("main.mailbox.summary")}
                      </p>
                    </div>
                    <img
                      src={chevronDownIcon}
                      alt=""
                      class="size-4 shrink-0 opacity-55 transition-transform {isCollapsed(mailboxInfoKey) ? '-rotate-90' : ''}"
                    />
                  </button>

                  {#if !isCollapsed(mailboxInfoKey)}
                    <div class="border-t border-black/6 px-3 py-3">
                      {#if mailboxEntries.length > 0}
                        <div class="space-y-2">
                          {#each mailboxEntries as entry}
                            <div class="border border-black/6 bg-white px-3 py-2.5 text-[12px] leading-5 text-[#1a1a1c]">
                              {entry}
                            </div>
                          {/each}
                        </div>
                      {:else}
                        <div class="border border-black/6 bg-white px-3 py-2.5 text-[12px] text-black/42">
                          {t("main.mailbox.empty")}
                        </div>
                      {/if}
                    </div>
                  {/if}
                </section>
              </div>
            {/if}
          </div>
      </aside>
    {/if}
  </div>
</div>
