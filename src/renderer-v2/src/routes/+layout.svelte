<script lang="ts">
  import '../app.css';

  let { children } = $props();
</script>

<svelte:head>
  <title>Agata</title>
</svelte:head>

{@render children()}
