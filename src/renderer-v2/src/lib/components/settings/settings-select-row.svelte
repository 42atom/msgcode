<script lang="ts">
  import * as Select from "$lib/components/ui/select/index.js";
  import { Separator } from "$lib/components/ui/separator/index.js";

  export interface SettingsSelectOption {
    value: string;
    label: string;
  }

  let {
    label,
    value = $bindable(""),
    options = [],
    disabled = false,
    ariaLabel = "",
    onValueChange,
  }: {
    label: string;
    value?: string;
    options?: SettingsSelectOption[];
    disabled?: boolean;
    ariaLabel?: string;
    onValueChange?: (value: string) => void;
  } = $props();

  let previousValue = $state(value);

  const triggerLabel = $derived.by(() => {
    const matched = options.find((option) => option.value === value);
    return matched?.label ?? value ?? "未设置";
  });

  $effect(() => {
    if (value === previousValue) {
      return;
    }
    previousValue = value;
    onValueChange?.(value);
  });
</script>

<div class="space-y-2.5">
  <p class="text-[11px] leading-4 font-medium text-black/40">{label}</p>
  <Select.Root type="single" bind:value disabled={disabled}>
    <Select.Trigger
      aria-label={ariaLabel || label}
      class="h-7 w-full rounded-md border-[#e5e5e7] bg-white px-3 text-[13px] font-medium text-[#111111] shadow-none focus-visible:border-[#c9ccd2] focus-visible:ring-2 focus-visible:ring-black/5"
    >
      {triggerLabel}
    </Select.Trigger>
    <Select.Content class="rounded-lg border border-[#e5e5e7] bg-white">
      {#each options as option (option.value)}
        <Select.Item
          value={option.value}
          label={option.label}
          class="text-[13px] font-medium text-[#111111]"
        >
          {option.label}
        </Select.Item>
      {/each}
    </Select.Content>
  </Select.Root>
</div>

<Separator class="bg-[#e5e5e7]" />
