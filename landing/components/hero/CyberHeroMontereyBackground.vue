<script setup lang="ts">
import { isLowEffectBudget } from "~/utils/effectBudget";
const backgroundRef = ref<HTMLElement | null>(null);
const shouldMountVideo = ref(false);
const videoReady = ref(false);
const videoFailed = ref(false);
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

let observer: IntersectionObserver | null = null;
let motionQuery: MediaQueryList | null = null;
let phoneQuery: MediaQueryList | null = null;
let visible = false;
let disposed = false;
let loading = false;

function canPlay() {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return visible && !document.hidden && !motionQuery?.matches && !phoneQuery?.matches && !connection?.saveData && !isLowEffectBudget(navigator) &&
    Boolean(backgroundPlaybackId.value) && !videoFailed.value && !disposed;
}

async function syncPlayback() {
  if (!canPlay()) {
    shouldMountVideo.value = false;
    videoReady.value = false;
    return;
  }
  if (shouldMountVideo.value || loading) return;
  loading = true;
  try {
    await import("@mux/mux-video");
    if (canPlay()) shouldMountVideo.value = true;
  } catch {
    videoFailed.value = true;
  } finally {
    loading = false;
  }
}

function onVideoError() {
  videoFailed.value = true;
  void syncPlayback();
}

onMounted(() => {
  motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  phoneQuery = window.matchMedia("(max-width: 767px)");
  motionQuery.addEventListener("change", syncPlayback);
  phoneQuery.addEventListener("change", syncPlayback);
  document.addEventListener("visibilitychange", syncPlayback);
  observer = new IntersectionObserver(([entry]) => {
    visible = Boolean(entry?.isIntersecting);
    void syncPlayback();
  });
  if (backgroundRef.value) observer.observe(backgroundRef.value);
});

onBeforeUnmount(() => {
  disposed = true;
  observer?.disconnect();
  motionQuery?.removeEventListener("change", syncPlayback);
  phoneQuery?.removeEventListener("change", syncPlayback);
  document.removeEventListener("visibilitychange", syncPlayback);
});
</script>

<template>
  <div ref="backgroundRef" class="cyber-hero__monterey" aria-hidden="true">
    <div
      class="cyber-hero__monterey-poster"
      :style="{ '--cyber-monterey-poster-image': backgroundPosterUrl ? `url(${backgroundPosterUrl})` : 'none' }"
    />
    <mux-video
      v-if="shouldMountVideo"
      class="cyber-hero__background-video"
      :class="{ 'is-ready': videoReady }"
      :playback-id="backgroundPlaybackId"
      stream-type="on-demand"
      autoplay="muted"
      muted
      loop
      playsinline
      preload="auto"
      max-resolution="480p"
      max-auto-resolution="480p"
      cap-rendition-to-player-size
      disable-tracking
      disable-cookies
      tabindex="-1"
      @playing="videoReady = true"
      @error="onVideoError"
    />
  </div>
</template>

<style scoped>
.cyber-hero__background-video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  --media-object-fit: cover;
  opacity: 0;
}

.cyber-hero__background-video.is-ready {
  opacity: 1;
}

@media (max-width: 767px) {
  /* Keep phones on the CSS gradient without fetching the 1600px poster. */
  .cyber-hero__monterey-poster {
    background: var(--cyber-monterey-bg);
    filter: none;
    transform: none;
  }
}
</style>
