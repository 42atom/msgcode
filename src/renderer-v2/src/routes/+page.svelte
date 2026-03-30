<script lang="ts">
  import { onMount } from "svelte";
  import { bridge } from "$lib/bridge.js";
  import type {
    ThreadSurfaceSection,
    WorkspaceTreeItem,
  } from "$lib/types.js";
  import {
    mainWindow,
    toggleSection,
    observerSectionKey,
    pendingComposerThreads,
    pendingComposerErrors,
  } from "$lib/state.svelte.js";
  import { bindActiveThreadUpdates } from "$lib/thread-update.js";

  ////// onMount: 等价 v1 加载顺序
  onMount(async () => {
    mainWindow.loadState = "loading";
    try {
      const tree = await bridge.runCommand<{ data?: { workspaces?: WorkspaceTreeItem[] } }>({
        command: "workspace-tree",
      });
      mainWindow.workspaceTree = tree ?? {};

      // v1 逻辑：选"第一个有 thread 的 workspace"，没有则选"第一个 workspace"
      const workspaces = tree?.data?.workspaces ?? [];
      const firstWithThreads = workspaces.find((w) => w.threads.length > 0);
      const firstWorkspace = workspaces[0] ?? null;
      const targetWs = firstWithThreads ?? firstWorkspace;

      if (!targetWs) {
        // 无任何 workspace：回到 v1 空树行为，thread + shared 全置空，不发请求
        mainWindow.thread = null;
        mainWindow.shared = null;
        mainWindow.loadState = "loaded";
        return;
      }

      mainWindow.selectedWorkspace = targetWs.name;
      mainWindow.selectedWorkspacePath = targetWs.path;
      const firstThread = (firstWithThreads ?? targetWs).threads[0] ?? null;
      mainWindow.selectedThreadId = firstThread?.threadId ?? "";

      // 有 threadId → 并行加载 thread + shared；无 threadId → 只加载 shared
      if (mainWindow.selectedThreadId) {
        const [thr, shared] = await Promise.all([
          bridge.runCommand<typeof mainWindow.thread>({
            command: "thread",
            workspace: mainWindow.selectedWorkspace,
            threadId: mainWindow.selectedThreadId,
          }),
          bridge.runCommand<typeof mainWindow.shared>({
            command: "shared",
            workspace: mainWindow.selectedWorkspace,
          }),
        ]);
        mainWindow.thread = thr ?? null;
        mainWindow.shared = shared ?? null;
      } else {
        const shared = await bridge.runCommand<typeof mainWindow.shared>({
          command: "shared",
          workspace: mainWindow.selectedWorkspace,
        });
        mainWindow.shared = shared ?? null;
      }
      mainWindow.loadState = "loaded";
    } catch (e) {
      mainWindow.loadingError = e instanceof Error ? e.message : String(e);
      mainWindow.loadState = "error";
    }
  });

  ////// 订阅 thread update push（等价 v1 handleThreadUpdateEvent）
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

  ////// 左栏 workspace 切换：重加载 thread + shared（无 threadId 时只加载 shared）
  async function selectWorkspace(ws: WorkspaceTreeItem) {
    if (ws.name === mainWindow.selectedWorkspace) return;
    mainWindow.selectedWorkspace = ws.name;
    mainWindow.selectedWorkspacePath = ws.path;
    mainWindow.loadState = "loading";
    const firstThread = ws.threads[0] ?? null;
    mainWindow.selectedThreadId = firstThread?.threadId ?? "";
    mainWindow.thread = null;

    try {
      if (mainWindow.selectedThreadId) {
        const [thr, shared] = await Promise.all([
          bridge.runCommand<typeof mainWindow.thread>({
            command: "thread",
            workspace: mainWindow.selectedWorkspace,
            threadId: mainWindow.selectedThreadId,
          }),
          bridge.runCommand<typeof mainWindow.shared>({
            command: "shared",
            workspace: mainWindow.selectedWorkspace,
          }),
        ]);
        mainWindow.thread = thr ?? null;
        mainWindow.shared = shared ?? null;
      } else {
        const shared = await bridge.runCommand<typeof mainWindow.shared>({
          command: "shared",
          workspace: mainWindow.selectedWorkspace,
        });
        mainWindow.shared = shared ?? null;
      }
      mainWindow.loadState = "loaded";
    } catch (e) {
      mainWindow.loadingError = e instanceof Error ? e.message : String(e);
      mainWindow.loadState = "error";
    }
  }

  ////// 左栏 thread 切换：只重加载 thread
  async function selectThread(ws: WorkspaceTreeItem, threadId: string) {
    if (threadId === mainWindow.selectedThreadId) return;
    mainWindow.selectedWorkspace = ws.name;
    mainWindow.selectedWorkspacePath = ws.path;
    mainWindow.selectedThreadId = threadId;
    mainWindow.loadState = "loading";
    try {
      const thr = await bridge.runCommand<typeof mainWindow.thread>({
        command: "thread",
        workspace: mainWindow.selectedWorkspace,
        threadId: mainWindow.selectedThreadId,
      });
      mainWindow.thread = thr ?? null;
      mainWindow.loadState = "loaded";
    } catch (e) {
      mainWindow.loadingError = e instanceof Error ? e.message : String(e);
      mainWindow.loadState = "error";
    }
  }

  ////// Section tab 切换：只改 selectedSection，不重请求
  function switchSection(sec: ThreadSurfaceSection) {
    mainWindow.section = sec;
  }

  ////// 辅助：时间格式化
  function fmtDate(iso?: string): string {
    if (!iso) return "—";
    try {
      return new Date(iso).toLocaleString("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
    } catch {
      return iso;
    }
  }

  ////// 辅助：is section collapsed
  function isCollapsed(key: string): boolean {
    return mainWindow.collapsedSections.has(key);
  }

  ////// Composer submit：等价 v1 bindThreadComposer submit 流程
  let composerInput = $state("");
  let isSubmitting = $state(false);

  async function submitComposer() {
    const text = composerInput.trim();
    if (!text || isSubmitting) return;

    const threadKey = buildThreadKey(mainWindow.selectedWorkspacePath, mainWindow.selectedThreadId);
    isSubmitting = true;

    try {
      // 禁用态由 isSubmitting 控制
      await bridge.sendThreadInput({
        workspacePath: mainWindow.selectedWorkspacePath,
        threadId: mainWindow.selectedThreadId,
        text,
      });

      // 清空 input
      composerInput = "";

      // 重载 thread（等价 v1 刷新 envelope）
      const refreshedThread = await bridge.runCommand<typeof mainWindow.thread>({
        command: "thread",
        workspace: mainWindow.selectedWorkspace,
        threadId: mainWindow.selectedThreadId,
      });
      mainWindow.thread = refreshedThread ?? null;

      // 检查最新 message：若 assistant 为空，进入等待态
      const messages = mainWindow.thread?.data?.thread?.messages ?? [];
      const latestMessage = messages[messages.length - 1];
      if (latestMessage && !latestMessage.assistant) {
        pendingComposerThreads.add(threadKey);
      }
    } catch (e) {
      const errorMsg = e instanceof Error ? e.message : String(e);
      pendingComposerErrors.set(threadKey, errorMsg);
    } finally {
      isSubmitting = false;
    }
  }

  ////// Composer keydown：Enter（无 shift）→ submit
  function handleComposerKeydown(e: KeyboardEvent) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitComposer();
    }
  }

  ////// 右栏 observer section 行
</script>

<div class="grid grid-cols-[248px_1fr_292px] gap-2.5 h-screen p-2.5 bg-white select-none">

  <!-- ============ LEFT PANEL ============ -->
  <aside class="flex flex-col border border-neutral-200 rounded-xl overflow-hidden">

    <!-- header -->
    <div class="px-3 pt-3 pb-2 border-b border-neutral-200 shrink-0">
      <p class="text-[11px] leading-4 text-neutral-400 uppercase tracking-widest">Surface</p>
      <h2 class="text-[13px] leading-5 font-medium mt-0.5">Main Window</h2>
    </div>

    <!-- section tabs -->
    <nav class="flex border-b border-neutral-200 shrink-0">
      <button
        class="flex-1 py-2 text-[11px] tracking-wide transition-colors
          {mainWindow.section === 'workspace' ? 'text-neutral-900 font-medium border-b-2 border-neutral-800' : 'text-neutral-400 hover:text-neutral-600'}"
        onclick={() => switchSection("workspace")}
      >Workspace</button>
      <button
        class="flex-1 py-2 text-[11px] tracking-wide transition-colors
          {mainWindow.section === 'base' ? 'text-neutral-900 font-medium border-b-2 border-neutral-800' : 'text-neutral-400 hover:text-neutral-600'}"
        onclick={() => switchSection("base")}
      >Base</button>
      <button
        class="flex-1 py-2 text-[11px] tracking-wide transition-colors
          {mainWindow.section === 'neighbor' ? 'text-neutral-900 font-medium border-b-2 border-neutral-800' : 'text-neutral-400 hover:text-neutral-600'}"
        onclick={() => switchSection("neighbor")}
      >Neighbor</button>
    </nav>

    <!-- section body -->
    <div class="flex-1 overflow-y-auto">

      <!-- ===== workspace section ===== -->
      {#if mainWindow.section === "workspace"}
        {#if mainWindow.loadState === "loading" && !mainWindow.workspaceTree.data?.workspaces}
          <p class="p-3 text-[12px] text-neutral-400">Loading...</p>
        {:else if mainWindow.loadingError && !mainWindow.workspaceTree.data?.workspaces}
          <p class="p-3 text-[12px] text-red-500">Error: {mainWindow.loadingError}</p>
        {:else}
          {#each mainWindow.workspaceTree.data?.workspaces ?? [] as ws}
            <div class="border-b border-neutral-100 last:border-0">
              <!-- workspace row -->
              <button
                class="w-full text-left px-3 py-2 text-[12px] transition-colors
                  {ws.name === mainWindow.selectedWorkspace ? 'bg-neutral-100 font-medium text-neutral-900' : 'text-neutral-700 hover:bg-neutral-50'}"
                onclick={() => selectWorkspace(ws)}
              >
                <span class="block truncate">{ws.name}</span>
                <span class="block text-[11px] text-neutral-400 truncate mt-0.5">{ws.path}</span>
              </button>
              <!-- thread list -->
              {#if ws.name === mainWindow.selectedWorkspace && ws.threads.length > 0}
                <div class="bg-neutral-50">
                  {#each ws.threads as t}
                    <button
                      class="w-full text-left pl-6 pr-3 py-1.5 text-[12px] transition-colors
                        {t.threadId === mainWindow.selectedThreadId ? 'text-neutral-900 font-medium border-l-2 border-neutral-800 bg-white' : 'text-neutral-500 hover:text-neutral-800 hover:border-l-2 hover:border-neutral-300'}"
                      onclick={() => selectThread(ws, t.threadId)}
                    >
                      <span class="block truncate">{t.title || t.threadId}</span>
                    </button>
                  {/each}
                </div>
              {/if}
            </div>
          {/each}
        {/if}

      <!-- ===== base section ===== -->
      {:else if mainWindow.section === "base"}
        {#if !mainWindow.shared?.data?.hall}
          <p class="p-3 text-[12px] text-neutral-400">No hall data</p>
        {:else}
          {@const packs = mainWindow.shared?.data?.hall?.packs}
          {@const builtinPacks = packs?.builtin ?? []}
          {@const userPacks = packs?.user ?? []}
          {@const sites = mainWindow.shared?.data?.hall?.sites ?? []}
          {#if builtinPacks.length > 0}
            <div class="px-3 py-2">
              <p class="text-[11px] font-medium text-neutral-500 uppercase tracking-wider">Builtin Packs</p>
              {#each builtinPacks as p}
                <div class="flex justify-between items-baseline mt-1.5">
                  <span class="text-[12px] text-neutral-700 truncate">{p.name}</span>
                  <span class="text-[11px] text-neutral-400 shrink-0 ml-2">v{p.version ?? "?"}</span>
                </div>
              {/each}
            </div>
          {/if}
          {#if userPacks.length > 0}
            <div class="px-3 py-2">
              <p class="text-[11px] font-medium text-neutral-500 uppercase tracking-wider">User Packs</p>
              {#each userPacks as p}
                <div class="flex justify-between items-baseline mt-1.5">
                  <span class="text-[12px] text-neutral-700 truncate">{p.name}</span>
                  <span class="text-[11px] text-neutral-400 shrink-0 ml-2">v{p.version ?? "?"}</span>
                </div>
              {/each}
            </div>
          {/if}
          {#if sites.length > 0}
            <div class="px-3 py-2">
              <p class="text-[11px] font-medium text-neutral-500 uppercase tracking-wider">Sites</p>
              {#each sites as s}
                <div class="mt-1.5">
                  <span class="text-[12px] text-neutral-700">{s.title}</span>
                  {#if s.kind}
                    <span class="ml-1.5 text-[11px] text-neutral-400">({s.kind})</span>
                  {/if}
                </div>
              {/each}
            </div>
          {/if}
          {#if builtinPacks.length === 0 && userPacks.length === 0 && sites.length === 0}
            <p class="p-3 text-[12px] text-neutral-400">No packs or sites</p>
          {/if}
        {/if}

      <!-- ===== neighbor section ===== -->
      {:else if mainWindow.section === "neighbor"}
        {#if !mainWindow.shared?.data?.neighbor}
          <p class="p-3 text-[12px] text-neutral-400">No neighbor data</p>
        {:else}
          {@const nb = mainWindow.shared?.data?.neighbor}
          {#if nb.summary}
            <div class="px-3 py-2">
              <p class="text-[11px] font-medium text-neutral-500 uppercase tracking-wider">Summary</p>
              <div class="mt-1 space-y-1">
                {#if nb.summary.unreadCount !== undefined}
                  <div class="flex justify-between text-[12px]"><span class="text-neutral-500">unread</span><span class="text-neutral-800">{nb.summary.unreadCount}</span></div>
                {/if}
                {#if nb.summary.reachableCount !== undefined}
                  <div class="flex justify-between text-[12px]"><span class="text-neutral-500">reachable</span><span class="text-neutral-800">{nb.summary.reachableCount}</span></div>
                {/if}
              </div>
            </div>
          {/if}
          {#if nb.neighbors && nb.neighbors.length > 0}
            <div class="px-3 py-2">
              <p class="text-[11px] font-medium text-neutral-500 uppercase tracking-wider">Neighbors</p>
              {#each nb.neighbors as n}
                <div class="mt-1.5">
                  <div class="text-[12px] text-neutral-700">{n.displayName ?? n.nodeId}</div>
                  <div class="flex gap-2 mt-0.5">
                    {#if n.state}
                      <span class="text-[11px] text-neutral-400">{n.state}</span>
                    {/if}
                    {#if n.latencyMs !== null && n.latencyMs !== undefined}
                      <span class="text-[11px] text-neutral-400">{n.latencyMs}ms</span>
                    {/if}
                  </div>
                </div>
              {/each}
            </div>
          {:else}
            <p class="p-3 text-[12px] text-neutral-400">No neighbors</p>
          {/if}
        {/if}
      {/if}
    </div>
  </aside>

  <!-- ============ MIDDLE PANEL ============ -->
  <main class="flex flex-col border border-neutral-200 rounded-xl overflow-hidden">

    <!-- header -->
    <div class="px-3 pt-3 pb-2 border-b border-neutral-200 shrink-0">
      <p class="text-[11px] leading-4 text-neutral-400 uppercase tracking-widest">Thread</p>
      {#if mainWindow.loadState === "loading"}
        <h2 class="text-[13px] leading-5 font-medium mt-0.5 text-neutral-400">Loading...</h2>
      {:else if mainWindow.loadState === "error"}
        <h2 class="text-[13px] leading-5 font-medium mt-0.5 text-red-500">Error</h2>
      {:else}
        <h2 class="text-[13px] leading-5 font-medium mt-0.5 truncate">{mainWindow.thread?.data?.thread?.title ?? mainWindow.selectedThreadId ?? "—"}</h2>
      {/if}
    </div>

    <!-- meta chips -->
    {#if mainWindow.thread?.data?.thread}
      {@const thr = mainWindow.thread.data.thread}
      <div class="flex gap-2 px-3 py-1.5 border-b border-neutral-100 shrink-0 overflow-x-auto">
        {#if thr.writable !== undefined}
          <span class="inline-flex items-center text-[11px] px-1.5 py-0.5 rounded shrink-0
            {thr.writable ? 'bg-emerald-100 text-emerald-700' : 'bg-neutral-100 text-neutral-500'}">
            {thr.writable ? "writable" : "readonly"}
          </span>
        {/if}
        {#if thr.lastTurnAt}
          <span class="inline-flex items-center text-[11px] text-neutral-400 shrink-0">{fmtDate(thr.lastTurnAt)}</span>
        {/if}
        {#if mainWindow.thread.data.workStatus?.recentEntries?.length}
          <span class="inline-flex items-center text-[11px] text-neutral-400 shrink-0">
            {mainWindow.thread.data.workStatus.recentEntries.length} status entries
          </span>
        {/if}
      </div>
    {/if}

    <!-- section content -->
    <div class="flex-1 overflow-y-auto">

      <!-- ===== workspace section: thread view ===== -->
      {#if mainWindow.section === "workspace"}
        {#if mainWindow.loadState === "loading"}
          <div class="flex items-center justify-center h-full">
            <p class="text-[13px] text-neutral-400">Loading thread...</p>
          </div>
        {:else if mainWindow.loadState === "error"}
          <div class="flex items-center justify-center h-full">
            <p class="text-[13px] text-red-500">Error: {mainWindow.loadingError}</p>
          </div>
        {:else if !mainWindow.thread?.data?.thread}
          <div class="flex items-center justify-center h-full">
            <p class="text-[13px] text-neutral-400">No thread selected</p>
          </div>
        {:else}
          <!-- message list -->
          <div class="p-3 space-y-3">
            {#each mainWindow.thread.data.thread.messages ?? [] as msg, i}
              <div class="space-y-1.5">
                <!-- user bubble -->
                {#if msg.user}
                  <div class="flex flex-col items-end">
                    <div class="max-w-[80%] rounded-xl rounded-tr-sm bg-neutral-800 text-white px-3 py-2">
                      <p class="text-[12px] leading-5 whitespace-pre-wrap">{msg.user}</p>
                    </div>
                    <span class="text-[10px] text-neutral-400 mt-0.5 mr-1">user</span>
                  </div>
                {/if}
                <!-- assistant bubble -->
                {#if msg.assistant}
                  <div class="flex flex-col items-start">
                    <div class="max-w-[80%] rounded-xl rounded-tl-sm bg-neutral-100 text-neutral-900 px-3 py-2">
                      <p class="text-[12px] leading-5 whitespace-pre-wrap">{msg.assistant}</p>
                    </div>
                    <span class="text-[10px] text-neutral-400 mt-0.5 ml-1">assistant</span>
                  </div>
                {/if}
              </div>
            {/each}
          </div>
          <!-- composer (writable thread only) -->
          {#if mainWindow.thread.data.thread.writable}
            {@const threadKey = buildThreadKey(mainWindow.selectedWorkspacePath, mainWindow.selectedThreadId)}
            {@const isPending = pendingComposerThreads.has(threadKey) || isSubmitting}
            {@const error = pendingComposerErrors.get(threadKey)}
            <div class="mx-3 mb-3 p-3 border border-neutral-200 rounded-xl bg-white">
              <!-- 等待态提示 -->
              {#if isPending}
                <p class="text-[12px] text-neutral-400 mb-2">Waiting for reply...</p>
              {/if}
              <!-- 错误提示 -->
              {#if error}
                <p class="text-[12px] text-red-500 mb-2">{error}</p>
              {/if}
              <!-- input + button -->
              <div class="flex gap-2">
                <input
                  type="text"
                  class="flex-1 px-3 py-2 text-[12px] border border-neutral-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-neutral-400 disabled:bg-neutral-50 disabled:text-neutral-400"
                  placeholder="Type a message..."
                  bind:value={composerInput}
                  onkeydown={handleComposerKeydown}
                  disabled={isPending}
                />
                <button
                  class="px-4 py-2 text-[12px] font-medium bg-neutral-800 text-white rounded-lg hover:bg-neutral-700 disabled:bg-neutral-300 disabled:cursor-not-allowed transition-colors"
                  onclick={submitComposer}
                  disabled={isPending || !composerInput.trim()}
                >
                  Send
                </button>
              </div>
            </div>
          {/if}
        {/if}

      <!-- ===== base section: org + runtime ===== -->
      {:else if mainWindow.section === "base"}
        {#if !mainWindow.shared?.data?.hall}
          <div class="flex items-center justify-center h-full">
            <p class="text-[13px] text-neutral-400">No hall data</p>
          </div>
        {:else}
          {@const org = mainWindow.shared?.data?.hall?.org}
          {@const rt = mainWindow.shared?.data?.hall?.runtime}
          <div class="p-3 space-y-4">
            <!-- org card -->
            {#if org}
              <div>
                <p class="text-[11px] font-medium text-neutral-500 uppercase tracking-wider mb-1.5">Organization</p>
                <div class="space-y-1">
                  {#if org.name}
                    <div class="flex justify-between text-[12px]"><span class="text-neutral-500">name</span><span class="text-neutral-800">{org.name}</span></div>
                  {/if}
                  {#if org.taxRegion}
                    <div class="flex justify-between text-[12px]"><span class="text-neutral-500">tax region</span><span class="text-neutral-800">{org.taxRegion}</span></div>
                  {/if}
                  {#if org.path}
                    <div class="flex justify-between text-[12px]"><span class="text-neutral-500">path</span><span class="text-neutral-800 truncate max-w-[160px]">{org.path}</span></div>
                  {/if}
                </div>
              </div>
            {/if}
            <!-- runtime status -->
            {#if rt}
              <div>
                <p class="text-[11px] font-medium text-neutral-500 uppercase tracking-wider mb-1.5">Runtime</p>
                <div class="space-y-1">
                  {#if rt.appVersion}
                    <div class="flex justify-between text-[12px]"><span class="text-neutral-500">version</span><span class="text-neutral-800">{rt.appVersion}</span></div>
                  {/if}
                  {#if rt.summary}
                    <div class="flex justify-between text-[12px]">
                      <span class="text-neutral-500">status</span>
                      <span class="inline-flex items-center text-[11px] px-1.5 py-0.5 rounded
                        {rt.summary.status === 'ok' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}">
                        {rt.summary.status ?? '?'}
                      </span>
                    </div>
                    {#if rt.summary.warnings !== undefined}
                      <div class="flex justify-between text-[12px]"><span class="text-neutral-500">warnings</span><span class="text-neutral-800">{rt.summary.warnings}</span></div>
                    {/if}
                    {#if rt.summary.errors !== undefined}
                      <div class="flex justify-between text-[12px]"><span class="text-neutral-500">errors</span><span class="text-neutral-800">{rt.summary.errors}</span></div>
                    {/if}
                  {/if}
                </div>
              </div>
            {/if}
            <!-- categories -->
            {#if rt?.categories && rt.categories.length > 0}
              <div>
                <p class="text-[11px] font-medium text-neutral-500 uppercase tracking-wider mb-1.5">Categories</p>
                <div class="space-y-1">
                  {#each rt.categories as cat}
                    <div class="flex items-center gap-2 text-[12px]">
                      <span class="inline-block w-1.5 h-1.5 rounded-full shrink-0
                        {cat.status === 'ok' ? 'bg-emerald-400' : cat.status === 'error' ? 'bg-red-400' : 'bg-amber-400'}"></span>
                      <span class="text-neutral-500">{cat.name}</span>
                      {#if cat.message}
                        <span class="text-neutral-400 text-[11px] truncate">{cat.message}</span>
                      {/if}
                    </div>
                  {/each}
                </div>
              </div>
            {/if}
          </div>
        {/if}

      <!-- ===== neighbor section ===== -->
      {:else if mainWindow.section === "neighbor"}
        {#if !mainWindow.shared?.data?.neighbor}
          <div class="flex items-center justify-center h-full">
            <p class="text-[13px] text-neutral-400">No neighbor data</p>
          </div>
        {:else}
          {@const nb = mainWindow.shared?.data?.neighbor}
          <div class="p-3 space-y-4">
            <!-- self -->
            {#if nb.self}
              <div>
                <p class="text-[11px] font-medium text-neutral-500 uppercase tracking-wider mb-1.5">Self</p>
                <div class="space-y-1">
                  {#if nb.self.nodeId}
                    <div class="flex justify-between text-[12px]"><span class="text-neutral-500">nodeId</span><span class="text-neutral-800 truncate max-w-[160px]">{nb.self.nodeId}</span></div>
                  {/if}
                </div>
              </div>
            {/if}
            <!-- mailbox -->
            {#if nb.mailbox?.entries && nb.mailbox.entries.length > 0}
              <div>
                <p class="text-[11px] font-medium text-neutral-500 uppercase tracking-wider mb-1.5">Mailbox</p>
                {#each nb.mailbox.entries as entry}
                  <div class="flex items-start gap-2 py-1.5 border-b border-neutral-100 last:border-0">
                    <span class="inline-block w-1.5 h-1.5 rounded-full mt-1 shrink-0
                      {entry.unread ? 'bg-blue-400' : 'bg-neutral-300'}"></span>
                    <div class="min-w-0">
                      <div class="flex gap-1.5 items-baseline">
                        <span class="text-[12px] text-neutral-700 truncate">{entry.summary ?? entry.type ?? '—'}</span>
                        {#if entry.direction}
                          <span class="text-[11px] text-neutral-400 shrink-0">{entry.direction}</span>
                        {/if}
                      </div>
                      {#if entry.at}
                        <span class="text-[11px] text-neutral-400">{fmtDate(entry.at)}</span>
                      {/if}
                    </div>
                  </div>
                {/each}
              </div>
            {/if}
          </div>
        {/if}
      {/if}
    </div>
  </main>

  <!-- ============ RIGHT PANEL: Observer Rail ============ -->
  <aside class="flex flex-col border border-neutral-200 rounded-xl overflow-hidden">

    <!-- header -->
    <div class="px-3 pt-3 pb-2 border-b border-neutral-200 shrink-0">
      <p class="text-[11px] leading-4 text-neutral-400 uppercase tracking-widest">Rail</p>
      <h2 class="text-[13px] leading-5 font-medium mt-0.5">Observer</h2>
    </div>

    <!-- content -->
    <div class="flex-1 overflow-y-auto">

      <!-- ===== workspace: profile + capabilities + thread status ===== -->
      {#if mainWindow.section === "workspace"}
        <div class="divide-y divide-neutral-100">

          <!-- Profile -->
          {#if mainWindow.shared?.data?.profile}
            {@const prof = mainWindow.shared?.data?.profile}
            {@const sk = observerSectionKey("profile")}
            <div>
              <button
                class="w-full flex justify-between items-center px-3 py-2 text-[11px] font-medium text-neutral-500 uppercase tracking-wider hover:bg-neutral-50"
                onclick={() => toggleSection(sk)}
              >
                <span>Profile</span>
                <span class="text-neutral-400">{isCollapsed(sk) ? "+" : "−"}</span>
              </button>
              {#if !isCollapsed(sk)}
                <div class="px-3 pb-2 space-y-1">
                  {#if prof.profile?.name}
                    <div class="flex justify-between text-[12px]"><span class="text-neutral-500">name</span><span class="text-neutral-800">{prof.profile.name}</span></div>
                  {/if}
                  {#if prof.memory?.enabled !== undefined}
                    <div class="flex justify-between text-[12px]"><span class="text-neutral-500">memory</span>
                      <span class="text-[11px] px-1.5 py-0.5 rounded {prof.memory.enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-neutral-100 text-neutral-500'}">
                        {prof.memory.enabled ? "on" : "off"}
                      </span>
                    </div>
                  {/if}
                  {#if prof.soul?.path}
                    <div class="flex justify-between text-[12px]"><span class="text-neutral-500">soul</span><span class="text-neutral-800 truncate max-w-[140px] text-[11px]">{prof.soul.path}</span></div>
                  {/if}
                </div>
              {/if}
            </div>
          {/if}

          <!-- Capabilities -->
          {#if mainWindow.shared?.data?.capabilities?.capabilities && mainWindow.shared?.data?.capabilities?.capabilities.length > 0}
            {@const caps = mainWindow.shared?.data?.capabilities}
            {@const sk = observerSectionKey("capabilities")}
            <div>
              <button
                class="w-full flex justify-between items-center px-3 py-2 text-[11px] font-medium text-neutral-500 uppercase tracking-wider hover:bg-neutral-50"
                onclick={() => toggleSection(sk)}
              >
                <span>Capabilities</span>
                <span class="text-neutral-400">{isCollapsed(sk) ? "+" : "−"}</span>
              </button>
              {#if !isCollapsed(sk)}
                <div class="px-3 pb-2 space-y-2">
                  {#each caps.capabilities ?? [] as cap}
                    <div class="space-y-0.5">
                      <div class="flex justify-between items-baseline">
                        <span class="text-[12px] text-neutral-700">{cap.title ?? cap.id ?? "—"}</span>
                        <span class="text-[11px] px-1 py-0.5 rounded shrink-0 ml-1
                          {cap.configured ? 'bg-emerald-100 text-emerald-700' : 'bg-neutral-100 text-neutral-500'}">
                          {cap.configured ? "on" : "off"}
                        </span>
                      </div>
                      {#if cap.source}
                        <div class="flex justify-between text-[11px]"><span class="text-neutral-400">source</span><span class="text-neutral-500 truncate max-w-[140px]">{cap.source}</span></div>
                      {/if}
                      {#if cap.model}
                        <div class="flex justify-between text-[11px]"><span class="text-neutral-400">model</span><span class="text-neutral-500">{cap.model}</span></div>
                      {/if}
                    </div>
                  {/each}
                </div>
              {/if}
            </div>
          {/if}

          <!-- Thread Status -->
          {#if mainWindow.thread?.data}
            {@const thr = mainWindow.thread.data}
            {@const sk = observerSectionKey("thread-status")}
            <div>
              <button
                class="w-full flex justify-between items-center px-3 py-2 text-[11px] font-medium text-neutral-500 uppercase tracking-wider hover:bg-neutral-50"
                onclick={() => toggleSection(sk)}
              >
                <span>Thread Status</span>
                <span class="text-neutral-400">{isCollapsed(sk) ? "+" : "−"}</span>
              </button>
              {#if !isCollapsed(sk)}
                <div class="px-3 pb-2 space-y-1">
                  <div class="flex justify-between text-[12px]"><span class="text-neutral-500">threadId</span><span class="text-neutral-800 truncate max-w-[140px] text-[11px]">{thr.threadId ?? "—"}</span></div>
                  <div class="flex justify-between text-[12px]"><span class="text-neutral-500">messages</span><span class="text-neutral-800">{thr.thread?.messages?.length ?? 0}</span></div>
                  <div class="flex justify-between text-[12px]"><span class="text-neutral-500">schedules</span><span class="text-neutral-800">{thr.schedules?.length ?? 0}</span></div>
                  <div class="flex justify-between text-[12px]"><span class="text-neutral-500">status entries</span><span class="text-neutral-800">{thr.workStatus?.recentEntries?.length ?? 0}</span></div>
                </div>
              {/if}
            </div>
          {/if}
        </div>

      <!-- ===== base: runtime status + categories ===== -->
      {:else if mainWindow.section === "base"}
        {#if !mainWindow.shared?.data?.hall?.runtime}
          <p class="p-3 text-[12px] text-neutral-400">No runtime data</p>
        {:else}
          {@const rt = mainWindow.shared?.data?.hall?.runtime}
          <div class="px-3 py-2 space-y-3">
            {#if rt.summary}
              <div>
                <p class="text-[11px] font-medium text-neutral-500 uppercase tracking-wider mb-1.5">Runtime Summary</p>
                <div class="space-y-1">
                  <div class="flex justify-between text-[12px]">
                    <span class="text-neutral-500">status</span>
                    <span class="inline-flex items-center text-[11px] px-1.5 py-0.5 rounded
                      {rt.summary.status === 'ok' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}">
                      {rt.summary.status ?? '?'}
                    </span>
                  </div>
                  {#if rt.summary.warnings !== undefined}
                    <div class="flex justify-between text-[12px]"><span class="text-neutral-500">warnings</span><span class="text-neutral-800">{rt.summary.warnings}</span></div>
                  {/if}
                  {#if rt.summary.errors !== undefined}
                    <div class="flex justify-between text-[12px]"><span class="text-neutral-500">errors</span><span class="text-neutral-800">{rt.summary.errors}</span></div>
                  {/if}
                </div>
              </div>
            {/if}
            {#if rt.categories && rt.categories.length > 0}
              <div>
                <p class="text-[11px] font-medium text-neutral-500 uppercase tracking-wider mb-1.5">Categories</p>
                <div class="space-y-1">
                  {#each rt.categories as cat}
                    <div class="flex items-center gap-2 text-[12px]">
                      <span class="inline-block w-1.5 h-1.5 rounded-full shrink-0
                        {cat.status === 'ok' ? 'bg-emerald-400' : cat.status === 'error' ? 'bg-red-400' : 'bg-amber-400'}"></span>
                      <span class="text-neutral-500 truncate">{cat.name}</span>
                      {#if cat.message}
                        <span class="text-neutral-400 text-[11px] truncate">{cat.message}</span>
                      {/if}
                    </div>
                  {/each}
                </div>
              </div>
            {/if}
          </div>
        {/if}

      <!-- ===== neighbor: self + neighbor summary ===== -->
      {:else if mainWindow.section === "neighbor"}
        {#if !mainWindow.shared?.data?.neighbor}
          <p class="p-3 text-[12px] text-neutral-400">No neighbor data</p>
        {:else}
          {@const nb = mainWindow.shared?.data?.neighbor}
          <div class="px-3 py-2 space-y-3">
            {#if nb.self}
              <div>
                <p class="text-[11px] font-medium text-neutral-500 uppercase tracking-wider mb-1.5">Self</p>
                <div class="space-y-1">
                  {#if nb.self.nodeId}
                    <div class="flex justify-between text-[12px]"><span class="text-neutral-500">nodeId</span><span class="text-neutral-800 truncate max-w-[160px] text-[11px]">{nb.self.nodeId}</span></div>
                  {/if}
                </div>
              </div>
            {/if}
            {#if nb.summary}
              <div>
                <p class="text-[11px] font-medium text-neutral-500 uppercase tracking-wider mb-1.5">Summary</p>
                <div class="space-y-1">
                  {#if nb.summary.unreadCount !== undefined}
                    <div class="flex justify-between text-[12px]"><span class="text-neutral-500">unread</span><span class="text-neutral-800">{nb.summary.unreadCount}</span></div>
                  {/if}
                  {#if nb.summary.reachableCount !== undefined}
                    <div class="flex justify-between text-[12px]"><span class="text-neutral-500">reachable</span><span class="text-neutral-800">{nb.summary.reachableCount}</span></div>
                  {/if}
                  {#if nb.summary.lastMessageAt}
                    <div class="flex justify-between text-[12px]"><span class="text-neutral-500">last msg</span><span class="text-neutral-800 text-[11px]">{fmtDate(nb.summary.lastMessageAt)}</span></div>
                  {/if}
                </div>
              </div>
            {/if}
          </div>
        {/if}
      {/if}
    </div>
  </aside>
</div>
