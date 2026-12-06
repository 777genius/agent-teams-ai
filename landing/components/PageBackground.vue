<script setup lang="ts">
const layerRef = ref<HTMLElement | null>(null);
usePageBackgroundParallax(layerRef);
</script>

<template>
  <div class="page-bg" aria-hidden="true">
    <div class="page-bg__viewport">
      <div ref="layerRef" class="page-bg__ambient" />
    </div>
  </div>
</template>

<style scoped>
.page-bg {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 0;
}

.page-bg__viewport {
  position: sticky;
  top: 0;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
}

/* Only this viewport-sized surface moves, never a full-page GPU texture. */
.page-bg__ambient {
  position: absolute;
  inset: -40px 0;
  background:
    radial-gradient(ellipse at 8% 24%, rgba(0, 234, 255, 0.055), transparent 48%),
    radial-gradient(ellipse at 94% 74%, rgba(139, 92, 255, 0.065), transparent 48%),
    linear-gradient(var(--at-grid-line) 1px, transparent 1px) 0 0 / 60px 60px,
    linear-gradient(90deg, var(--at-grid-line) 1px, transparent 1px) 0 0 / 60px 60px;
}

@media (max-width: 767px) {
  .page-bg__ambient {
    inset-block: -16px;
    background-size: auto, auto, 48px 48px, 48px 48px;
  }
}
</style>
