<script lang="ts">
  import { RadioGroup as RadioGroupPrimitive } from "bits-ui";
  import { cn } from "$lib/utils.js";

  export interface SettingsSelectionListItem {
    value: string;
    label: string;
    badge?: string;
    badgeTone?: "positive" | "muted";
    disabled?: boolean;
  }

  let {
    items = [],
    value = $bindable(""),
    ariaLabel = "选择列表",
  }: {
    items?: SettingsSelectionListItem[];
    value?: string;
    ariaLabel?: string;
  } = $props();
</script>

<RadioGroupPrimitive.Root
  bind:value
  orientation="vertical"
  aria-label={ariaLabel}
  class="overflow-hidden border-y border-[#e2e4e8] bg-white"
>
  {#each items as item (item.value)}
    <RadioGroupPrimitive.Item
      value={item.value}
      disabled={item.disabled}
      class="group/provider-item w-full rounded-none border-0 border-b border-[#e2e4e8] px-3 py-2 text-left text-[#151515] transition outline-none last:border-b-0 hover:bg-[#f7f8fa] focus-visible:relative focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-black/10 data-[state=checked]:bg-[#f1f2f4] data-[state=checked]:text-[#111111] data-[state=checked]:hover:bg-[#eceef1] data-disabled:cursor-not-allowed data-disabled:opacity-50"
    >
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <p class="truncate text-[12px] font-semibold">{item.label}</p>
        </div>

        {#if item.badge}
          <span
            class={cn(
              "rounded-full px-2 py-1 text-[10px] font-medium transition",
              item.badgeTone === "positive"
                ? "bg-[#e8f7ef] text-[#157347] group-data-[state=checked]/provider-item:bg-[#dfeee6] group-data-[state=checked]/provider-item:text-[#157347]"
                : "bg-[#f1f2f5] text-black/45 group-data-[state=checked]/provider-item:bg-[#e4e6ea] group-data-[state=checked]/provider-item:text-black/55",
            )}
          >
            {item.badge}
          </span>
        {/if}
      </div>
    </RadioGroupPrimitive.Item>
  {/each}
</RadioGroupPrimitive.Root>
