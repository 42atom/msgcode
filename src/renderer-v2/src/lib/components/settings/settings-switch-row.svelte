<script lang="ts">
  import { Switch } from "$lib/components/ui/switch/index.js";
  import { Separator } from "$lib/components/ui/separator/index.js";

  let {
    label,
    status,
    checked = $bindable(false),
    disabled = false,
    ariaLabel = "",
    onCheckedChange,
  }: {
    label: string;
    status: string;
    checked?: boolean;
    disabled?: boolean;
    ariaLabel?: string;
    onCheckedChange?: (checked: boolean) => void;
  } = $props();

  let previousChecked = $state(checked);

  $effect(() => {
    if (checked === previousChecked) {
      return;
    }
    previousChecked = checked;
    onCheckedChange?.(checked);
  });
</script>

<div class="space-y-2.5">
  <p class="text-[11px] leading-4 font-medium text-black/40">{label}</p>
  <div class="flex items-center justify-between gap-4">
    <p class="text-[13px] leading-4 font-medium text-[#111111]">{status}</p>
    <Switch
      bind:checked
      {disabled}
      aria-label={ariaLabel || label}
      size="sm"
      class="data-checked:bg-[#3b82f6] data-unchecked:bg-[#d4d4d8]"
    />
  </div>
</div>

<Separator class="bg-[#e5e5e7]" />
