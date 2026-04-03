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
    label: string;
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

  ////// shell
  const SECTION_ITEMS: SectionItem[] = [
    { section: "neighbor", label: "邻居", icon: neighborLineIcon },
    { section: "base", label: "基座", icon: baseLineIcon },
    { section: "workspace", label: "工作区", icon: workspaceLineIcon },
  ];

  let composerInput = $state("");
  let isSubmitting = $state(false);
  let isLeftPanelCollapsed = $state(false);
  let isRightPanelCollapsed = $state(false);
  let composerModelOpen = $state(false);
  let composerModelItems = $state<Array<{
    key: string;
    value: string;
    label: string;
    note?: string;
    providerId: string;
    providerLabel: string;
  }>>([]);
  let composerModelState = $state<"idle" | "loading" | "loaded" | "error">("idle");
  let composerModelError = $state("");
  let composerModelQuery = $state("");
  let isSavingComposerModel = $state(false);

  const CLEAR_COMPOSER_MODEL_VALUE = "__clear__";
  const CLEAR_COMPOSER_MODEL_LABEL = "清除指定模型";
  const CLEAR_COMPOSER_MODEL_NOTE = "回到未指定状态";

  ////// lifecycle
  onMount(async () => {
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
      const workspaces = await readWorkspaceTree();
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

    mainWindow.selectedWorkspace = workspace.name;
    mainWindow.selectedWorkspacePath = workspace.path;
    mainWindow.selectedThreadId = threadId;
    mainWindow.loadingError = null;
    mainWindow.loadState = "loading";

    try {
      const thread = await bridge.runCommand<typeof mainWindow.thread>({
        command: "thread",
        workspace: workspace.name,
        threadId,
      });
      mainWindow.thread = thread ?? null;
      mainWindow.loadState = "loaded";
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

  function currentBrainModel(): string {
    const model = mainWindow.shared?.data?.capabilities?.capabilities
      ?.find((entry) => entry.id === "brain")
      ?.model
      ?.trim();
    return model && model !== "auto" ? model : "";
  }

  function composerModelButtonLabel(): string {
    return currentBrainModel() || "请指定聊天模型";
  }

  function normalizeComposerModelQuery(value: string): string {
    return value.trim().toLowerCase();
  }

  function resolveProviderModelItems(settingsEnvelope: SettingsEnvelope): Array<{
    key: string;
    value: string;
    label: string;
    note?: string;
    providerId: string;
    providerLabel: string;
  }> {
    const currentModel = currentBrainModel();
    const providerModels = Object.values(settingsEnvelope.data?.providers?.data?.providers ?? {})
      .filter((provider) => provider.enabled !== false && Boolean(provider.id?.trim()))
      .flatMap((provider) =>
        Object.values(provider.models ?? {})
          .filter((entry) => Boolean(entry?.id?.trim()) && entry.enabled !== false)
          .map((entry) => ({
            key: `${provider.id}:${entry.id}`,
            value: entry.id?.trim() ?? "",
            label: entry.name?.trim() || entry.id?.trim() || "",
            note: entry.name?.trim() && entry.name?.trim() !== entry.id?.trim()
              ? entry.id?.trim() ?? ""
              : provider.kind === "local"
                ? "本地提供商"
                : "API 提供商",
            providerId: provider.id?.trim() ?? "",
            providerLabel: provider.name?.trim() || provider.id?.trim() || "",
          })),
      )
      .filter((entry) => entry.value && entry.providerId && entry.providerLabel)
      .sort((left, right) =>
        left.providerLabel.localeCompare(right.providerLabel, "zh-CN")
        || left.label.localeCompare(right.label, "zh-CN"),
      );

    if (currentModel && !providerModels.some((entry) => entry.value === currentModel)) {
      providerModels.unshift({
        key: `current:${currentModel}`,
        value: currentModel,
        label: currentModel,
        note: "当前模型",
        providerId: "__current__",
        providerLabel: "当前选择",
      });
    }

    return providerModels;
  }

  const filteredComposerModelGroups = $derived.by(() => {
    const query = normalizeComposerModelQuery(composerModelQuery);
    const grouped = new Map<string, {
      id: string;
      label: string;
      items: typeof composerModelItems;
    }>();

    for (const item of composerModelItems) {
      if (
        query
        && ![
          item.label,
          item.value,
          item.note,
          item.providerLabel,
          item.providerId,
        ]
          .filter(Boolean)
          .some((candidate) => candidate.toLowerCase().includes(query))
      ) {
        continue;
      }

      const existing = grouped.get(item.providerId);
      if (existing) {
        existing.items.push(item);
        continue;
      }
      grouped.set(item.providerId, {
        id: item.providerId,
        label: item.providerLabel,
        items: [item],
      });
    }

    return Array.from(grouped.values());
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
    return [CLEAR_COMPOSER_MODEL_LABEL, CLEAR_COMPOSER_MODEL_NOTE, currentModel]
      .some((candidate) => candidate.toLowerCase().includes(query));
  });

  const hasComposerModelMatch = $derived(
    composerModelClearVisible || filteredComposerModelGroups.length > 0,
  );

  function hasAnyComposerModelCandidate(): boolean {
    return composerModelItems.length > 0 || Boolean(currentBrainModel());
  }

  async function loadComposerModelItems(): Promise<void> {
    const workspacePath = mainWindow.selectedWorkspacePath.trim();
    if (!workspacePath) {
      composerModelItems = [];
      composerModelState = "error";
      composerModelError = "当前未选择工作区";
      return;
    }

    composerModelState = "loading";
    composerModelError = "";
    try {
      const settingsEnvelope = await bridge.runCommand<SettingsEnvelope>({ command: "settings" });
      composerModelItems = resolveProviderModelItems(settingsEnvelope);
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

  async function applyComposerModelSelection(value: string): Promise<void> {
    const workspacePath = mainWindow.selectedWorkspacePath.trim();
    if (!workspacePath || isSavingComposerModel) {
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
      await bridge.patchWorkspaceCapability({
        workspacePath,
        capabilityId: "brain",
        ...(nextModel ? { model: nextModel } : { clear: true }),
      });
      mainWindow.shared = await bridge.runCommand<typeof mainWindow.shared>({
        command: "shared",
        workspace: workspacePath,
      }) ?? null;
      composerModelOpen = false;
    } catch (error) {
      composerModelError = error instanceof Error ? error.message : String(error);
    } finally {
      isSavingComposerModel = false;
    }
  }

  function currentThreadTitle(): string {
    return mainWindow.thread?.data?.thread?.title ?? mainWindow.selectedThreadId ?? "当前线程";
  }

  function currentWorkbenchPath(): string {
    return `${mainWindow.selectedWorkspace || "workspace"} / ${sectionLabel()} / ${currentThreadTitle()}`;
  }

  function sectionLabel(section = mainWindow.section): string {
    return SECTION_ITEMS.find((item) => item.section === section)?.label ?? "工作区";
  }

  function sectionCount(section: ThreadSurfaceSection): number {
    if (section === "workspace") {
      return workspaceItems().length;
    }

    if (section === "base") {
      const builtinCount = mainWindow.shared?.data?.hall?.packs?.builtin?.length ?? 0;
      const userCount = mainWindow.shared?.data?.hall?.packs?.user?.length ?? 0;
      const siteCount = mainWindow.shared?.data?.hall?.sites?.length ?? 0;
      return builtinCount + userCount + siteCount;
    }

    return mainWindow.shared?.data?.neighbor?.neighbors?.length ?? 0;
  }

  function runtimeSummaryLabel(): string {
    const runtimeStatus = mainWindow.shared?.data?.hall?.runtime?.summary?.status ?? "";
    if (runtimeStatus === "ok") {
      return "runtime 正常";
    }
    if (runtimeStatus) {
      return `runtime ${runtimeStatus}`;
    }
    return "runtime 就绪";
  }

  function fmtDate(iso?: string): string {
    if (!iso) {
      return "—";
    }

    try {
      return new Date(iso).toLocaleString("zh-CN", {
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
      return "web / electron";
    }
    if (source === "feishu") {
      return "feishu";
    }
    if (source === "neighbor") {
      return "neighbor";
    }
    return source || "unknown";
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

    return "暂无";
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
        aria-label={isLeftPanelCollapsed ? "展开左侧内容" : "收起左侧内容"}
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
        <p class="truncate text-[12px] italic text-[#7a8090]">
          {currentWorkbenchPath()}
        </p>
      </div>

      <div class="shrink-0 flex items-center gap-2 text-[11px] text-black/45">
        <span>{runtimeSummaryLabel()}</span>
        <span>·</span>
        <span>线程已连接</span>
      </div>
    </div>

    <div class="app-region-drag flex h-full items-center justify-end gap-2 border-l border-black/8 px-3">
      <button
        type="button"
        class="window-expand-icon app-region-no-drag inline-flex size-7 items-center justify-center rounded-[8px] border border-black/8 bg-white transition hover:bg-black/[0.03] disabled:opacity-35"
        onclick={toggleRightPanel}
        aria-label={isRightPanelCollapsed ? "展开右侧内容" : "收起右侧内容"}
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
                    <span class="text-[13px] font-semibold">{item.label}</span>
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
                Workspaces
              </p>
              <div class="flex items-center gap-2">
                <span class="text-[11px] text-black/35">{workspaceItems().length}</span>
                <button
                  type="button"
                  class="inline-flex size-7 items-center justify-center rounded-[10px] border border-black/8 bg-white text-black/55 transition hover:bg-black/[0.03] hover:text-[#1a1a1c]"
                  onclick={() => void createWorkspaceFromHeader()}
                  aria-label="新建 workspace"
                >
                  <img src={newWorkspaceIcon} alt="" class="size-4 shrink-0 opacity-75" />
                </button>
              </div>
            </div>

            {#if workspaceItems().length === 0}
              <div class="rounded-[14px] border border-dashed border-black/8 bg-white/70 px-3 py-4 text-[12px] text-black/40">
                当前没有工作区。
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
                          aria-label={`${workspace.name} 新建线程`}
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
              <span>设置</span>
            </button>
          </div>
      </aside>
    {/if}

    <main class="flex min-h-0 flex-col bg-white">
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
                {mainWindow.selectedWorkspacePath || "未选择工作区"}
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
                    {threadData.writable ? "writable" : "readonly"}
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
              <p class="text-[13px] text-black/40">正在加载线程工作台…</p>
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
                <p class="text-[13px] font-semibold text-[#1a1a1c]">当前没有线程</p>
                <p class="mt-1 text-[12px] text-black/42">先从左侧工作区选择一个线程。</p>
              </div>
            </div>
          {:else}
            <div class={`mx-auto flex ${threadViewportWidthClass()} flex-col gap-4`}>
              {#if (mainWindow.thread.data.thread.messages ?? []).length === 0}
                <div class="rounded-[18px] border border-dashed border-black/8 bg-[#fbfbfc] px-5 py-6 text-center">
                  <p class="text-[13px] font-semibold text-[#1a1a1c]">新线程已创建</p>
                  <p class="mt-1 text-[12px] text-black/42">直接在下方 composer 输入第一条消息。</p>
                </div>
              {:else}
                {#each mainWindow.thread.data.thread.messages ?? [] as message, index}
                  <div class="space-y-2">
                    <div class="text-[10px] uppercase tracking-[0.16em] text-black/28">
                      turn {index + 1}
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
                <p class="mb-1 text-[12px] text-black/42">正在等待回复…</p>
              {/if}
              {#if composerError}
                <p class="mb-1 text-[12px] text-red-500">{composerError}</p>
              {/if}

              <textarea
                class="min-h-[72px] w-full resize-none bg-transparent text-[13px] leading-6 text-[#171719] outline-none placeholder:text-black/28 disabled:text-black/30"
                placeholder="在这里输入消息"
                bind:value={composerInput}
                onkeydown={handleComposerKeydown}
                disabled={isComposerLocked}
              ></textarea>

              <div class="mt-1 flex items-center gap-2">
                <Popover.Root bind:open={composerModelOpen} onOpenChange={handleComposerModelOpenChange}>
                  <Popover.Trigger
                    aria-label="切换模型"
                    class={`inline-flex h-7 max-w-full items-center gap-2 rounded-full border px-2.5 text-[11px] font-medium transition ${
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
                        <p class="text-[12px] font-semibold text-[#111111]">切换模型</p>
                        <p class="mt-1 text-[11px] text-black/45">只改当前工作区大脑模型。</p>
                        <label class="mt-2 flex items-center gap-2 rounded-[10px] border border-[#e4e5e8] bg-[#f7f7f8] px-2.5 py-2">
                          <img src={searchLineIcon} alt="" class="h-3.5 w-3.5 shrink-0 opacity-45" />
                          <input
                            bind:value={composerModelQuery}
                            class="w-full bg-transparent text-[12px] text-[#111111] outline-none placeholder:text-black/28"
                            placeholder="搜索模型"
                          />
                        </label>
                      </div>

                      {#if composerModelState === "loading"}
                        <div class="px-3 py-4 text-[12px] text-black/45">模型列表加载中</div>
                      {:else if composerModelState === "error"}
                        <div class="px-3 py-4 text-[12px] text-red-500">{composerModelError || "模型列表加载失败"}</div>
                      {:else if !hasAnyComposerModelCandidate()}
                        <div class="px-3 py-4 text-[12px] text-black/45">当前没有可切换模型。</div>
                      {:else if !hasComposerModelMatch}
                        <div class="px-3 py-4 text-[12px] text-black/45">没有匹配模型。</div>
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
                                <p class="truncate text-[12px] font-semibold">{CLEAR_COMPOSER_MODEL_LABEL}</p>
                                <p class="mt-0.5 text-[10px] text-black/40">{CLEAR_COMPOSER_MODEL_NOTE}</p>
                              </div>
                            </button>
                          {/if}

                          {#each filteredComposerModelGroups as group (group.id)}
                            <section class="border-t border-[#ececf0] first:border-t-0">
                              <div class="px-3 pb-1 pt-2">
                                <p class="text-[10px] font-semibold tracking-[0.14em] text-black/34 uppercase">{group.label}</p>
                              </div>
                              {#each group.items as item (item.key)}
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
                                    <span class="shrink-0 text-[10px] font-medium text-black/40">当前</span>
                                  {/if}
                                </button>
                              {/each}
                            </section>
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
              title="Enter 发送，Shift+Enter 换行"
            >
              发送
            </button>
          </div>
        </div>
      {:else if mainWindow.thread?.data?.thread}
        <div class="border-t border-black/8 bg-white px-5 py-4">
          <div class={`mx-auto ${threadViewportWidthClass()} text-[12px] text-black/42`}>
            当前线程为只读，composer 已关闭。
          </div>
        </div>
      {/if}
    </main>

    {#if !isRightPanelCollapsed}
      <aside class="flex min-h-0 flex-col border-l border-black/8 bg-[#fafafa]">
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
                        当前工作区
                      </p>
                      <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                        {mainWindow.selectedWorkspace || "未选择"}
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
                          <div class="text-black/38">路径</div>
                          <div class="flex items-center gap-2">
                            <p class="min-w-0 flex-1 truncate text-[#1a1a1c]">
                              {mainWindow.selectedWorkspacePath || "—"}
                            </p>
                            {#if mainWindow.selectedWorkspacePath}
                              <button
                                type="button"
                                class="inline-flex size-7 items-center justify-center rounded-[9px] border border-black/8 bg-white transition hover:bg-black/[0.03]"
                                onclick={() => void openPathInFinder(mainWindow.selectedWorkspacePath)}
                                aria-label="在 Finder 中打开工作区"
                              >
                                <img src={finderLineIcon} alt="" class="size-4 shrink-0 opacity-75" />
                              </button>
                            {/if}
                          </div>
                        </div>

                        <div class="grid grid-cols-2 gap-2">
                          <div class="border border-black/6 bg-white px-3 py-2.5">
                            <p class="text-black/38">线程</p>
                            <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                              {activeWorkspace?.threads.length ?? 0}
                            </p>
                          </div>
                          <div class="border border-black/6 bg-white px-3 py-2.5">
                            <p class="text-black/38">能力</p>
                            <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                              {currentCapabilityCount()}
                            </p>
                          </div>
                          <div class="border border-black/6 bg-white px-3 py-2.5">
                            <p class="text-black/38">能力包</p>
                            <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                              {currentPackCount()}
                            </p>
                          </div>
                          <div class="border border-black/6 bg-white px-3 py-2.5">
                            <p class="text-black/38">记忆</p>
                            <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                              {mainWindow.shared?.data?.profile?.memory?.enabled ? "启用中" : "关闭"}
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
                        当前线程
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
                          <p class="text-black/38">状态</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {mainWindow.thread?.data?.thread?.writable ? "可写" : "只读"}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">消息</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {mainWindow.thread?.data?.thread?.messages?.length ?? 0}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">定时任务</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {mainWindow.thread?.data?.schedules?.length ?? 0}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">最近更新</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {fmtDate(mainWindow.thread?.data?.thread?.lastTurnAt)}
                          </p>
                        </div>
                      </div>

                      {#if statusEntries.length > 0}
                        <div class="mt-3 space-y-2">
                          <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-black/35">
                            最近事件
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
              {@const packInfoKey = observerSectionKey("pack-info")}
              <div class="space-y-3">
                <section class="overflow-hidden border-b border-black/8 bg-transparent">
                  <button
                    type="button"
                    class="flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
                    onclick={() => toggleSection(runtimeInfoKey)}
                  >
                    <div>
                      <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-black/35">
                        Runtime
                      </p>
                      <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                        {runtimeSummaryLabel()}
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
                          <p class="text-black/38">版本</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {runtime?.appVersion ?? "—"}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">状态</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {runtime?.summary?.status ?? "—"}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">告警</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {runtime?.summary?.warnings ?? 0}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">错误</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {runtime?.summary?.errors ?? 0}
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
                    onclick={() => toggleSection(packInfoKey)}
                  >
                    <div>
                      <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-black/35">
                        Base
                      </p>
                      <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                        当前基座信息
                      </p>
                    </div>
                    <img
                      src={chevronDownIcon}
                      alt=""
                      class="size-4 shrink-0 opacity-55 transition-transform {isCollapsed(packInfoKey) ? '-rotate-90' : ''}"
                    />
                  </button>

                  {#if !isCollapsed(packInfoKey)}
                    <div class="border-t border-black/6 px-3 py-3">
                      <div class="grid grid-cols-3 gap-2 text-[12px]">
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">Builtin</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {mainWindow.shared?.data?.hall?.packs?.builtin?.length ?? 0}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">User</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {mainWindow.shared?.data?.hall?.packs?.user?.length ?? 0}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">Sites</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {mainWindow.shared?.data?.hall?.sites?.length ?? 0}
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
                        邻居状态
                      </p>
                      <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                        当前工作区邻居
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
                          <p class="text-black/38">reachable</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {neighbor?.summary?.reachableCount ?? 0}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">unread</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {neighbor?.summary?.unreadCount ?? 0}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">neighbors</p>
                          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                            {neighbor?.neighbors?.length ?? 0}
                          </p>
                        </div>
                        <div class="border border-black/6 bg-white px-3 py-2.5">
                          <p class="text-black/38">last msg</p>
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
                        Mailbox
                      </p>
                      <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">
                        最近消息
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
                          暂无邻居消息。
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
