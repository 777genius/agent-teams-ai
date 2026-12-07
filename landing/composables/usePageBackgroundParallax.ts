import { onBeforeUnmount, onMounted, type Ref } from "vue";

export function usePageBackgroundParallax(layerRef: Ref<HTMLElement | null>) {
  let frame = 0;
  let motion: MediaQueryList | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let hero: HTMLElement | null = null;
  let lastOffset = Number.NaN;

  function update() {
    frame = 0;
    const layer = layerRef.value;
    if (!layer) return;
    const travel = window.innerWidth < 768 ? 16 : 40;
    const heroEnd = hero ? hero.offsetTop + hero.offsetHeight : 0;
    const start = Math.max(0, heroEnd - window.innerHeight);
    const range = Math.max(1, document.documentElement.scrollHeight - window.innerHeight - start);
    const progress = Math.min(1, Math.max(0, (window.scrollY - start) / range));
    const offset = motion?.matches ? 0 : Math.round((0.5 - progress) * travel * 100) / 100;
    if (offset === lastOffset) return;
    lastOffset = offset;
    layer.style.transform = `translate3d(0, ${offset}px, 0)`;
  }

  function schedule() {
    if (!frame && !document.hidden && !motion?.matches) frame = requestAnimationFrame(update);
  }

  function syncMotion() {
    if (!motion?.matches) {
      schedule();
      return;
    }
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    lastOffset = Number.NaN;
    if (layerRef.value) layerRef.value.style.transform = "none";
  }

  onMounted(() => {
    motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    hero = document.getElementById("hero");
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    document.addEventListener("visibilitychange", schedule);
    motion.addEventListener("change", syncMotion);
    resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(document.documentElement);
    if (hero) resizeObserver.observe(hero);
    schedule();
  });

  onBeforeUnmount(() => {
    if (frame) cancelAnimationFrame(frame);
    resizeObserver?.disconnect();
    window.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", schedule);
    document.removeEventListener("visibilitychange", schedule);
    motion?.removeEventListener("change", syncMotion);
  });
}
