<script lang="ts">
  import chevronDownIcon from "$lib/assets/icons/chevron-down.svg";
  import peopleLineIcon from "$lib/assets/icons/people-line.svg";
  import type {
    RendererWorkspaceIdentityRecord,
    RendererWorkspacePendingPerson,
    WorkspacePeopleEnvelope,
  } from "$lib/types.js";

  interface Props {
    collapsed: boolean;
    envelope: WorkspacePeopleEnvelope | null;
    onToggle: () => void;
    fmtDate: (iso?: string) => string;
  }

  let {
    collapsed,
    envelope,
    onToggle,
    fmtDate,
  }: Props = $props();

  function knownPeople(): RendererWorkspaceIdentityRecord[] {
    return envelope?.data?.people ?? [];
  }

  function pendingPeople(): RendererWorkspacePendingPerson[] {
    return envelope?.data?.pending ?? [];
  }

  function peopleCount(): number {
    return envelope?.data?.counts?.people ?? knownPeople().length;
  }

  function pendingCount(): number {
    return envelope?.data?.counts?.pending ?? pendingPeople().length;
  }

  function knownPersonTitle(person: RendererWorkspaceIdentityRecord): string {
    return person.alias?.trim() || person.senderId?.trim() || "未命名人物";
  }

  function knownPersonMeta(person: RendererWorkspaceIdentityRecord): string {
    const role = person.role?.trim();
    if (role) {
      return role;
    }
    return `${person.channel || "unknown"} · ${person.senderId || "unknown"}`;
  }

  function knownPersonNote(person: RendererWorkspaceIdentityRecord): string {
    return person.notes?.trim() || `${person.channel || "unknown"} · ${person.chatId || "unknown"}`;
  }

  function pendingPersonTitle(person: RendererWorkspacePendingPerson): string {
    return person.displayName?.trim() || person.username?.trim() || person.senderId?.trim() || "待关联人物";
  }

  function pendingPersonMeta(person: RendererWorkspacePendingPerson): string {
    return person.username?.trim() || `${person.channel || "unknown"} · ${person.senderId || "unknown"}`;
  }

  function pendingPersonNote(person: RendererWorkspacePendingPerson): string {
    return `${person.channel || "unknown"} · ${person.chatId || "unknown"}`;
  }

  function warningsCount(): number {
    return envelope?.warnings?.length ?? 0;
  }
</script>

<section class="overflow-hidden border-b border-black/8 bg-transparent">
  <button
    type="button"
    class="flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
    onclick={onToggle}
  >
    <div class="min-w-0">
      <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-black/35">
        Workspace Contacts
      </p>
      <div class="mt-1 flex items-center gap-2">
        <img src={peopleLineIcon} alt="" class="size-4 shrink-0 opacity-65" />
        <p class="truncate text-[13px] font-semibold text-[#1a1a1c]">
          已知人物 / 待关联人物
        </p>
      </div>
    </div>
    <div class="flex items-center gap-2">
      <span class="rounded-full bg-black/[0.04] px-2 py-0.5 text-[11px] text-black/45">
        {peopleCount() + pendingCount()}
      </span>
      <img
        src={chevronDownIcon}
        alt=""
        class={`size-4 shrink-0 opacity-55 transition-transform ${collapsed ? "-rotate-90" : ""}`}
      />
    </div>
  </button>

  {#if !collapsed}
    <div class="border-t border-black/6 px-3 py-3">
      <div class="grid grid-cols-2 gap-2 text-[12px]">
        <div class="border border-black/6 bg-white px-3 py-2.5">
          <p class="text-black/38">已知人物</p>
          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">{peopleCount()}</p>
        </div>
        <div class="border border-black/6 bg-white px-3 py-2.5">
          <p class="text-black/38">待关联人物</p>
          <p class="mt-1 text-[13px] font-semibold text-[#1a1a1c]">{pendingCount()}</p>
        </div>
      </div>

      {#if warningsCount() > 0}
        <div class="mt-3 border border-[#eadfb7] bg-[#fff7df] px-3 py-2.5 text-[12px] leading-5 text-[#8b6400]">
          当前联系人读面有 {warningsCount()} 条告警，真相文件需要清理。
        </div>
      {/if}

      <div class="mt-3 space-y-2">
        <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-black/35">已知人物</p>
        {#if knownPeople().length > 0}
          {#each knownPeople().slice(0, 4) as person}
            <div class="border border-black/6 bg-white px-3 py-2.5 text-[12px]">
              <div class="flex items-start justify-between gap-3">
                <p class="font-semibold text-[#1a1a1c]">{knownPersonTitle(person)}</p>
                <span class="shrink-0 text-[10px] text-black/35">{fmtDate(person.lastSeenAt)}</span>
              </div>
              <p class="mt-1 text-black/50">{knownPersonMeta(person)}</p>
              <p class="mt-1 leading-5 text-black/70">{knownPersonNote(person)}</p>
            </div>
          {/each}
        {:else}
          <div class="border border-dashed border-black/8 bg-white px-3 py-2.5 text-[12px] text-black/42">
            当前工作区还没有已知人物。
          </div>
        {/if}
      </div>

      <div class="mt-3 space-y-2">
        <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-black/35">待关联人物</p>
        {#if pendingPeople().length > 0}
          {#each pendingPeople().slice(0, 4) as person}
            <div class="border border-black/6 bg-white px-3 py-2.5 text-[12px]">
              <div class="flex items-start justify-between gap-3">
                <p class="font-semibold text-[#1a1a1c]">{pendingPersonTitle(person)}</p>
                <span class="shrink-0 text-[10px] text-black/35">{fmtDate(person.seenAt)}</span>
              </div>
              <p class="mt-1 text-black/50">{pendingPersonMeta(person)}</p>
              <p class="mt-1 leading-5 text-black/70">{pendingPersonNote(person)}</p>
            </div>
          {/each}
        {:else}
          <div class="border border-dashed border-black/8 bg-white px-3 py-2.5 text-[12px] text-black/42">
            当前工作区没有待关联人物。
          </div>
        {/if}
      </div>

      <div class="mt-3 border border-black/6 bg-white px-3 py-2.5 text-[11px] leading-5 text-black/42">
        <p class="font-semibold text-black/52">workspace-local 真相</p>
        <p class="mt-1 break-all">{envelope?.data?.sourceDir || "character-identity/*.csv"}</p>
        <p class="break-all">{envelope?.data?.pendingPath || "people-pending.json"}</p>
      </div>
    </div>
  {/if}
</section>
