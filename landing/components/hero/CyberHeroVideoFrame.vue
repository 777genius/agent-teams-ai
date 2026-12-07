<script setup lang="ts">
const { t } = useI18n();
</script>

<template>
  <div
    id="hero-demo"
    class="cyber-video-frame"
    role="region"
    :aria-label="t('hero.videoFrameLabel')"
  >
    <div class="cyber-video-frame__bezel" aria-hidden="true" />
    <div class="cyber-video-frame__status" aria-hidden="true">
      <span>{{ t('hero.commandFeed') }}</span>
      <span>{{ t('hero.liveDemo') }}</span>
    </div>
    <div class="cyber-video-frame__content">
      <HeroDemoVideo />
    </div>
    <div class="cyber-video-frame__corner cyber-video-frame__corner--tl" aria-hidden="true" />
    <div class="cyber-video-frame__corner cyber-video-frame__corner--tr" aria-hidden="true" />
    <div class="cyber-video-frame__corner cyber-video-frame__corner--bl" aria-hidden="true" />
    <div class="cyber-video-frame__corner cyber-video-frame__corner--br" aria-hidden="true" />
  </div>
</template>

<style scoped>
/* Fade a pre-painted rim instead of animating blur or the player's geometry. */
.cyber-video-frame::after {
  content: '';
  position: absolute;
  inset: 1px;
  z-index: 6;
  pointer-events: none;
  border: 1px solid rgba(124, 248, 255, 0.85);
  clip-path: inherit;
  box-shadow: inset 0 0 18px rgba(0, 234, 255, 0.24), inset 0 0 3px rgba(224, 182, 255, 0.9);
  opacity: 0;
  transition: opacity 180ms ease;
}
.cyber-video-frame__corner {
  transition: transform 180ms ease;
}
.cyber-video-frame__status { transition: opacity 180ms ease; }
.cyber-video-frame :deep(.hero-video__poster-play) { transition: transform 180ms ease; }
.cyber-video-frame:focus-within::after { opacity: 1; }
.cyber-video-frame:focus-within :deep(.hero-video__poster-play) { transform: scale(1.08); }

@media (hover: hover) and (pointer: fine) {
  .cyber-video-frame:hover::after { opacity: 1; }
  .cyber-video-frame:hover .cyber-video-frame__corner { transform: scale(1.12); }
  .cyber-video-frame:hover .cyber-video-frame__status { opacity: 1; }
  .cyber-video-frame:hover :deep(.hero-video__poster-play) { transform: scale(1.08); }
}

@media (prefers-reduced-motion: reduce) {
  .cyber-video-frame::after,
  .cyber-video-frame__corner,
  .cyber-video-frame__status,
  .cyber-video-frame :deep(.hero-video__poster-play) { transition: none; }
  .cyber-video-frame:hover .cyber-video-frame__corner,
  .cyber-video-frame:focus-within :deep(.hero-video__poster-play),
  .cyber-video-frame:hover :deep(.hero-video__poster-play) { transform: none; }
}
</style>
