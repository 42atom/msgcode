<script lang="ts">
  import { onMount } from "svelte";
  import { bridge } from "$lib/bridge.js";
  import { Button } from "$lib/components/ui/button/index.js";
  import {
    buildIdentityDraft,
    buildIdentityPatchRequest,
    EMPTY_IDENTITY_DRAFT,
    type IdentityDraft,
  } from "$lib/settings/my-identity-form.js";
  import type { DiagnosticLike, SettingsIdentityEnvelope } from "$lib/types.js";

  type PageState = "loading" | "loaded" | "error";
  type SaveState = "idle" | "saving";

  let pageState = $state<PageState>("loading");
  let saveState = $state<SaveState>("idle");
  let loadError = $state("");
  let saveError = $state("");
  let warnings = $state<DiagnosticLike[]>([]);
  let draft = $state<IdentityDraft>({
    ...EMPTY_IDENTITY_DRAFT,
    primaryIds: {
      ...EMPTY_IDENTITY_DRAFT.primaryIds,
    },
  });
  let persistedPayload = $state("");

  const dirty = $derived(serializeDraft(draft) !== persistedPayload);

  function serializeDraft(value: IdentityDraft): string {
    return JSON.stringify(buildIdentityPatchRequest(value));
  }

  function primaryIdToText(list: string[]): string {
    return list[0] ?? "";
  }

  function textToPrimaryIdList(value: string): string[] {
    const normalized = value.trim();
    return normalized ? [normalized] : [];
  }

  function applyEnvelope(envelope?: SettingsIdentityEnvelope | null): void {
    warnings = envelope?.warnings ?? [];
    draft = buildIdentityDraft(envelope?.data?.owner);
    persistedPayload = serializeDraft(draft);
  }

  async function loadPage(): Promise<void> {
    pageState = "loading";
    loadError = "";

    try {
      const envelope = await bridge.runCommand<SettingsIdentityEnvelope>({
        command: "settings-identity",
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

  async function saveIdentity(): Promise<void> {
    await runMutation(async () => {
      await bridge.patchSettingsIdentity(buildIdentityPatchRequest(draft));
    });
  }

  onMount(() => {
    void loadPage();
  });
</script>

<div class="px-6 py-6">
  <div class="w-[720px] space-y-5">
    {#if pageState === "error"}
      <section class="rounded-xl border border-red-200 bg-red-50 px-4 py-3">
        <p class="text-[13px] font-medium text-red-700">身份信息加载失败</p>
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
            <p class="text-[13px] font-semibold">我的身份</p>
            <p class="text-[11px] leading-4 text-black/45">这些信息只代表我本人。</p>
          </div>
          <Button
            variant="outline"
            size="sm"
            class="h-8 rounded-[9px] border-[#1f2937] bg-[#1f2937] text-white hover:bg-[#27282c]"
            disabled={!dirty || saveState === "saving"}
            onclick={() => void saveIdentity()}
          >
            {saveState === "saving" ? "保存中" : "保存"}
          </Button>
        </div>

        <div class="grid gap-4">
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="space-y-1">
              <span class="text-[11px] font-medium text-black/45">邮箱</span>
              <input
                type="email"
                class="w-full rounded-[10px] border border-[#d7d8dc] bg-white px-3 py-2 text-[12px] font-medium text-[#111111] outline-none focus:border-[#bfc3cb]"
                value={draft.email}
                oninput={(event) => {
                  draft = {
                    ...draft,
                    email: (event.currentTarget as HTMLInputElement).value,
                  };
                }}
              />
            </label>

            <label class="space-y-1">
              <span class="text-[11px] font-medium text-black/45">手机</span>
              <input
                type="text"
                inputmode="tel"
                class="w-full rounded-[10px] border border-[#d7d8dc] bg-white px-3 py-2 text-[12px] font-medium text-[#111111] outline-none focus:border-[#bfc3cb]"
                value={draft.phone}
                oninput={(event) => {
                  draft = {
                    ...draft,
                    phone: (event.currentTarget as HTMLInputElement).value,
                  };
                }}
              />
            </label>
          </div>

          <div class="grid gap-3 sm:grid-cols-2">
            <label class="space-y-1">
              <span class="text-[11px] font-medium text-black/45">iMessage（邮箱 / 手机）</span>
              <input
                type="text"
                class="w-full rounded-[10px] border border-[#d7d8dc] bg-white px-3 py-2 text-[12px] font-medium text-[#111111] outline-none focus:border-[#bfc3cb]"
                value={primaryIdToText(draft.primaryIds.imessage)}
                oninput={(event) => {
                  draft = {
                    ...draft,
                    primaryIds: {
                      ...draft.primaryIds,
                      imessage: textToPrimaryIdList((event.currentTarget as HTMLInputElement).value),
                    },
                  };
                }}
              />
            </label>

            <label class="space-y-1">
              <span class="text-[11px] font-medium text-black/45">Feishu 主 ID</span>
              <input
                type="text"
                class="w-full rounded-[10px] border border-[#d7d8dc] bg-white px-3 py-2 text-[12px] font-medium text-[#111111] outline-none focus:border-[#bfc3cb]"
                value={primaryIdToText(draft.primaryIds.feishu)}
                oninput={(event) => {
                  draft = {
                    ...draft,
                    primaryIds: {
                      ...draft.primaryIds,
                      feishu: textToPrimaryIdList((event.currentTarget as HTMLInputElement).value),
                    },
                  };
                }}
              />
            </label>

            <label class="space-y-1">
              <span class="text-[11px] font-medium text-black/45">Telegram 主 ID</span>
              <input
                type="text"
                class="w-full rounded-[10px] border border-[#d7d8dc] bg-white px-3 py-2 text-[12px] font-medium text-[#111111] outline-none focus:border-[#bfc3cb]"
                value={primaryIdToText(draft.primaryIds.telegram)}
                oninput={(event) => {
                  draft = {
                    ...draft,
                    primaryIds: {
                      ...draft.primaryIds,
                      telegram: textToPrimaryIdList((event.currentTarget as HTMLInputElement).value),
                    },
                  };
                }}
              />
            </label>

            <label class="space-y-1">
              <span class="text-[11px] font-medium text-black/45">Discord 主 ID</span>
              <input
                type="text"
                class="w-full rounded-[10px] border border-[#d7d8dc] bg-white px-3 py-2 text-[12px] font-medium text-[#111111] outline-none focus:border-[#bfc3cb]"
                value={primaryIdToText(draft.primaryIds.discord)}
                oninput={(event) => {
                  draft = {
                    ...draft,
                    primaryIds: {
                      ...draft.primaryIds,
                      discord: textToPrimaryIdList((event.currentTarget as HTMLInputElement).value),
                    },
                  };
                }}
              />
            </label>
          </div>
        </div>
      </section>
    {/if}
  </div>
</div>
