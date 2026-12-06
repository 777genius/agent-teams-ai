<script setup lang="ts">
const config = useRuntimeConfig();
const backgroundPlaybackId = computed(() => (
  String(config.public.muxBackgroundPlaybackId || config.public.muxPlaybackId || "").trim()
));
const backgroundPosterUrl = computed(() => {
  if (!backgroundPlaybackId.value) return "";

  const url = new URL(`https://image.mux.com/${encodeURIComponent(backgroundPlaybackId.value)}/thumbnail.jpg`);
  url.searchParams.set("time", "0.1");
  url.searchParams.set("width", "1600");
  url.searchParams.set("fit_mode", "preserve");
  return url.toString();
});
</script>

<template>
  <div class="cyber-hero__monterey" aria-hidden="true">
    <div
      class="cyber-hero__monterey-poster"
      :style="{ '--cyber-monterey-poster-image': backgroundPosterUrl ? `url(${backgroundPosterUrl})` : 'none' }"
    />
  </div>
</template>

<style scoped>
@media (max-width: 767px) {
  /* Keep phones on the CSS gradient without fetching the 1600px poster. */
  .cyber-hero__monterey-poster {
    background: var(--cyber-monterey-bg);
    filter: none;
    transform: none;
  }
}
</style>
