<script lang="ts">
  import { onMount } from "svelte";
  import {
    bridge,
    type PatchSettingsChannelsFeishuBindingRequest,
    type PatchSettingsChannelsFeishuRequest,
  } from "$lib/bridge.js";
  import eyeLineIcon from "$lib/assets/icons/eye-line.svg";
  import eyeOffLineIcon from "$lib/assets/icons/eye-off-line.svg";
  import trashLineIcon from "$lib/assets/icons/trash-line.svg";
  import { Button } from "$lib/components/ui/button/index.js";
  import { Switch } from "$lib/components/ui/switch/index.js";
  import type {
    DiagnosticLike,
    RendererChannelWorkspaceOption,
    SettingsChannelsEnvelope,
  } from "$lib/types.js";

  type PageState = "loading" | "loaded" | "error";
  type SaveState = "idle" | "saving";
  type BindingStatus = "active" | "paused" | "archived";

  interface FeishuAccessDraft {
    enabled: boolean;
    appId: string;
    appSecret: string;
    encryptKey: string;
    secretVisible: boolean;
    encryptVisible: boolean;
  }

  interface BindingDraft {
    chatGuid: string;
    workspacePath: string;
    status: BindingStatus;
  }

  const EMPTY_ACCESS_DRAFT: FeishuAccessDraft = {
    enabled: false,
    appId: "",
    appSecret: "",
    encryptKey: "",
    secretVisible: false,
    encryptVisible: false,
  };

  const DEFAULT_NEW_BINDING: BindingDraft = {
    chatGuid: "",
    workspacePath: "",
    status: "active",
  };

  let pageState = $state<PageState>("loading");
  let saveState = $state<SaveState>("idle");
  let loadError = $state("");
  let saveError = $state("");
  let warnings = $state<DiagnosticLike[]>([]);
  let accessDraft = $state<FeishuAccessDraft>({ ...EMPTY_ACCESS_DRAFT });
  let persistedAccessPayload = $state("");
  let workspaceOptions = $state<RendererChannelWorkspaceOption[]>([]);
  let bindings = $state<BindingDraft[]>([]);
  let persistedBindingPayloads = $state<Record<string, string>>({});
  let newBinding = $state<BindingDraft>({ ...DEFAULT_NEW_BINDING });
  let bindingChatInput = $state("");

  const accessDirty = $derived(serializeAccessDraft(accessDraft) !== persistedAccessPayload);
  const accessStatus = $derived(resolveAccessStatus(accessDraft));

  function serializeAccessDraft(draft: FeishuAccessDraft): string {
    return JSON.stringify({
      enabled: draft.enabled,
      appId: draft.appId.trim(),
      appSecret: draft.appSecret.trim(),
      encryptKey: draft.encryptKey.trim(),
    });
  }

  function serializeBindingDraft(draft: BindingDraft): string {
    return JSON.stringify({
      chatGuid: draft.chatGuid.trim(),
      workspacePath: draft.workspacePath.trim(),
      status: draft.status,
    });
  }

  function resolveAccessStatus(
    draft: FeishuAccessDraft,
  ): { label: string; tone: "ready" | "incomplete" | "disabled"; detail: string } {
    if (!draft.enabled) {
      return {
        label: "未启用",
        tone: "disabled",
        detail: "启用后才能接收飞书事件。",
      };
    }
    if (draft.appId.trim() && draft.appSecret.trim()) {
      return {
        label: "已就绪",
        tone: "ready",
        detail: "已具备接入条件，可继续维护飞书绑定。",
      };
    }
    return {
      label: "待补全",
      tone: "incomplete",
      detail: "先补齐 App ID 与 App Secret。",
    };
  }

  function isBindingDirty(chatGuid: string): boolean {
    const draft = bindings.find((entry) => entry.chatGuid === chatGuid);
    if (!draft) {
      return false;
    }
    return serializeBindingDraft(draft) !== persistedBindingPayloads[chatGuid];
  }

  function applyEnvelope(envelope?: SettingsChannelsEnvelope | null): void {
    warnings = envelope?.warnings ?? [];
    workspaceOptions = envelope?.data?.workspaces ?? [];

    accessDraft = {
      enabled: envelope?.data?.feishu?.enabled === true,
      appId: envelope?.data?.feishu?.appId ?? "",
      appSecret: envelope?.data?.feishu?.appSecret ?? "",
      encryptKey: envelope?.data?.feishu?.encryptKey ?? "",
      secretVisible: false,
      encryptVisible: false,
    };
    persistedAccessPayload = serializeAccessDraft(accessDraft);

    const nextBindings = (envelope?.data?.feishu?.bindings ?? []).map((binding) => ({
      chatGuid: binding.chatGuid ?? "",
      workspacePath: binding.workspacePath ?? "",
      status: (binding.status ?? "active") as BindingStatus,
    }));

    bindings = nextBindings;
    persistedBindingPayloads = Object.fromEntries(
      nextBindings.map((binding) => [binding.chatGuid, serializeBindingDraft(binding)]),
    );

    newBinding = {
      chatGuid: "",
      workspacePath: workspaceOptions[0]?.path ?? "",
      status: "active",
    };
    bindingChatInput = "";
  }

  async function loadPage(): Promise<void> {
    pageState = "loading";
    loadError = "";

    try {
      const envelope = await bridge.runCommand<SettingsChannelsEnvelope>({
        command: "settings-channels",
      });
      applyEnvelope(envelope);
      pageState = "loaded";
    } catch (error) {
      loadError = error instanceof Error ? error.message : String(error);
      pageState = "error";
    }
  }

  async function runMutation(task: () => Promise<void>): Promise<void> {
    saveState = "saving";
    saveError = "";
    try {
      await task();
      await loadPage();
    } catch (error) {
      saveError = error instanceof Error ? error.message : String(error);
    } finally {
      saveState = "idle";
    }
  }

  async function saveAccess(): Promise<void> {
    const request: PatchSettingsChannelsFeishuRequest = {
      enabled: accessDraft.enabled,
      appId: accessDraft.appId.trim(),
      appSecret: accessDraft.appSecret.trim(),
      encryptKey: accessDraft.encryptKey.trim(),
    };
    await runMutation(async () => {
      await bridge.patchSettingsChannelsFeishu(request);
    });
  }

  async function saveBinding(binding: BindingDraft): Promise<void> {
    const request: PatchSettingsChannelsFeishuBindingRequest = {
      chatGuid: binding.chatGuid.trim(),
      workspacePath: binding.workspacePath.trim(),
      status: binding.status,
    };
    await runMutation(async () => {
      await bridge.patchSettingsChannelsFeishuBinding(request);
    });
  }

  async function removeBinding(chatGuid: string): Promise<void> {
    await runMutation(async () => {
      await bridge.patchSettingsChannelsFeishuBinding({
        chatGuid,
        unbind: true,
      });
    });
  }

  async function createBinding(): Promise<void> {
    const chatGuid = bindingChatInput.trim();
    if (!chatGuid) {
      saveError = "请输入 feishu: 开头的 chatId";
      return;
    }
    await runMutation(async () => {
      await bridge.patchSettingsChannelsFeishuBinding({
        chatGuid,
        workspacePath: newBinding.workspacePath.trim(),
        status: newBinding.status,
      });
    });
  }

  function updateBinding(chatGuid: string, field: "workspacePath" | "status", value: string): void {
    bindings = bindings.map((binding) =>
      binding.chatGuid === chatGuid
        ? {
            ...binding,
            [field]: field === "status" ? value as BindingStatus : value,
          }
        : binding,
    );
  }

  function toggleSecretVisibility(field: "secretVisible" | "encryptVisible"): void {
    accessDraft = {
      ...accessDraft,
      [field]: !accessDraft[field],
    };
  }

  onMount(() => {
    void loadPage();
  });
</script>

<div class="min-h-screen bg-white" data-surface="settings-channels-feishu">
  <div class="grid min-h-screen grid-rows-[auto_minmax(0,1fr)]">
    <section class="border-b border-[#e5e5e7] px-5 py-4" data-pane="feishu-access">
      <div class="flex items-start justify-between gap-4">
        <div class="space-y-1">
          <div class="flex items-center gap-2">
            <h1 class="text-[13px] font-semibold text-[#111111]">飞书接入</h1>
            {#if accessStatus.tone !== "ready"}
              <span
                class={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  accessStatus.tone === "incomplete"
                    ? "bg-[#fff4d9] text-[#8a5a00]"
                    : "bg-[#f1f2f5] text-black/50"
                }`}
              >
                {accessStatus.label}
              </span>
            {/if}
          </div>
          <p class="text-[11px] leading-4 text-black/55">{accessStatus.detail}</p>
        </div>

        <div class="flex items-center gap-3">
          <span class="text-[11px] font-medium text-black/55">启用</span>
          <Switch
            size="sm"
            aria-label="启用飞书接入"
            bind:checked={accessDraft.enabled}
            disabled={saveState === "saving" || pageState !== "loaded"}
          />
          <Button
            variant="outline"
            size="sm"
            class="h-7 rounded-[10px] border-[#dedfe3] bg-white px-3 text-[12px] font-semibold text-black"
            disabled={saveState === "saving" || pageState !== "loaded" || !accessDirty}
            onclick={() => void saveAccess()}
          >
            保存
          </Button>
        </div>
      </div>

      <div class="mt-4 grid grid-cols-1 gap-y-3">
        <label class="space-y-1.5">
          <span class="text-[11px] font-medium text-black/45">App ID</span>
          <input
            bind:value={accessDraft.appId}
            class="h-8 w-full rounded-[10px] border border-[#dfe2e7] bg-white px-3 text-[12px] outline-none transition focus:border-black/30"
            placeholder="cli_xxx"
            disabled={saveState === "saving" || pageState !== "loaded"}
          />
        </label>

        <label class="space-y-1.5">
          <span class="text-[11px] font-medium text-black/45">App Secret</span>
          <div class="flex items-center gap-2">
            <input
              bind:value={accessDraft.appSecret}
              type={accessDraft.secretVisible ? "text" : "password"}
              class="h-8 min-w-0 flex-1 rounded-[10px] border border-[#dfe2e7] bg-white px-3 text-[12px] outline-none transition focus:border-black/30"
              placeholder="cli_secret_xxx"
              disabled={saveState === "saving" || pageState !== "loaded"}
            />
            <Button
              variant="ghost"
              size="icon-xs"
              class="h-8 w-8 rounded-[10px] text-black/55 hover:text-black"
              disabled={saveState === "saving" || pageState !== "loaded"}
              aria-label={accessDraft.secretVisible ? "隐藏 App Secret" : "显示 App Secret"}
              onclick={() => toggleSecretVisibility("secretVisible")}
            >
              <img src={accessDraft.secretVisible ? eyeOffLineIcon : eyeLineIcon} alt="" class="size-3.5 opacity-75" />
            </Button>
          </div>
        </label>

        <label class="space-y-1.5">
          <span class="text-[11px] font-medium text-black/45">Encrypt Key（可选）</span>
          <div class="flex items-center gap-2">
            <input
              bind:value={accessDraft.encryptKey}
              type={accessDraft.encryptVisible ? "text" : "password"}
              class="h-8 min-w-0 flex-1 rounded-[10px] border border-[#dfe2e7] bg-white px-3 text-[12px] outline-none transition focus:border-black/30"
              placeholder="可留空"
              disabled={saveState === "saving" || pageState !== "loaded"}
            />
            <Button
              variant="ghost"
              size="icon-xs"
              class="h-8 w-8 rounded-[10px] text-black/55 hover:text-black"
              disabled={saveState === "saving" || pageState !== "loaded"}
              aria-label={accessDraft.encryptVisible ? "隐藏 Encrypt Key" : "显示 Encrypt Key"}
              onclick={() => toggleSecretVisibility("encryptVisible")}
            >
              <img src={accessDraft.encryptVisible ? eyeOffLineIcon : eyeLineIcon} alt="" class="size-3.5 opacity-75" />
            </Button>
          </div>
        </label>
      </div>
    </section>

    <section class="min-h-0 px-5 py-4" data-pane="feishu-bindings">
      <div class="flex items-center justify-between gap-4">
        <div class="space-y-1">
          <h2 class="text-[13px] font-semibold text-[#111111]">飞书绑定</h2>
          <p class="text-[11px] leading-4 text-black/55">把 chatId 绑定到 workspace。</p>
        </div>
        {#if pageState === "loading"}
          <span class="text-[11px] leading-4 text-black/35">加载中</span>
        {/if}
      </div>

      {#if pageState === "error"}
        <section class="mt-4 rounded-[12px] border border-red-200 bg-red-50 px-4 py-3">
          <p class="text-[13px] font-medium text-red-700">Feishu 设置加载失败</p>
          <p class="mt-2 text-[12px] leading-5 text-red-600">{loadError}</p>
        </section>
      {:else}
        {#if warnings.length > 0}
          <section class="mt-4 rounded-[12px] border border-amber-200 bg-amber-50 px-4 py-3">
            <p class="text-[13px] font-medium text-amber-800">告警</p>
            <div class="mt-2 space-y-2">
              {#each warnings as warning}
                <div class="rounded-[10px] border border-amber-200/80 bg-white/80 px-3 py-2">
                  <p class="text-[12px] font-medium text-amber-900">{warning.message ?? warning.code ?? "channels warning"}</p>
                  {#if warning.hint}
                    <p class="mt-1 text-[11px] leading-4 text-amber-700">{warning.hint}</p>
                  {/if}
                </div>
              {/each}
            </div>
          </section>
        {/if}

        {#if saveError}
          <section class="mt-4 rounded-[12px] border border-red-200 bg-red-50 px-4 py-3">
            <p class="text-[13px] font-medium text-red-700">写入失败</p>
            <p class="mt-2 text-[12px] leading-5 text-red-600">{saveError}</p>
          </section>
        {/if}

        <div class="mt-4 space-y-3">
          <section class="rounded-[14px] border border-[#e2e4e8] bg-white" data-pane="feishu-binding-create">
            <div class="border-b border-[#e2e4e8] px-3 py-2">
              <p class="text-[11px] font-semibold tracking-[0.1em] text-black/38 uppercase">新增绑定</p>
            </div>
            <div class="grid grid-cols-[minmax(0,1.8fr)_minmax(156px,0.95fr)_88px_92px] gap-2 px-3 py-3">
              <input
                bind:value={bindingChatInput}
                class="h-8 w-full rounded-[10px] border border-[#dfe2e7] bg-white px-3 text-[12px] outline-none transition focus:border-black/30"
                placeholder="feishu:oc_xxx"
                disabled={saveState === "saving" || pageState !== "loaded"}
              />
              <select
                bind:value={newBinding.workspacePath}
                class="h-8 w-full rounded-[10px] border border-[#dfe2e7] bg-white px-2.5 text-[12px] outline-none transition focus:border-black/30"
                disabled={saveState === "saving" || pageState !== "loaded" || workspaceOptions.length === 0}
              >
                {#each workspaceOptions as workspace}
                  <option value={workspace.path}>{workspace.label}</option>
                {/each}
              </select>
              <select
                bind:value={newBinding.status}
                class="h-8 w-full rounded-[10px] border border-[#dfe2e7] bg-white px-2.5 text-[12px] outline-none transition focus:border-black/30"
                disabled={saveState === "saving" || pageState !== "loaded"}
              >
                <option value="active">active</option>
                <option value="paused">paused</option>
                <option value="archived">archived</option>
              </select>
              <Button
                variant="outline"
                size="sm"
                class="h-8 rounded-[10px] border-[#dedfe3] bg-white px-3 text-[12px] font-semibold text-black"
                disabled={saveState === "saving" || pageState !== "loaded" || !bindingChatInput.trim() || !newBinding.workspacePath.trim()}
                onclick={() => void createBinding()}
              >
                绑定
              </Button>
            </div>
          </section>

          <section class="rounded-[14px] border border-[#e2e4e8] bg-white" data-pane="feishu-binding-list">
            <div class="grid grid-cols-[minmax(0,1.8fr)_minmax(156px,0.95fr)_88px_72px_32px] gap-2 border-b border-[#e2e4e8] px-3 py-2 text-[10px] font-semibold tracking-[0.12em] text-black/35 uppercase">
              <span>chatId</span>
              <span>workspace</span>
              <span>status</span>
              <span>保存</span>
              <span></span>
            </div>

            {#if bindings.length === 0}
              <div class="px-4 py-8 text-[12px] leading-5 text-black/45">
                还没有飞书绑定。先完成接入，再把 chatId 绑定到 workspace。
              </div>
            {:else}
              {#each bindings as binding (binding.chatGuid)}
                <div class="grid grid-cols-[minmax(0,1.8fr)_minmax(156px,0.95fr)_88px_72px_32px] items-center gap-2 border-b border-[#e2e4e8] px-3 py-2 last:border-b-0">
                  <div class="min-w-0">
                    <p class="truncate text-[12px] font-medium text-[#111111]">{binding.chatGuid}</p>
                  </div>

                  <select
                    value={binding.workspacePath}
                    class="h-8 w-full rounded-[10px] border border-[#dfe2e7] bg-white px-2.5 text-[12px] outline-none transition focus:border-black/30"
                    disabled={saveState === "saving" || pageState !== "loaded" || workspaceOptions.length === 0}
                    onchange={(event) => updateBinding(binding.chatGuid, "workspacePath", (event.currentTarget as HTMLSelectElement).value)}
                  >
                    {#each workspaceOptions as workspace}
                      <option value={workspace.path}>{workspace.label}</option>
                    {/each}
                  </select>

                  <select
                    value={binding.status}
                    class="h-8 w-full rounded-[10px] border border-[#dfe2e7] bg-white px-2.5 text-[12px] outline-none transition focus:border-black/30"
                    disabled={saveState === "saving" || pageState !== "loaded"}
                    onchange={(event) => updateBinding(binding.chatGuid, "status", (event.currentTarget as HTMLSelectElement).value)}
                  >
                    <option value="active">active</option>
                    <option value="paused">paused</option>
                    <option value="archived">archived</option>
                  </select>

                  {#if isBindingDirty(binding.chatGuid)}
                    <Button
                      variant="outline"
                      size="xs"
                      class="h-8 rounded-[10px] border-[#dedfe3] bg-white px-2 text-[11px] font-semibold text-black"
                      disabled={saveState === "saving" || pageState !== "loaded"}
                      onclick={() => void saveBinding(binding)}
                    >
                      保存
                    </Button>
                  {:else}
                    <span></span>
                  {/if}

                  <Button
                    variant="ghost"
                    size="icon-xs"
                    class="text-black/55 hover:text-black"
                    aria-label={`解绑 ${binding.chatGuid}`}
                    disabled={saveState === "saving" || pageState !== "loaded"}
                    onclick={() => void removeBinding(binding.chatGuid)}
                  >
                    <img src={trashLineIcon} alt="" class="size-3.5 opacity-75" />
                  </Button>
                </div>
              {/each}
            {/if}
          </section>
        </div>
      {/if}
    </section>

    <section class="border-t border-[#e5e5e7] px-5 py-4" data-pane="feishu-guide">
      <div class="space-y-1">
        <h2 class="text-[13px] font-semibold text-[#111111]">配置指南</h2>
        <p class="text-[11px] leading-4 text-black/55">按顺序完成接入和绑定，不改底层真相结构。</p>
      </div>

      <ol class="mt-3 space-y-2 text-[12px] leading-5 text-black/62">
        <li>1. 在飞书开放平台创建机器人，拿到 App ID 和 App Secret。</li>
        <li>2. 填写接入配置并启用飞书。</li>
        <li>3. 先把事件订阅与权限配好，再把群 chatId 绑定到目标 workspace。</li>
        <li>4. 一个 chatId 对应一个 workspace，后续允许改绑。</li>
      </ol>
    </section>
  </div>
</div>
