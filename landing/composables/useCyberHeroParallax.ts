import { onMounted, onUnmounted, type Ref } from "vue";

export function useCyberHeroParallax(rootRef: Ref<HTMLElement | null>) {
  let teardown: (() => void) | undefined;

  onMounted(() => {
    const root = rootRef.value;
    const background = root?.querySelector<HTMLElement>(".cyber-hero__background");
    if (!root || !background) return;

    const motion = window.matchMedia("(min-width: 768px) and (prefers-reduced-motion: no-preference)");
    let frame = 0;
    let visible = false;
    let lastOffset = "0";
    const active = () => visible && motion.matches && !document.hidden;
    const setOffset = (offset: string) => {
      if (offset === lastOffset) return;
      lastOffset = offset;
      background.style.setProperty("--hero-scroll", offset);
    };
    const update = () => {
      frame = 0;
      if (!active()) return;

      // Read geometry once per frame, then update only the layer that uses the value.
      const offset = Math.max(-600, Math.min(600, -root.getBoundingClientRect().top));
      setOffset(offset.toFixed(2));
    };
    const schedule = () => {
      if (!frame && active()) frame = requestAnimationFrame(update);
    };
    const sync = () => {
      if (active()) {
        schedule();
      } else {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        setOffset("0");
      }
    };

    const observer = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      sync();
    });
    observer.observe(root);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    document.addEventListener("visibilitychange", sync);
    motion.addEventListener("change", sync);

    teardown = () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      document.removeEventListener("visibilitychange", sync);
      motion.removeEventListener("change", sync);
      background.style.removeProperty("--hero-scroll");
    };
  });

  onUnmounted(() => teardown?.());
}
