<script setup lang="ts">
import { isLowEffectBudget } from "~/utils/effectBudget";
// Keep the Galaxy shader chunk out of phones and reduced-motion sessions.
const Galaxy = defineAsyncComponent(() => import("./backgrounds/PageGalaxy.vue"));
const { isDark } = useBrowserTheme();
const viewportRef = ref<HTMLElement | null>(null);
const liveAllowed = ref(false);
let teardown: (() => void) | undefined;

onMounted(() => {
  const target = viewportRef.value;
  if (!target) return;
  const desktop = window.matchMedia("(min-width: 768px)");
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let visible = false;
  const sync = () => {
    liveAllowed.value = desktop.matches && !motion.matches && !isLowEffectBudget(navigator) && visible && !document.hidden;
  };
  const observer = new IntersectionObserver(([entry]) => {
    visible = Boolean(entry?.isIntersecting);
    sync();
  });
  observer.observe(target);
  desktop.addEventListener("change", sync);
  motion.addEventListener("change", sync);
  document.addEventListener("visibilitychange", sync);
  teardown = () => {
    observer.disconnect();
    desktop.removeEventListener("change", sync);
    motion.removeEventListener("change", sync);
    document.removeEventListener("visibilitychange", sync);
  };
});

onBeforeUnmount(() => teardown?.());
</script>

<template>
  <div class="page-bg" aria-hidden="true">
    <div ref="viewportRef" class="page-bg__viewport">
      <div class="page-bg__ambient" />
      <component :is="Galaxy" v-if="liveAllowed" :light-mode="!isDark" />
    </div>
  </div>
</template>

<style scoped>
.page-bg {
  --page-star: rgba(150, 199, 255, 0.5);
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 0;
}

.v-theme--light .page-bg {
  --page-star: rgba(18, 49, 92, 0.4);
}

.page-bg__viewport {
  position: sticky;
  top: 0;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
}

/* Static stars are also the no-JS, phone, reduced-motion and WebGL fallback. */
.page-bg__ambient {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(1px 1px at 8% 16%, var(--page-star) 70%, transparent),
    radial-gradient(1px 1px at 19% 72%, var(--page-star) 70%, transparent),
    radial-gradient(1.5px 1.5px at 27% 39%, var(--page-star) 70%, transparent),
    radial-gradient(1px 1px at 36% 87%, var(--page-star) 70%, transparent),
    radial-gradient(1px 1px at 42% 8%, var(--page-star) 70%, transparent),
    radial-gradient(1.5px 1.5px at 53% 61%, var(--page-star) 70%, transparent),
    radial-gradient(1px 1px at 61% 28%, var(--page-star) 70%, transparent),
    radial-gradient(1px 1px at 69% 91%, var(--page-star) 70%, transparent),
    radial-gradient(1.5px 1.5px at 77% 47%, var(--page-star) 70%, transparent),
    radial-gradient(1px 1px at 86% 11%, var(--page-star) 70%, transparent),
    radial-gradient(1px 1px at 94% 78%, var(--page-star) 70%, transparent),
    radial-gradient(1px 1px at 4% 52%, var(--page-star) 70%, transparent),
    radial-gradient(ellipse at 8% 24%, rgba(0, 234, 255, 0.055), transparent 48%),
    radial-gradient(ellipse at 94% 74%, rgba(139, 92, 255, 0.065), transparent 48%);
}
</style>
