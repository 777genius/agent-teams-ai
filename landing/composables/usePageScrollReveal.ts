import { onBeforeUnmount, onMounted, type Ref } from "vue";

// Leaf groups only: no transforms on ancestors of the sticky comparison table.
const revealSelector = [
  ".screenshots-section__header", ".features-section__header", ".download-section__header",
  ".comparison-section__header", ".pricing-section__header", ".faq-section__header",
  ".screenshots-section__card", ".feature-card", ".download-section__card",
  ".pricing-card", ".faq-section__panel", ".shared-sign-in h2", ".shared-sign-in p",
].join(",");

export function usePageScrollReveal(rootRef: Ref<HTMLElement | null>) {
  const seen = new WeakSet<HTMLElement>();
  const pending = new Set<HTMLElement>();
  const animations = new Map<HTMLElement, Animation>();
  const additions = new Set<Element>();
  let observer: IntersectionObserver | null = null;
  let mutations: MutationObserver | null = null;
  let motion: MediaQueryList | null = null;
  let scanFrame = 0;

  function isProtected(element: HTMLElement) {
    if (element.contains(document.activeElement)) return true;
    try {
      const anchor = document.getElementById(decodeURIComponent(window.location.hash.slice(1)));
      return Boolean(anchor && (anchor.contains(element) || element.contains(anchor)));
    } catch {
      return false;
    }
  }

  function cancelProtected() {
    for (const [element, animation] of animations) {
      if (isProtected(element)) {
        animation.cancel();
        animations.delete(element);
      }
    }
  }

  function collect(branch: Element) {
    const elements = branch.matches(revealSelector) ? [branch] : [];
    elements.push(...branch.querySelectorAll(revealSelector));
    for (const element of elements) {
      if (!(element instanceof HTMLElement) || seen.has(element)) continue;
      seen.add(element);
      const rect = element.getBoundingClientRect();
      // No hidden classes: SSR, JS failure and already-visible content stay readable.
      if (motion?.matches || rect.top < window.innerHeight - 96 || !rect.height || isProtected(element)) continue;
      pending.add(element);
      observer?.observe(element);
    }
  }

  function scanAdditions() {
    scanFrame = 0;
    for (const branch of additions) if (branch.isConnected) collect(branch);
    additions.clear();
    for (const element of pending) {
      if (!element.isConnected) {
        observer?.unobserve(element);
        pending.delete(element);
      }
    }
  }

  function syncMotion() {
    if (!motion?.matches) return;
    for (const animation of animations.values()) animation.cancel();
    animations.clear();
    observer?.disconnect();
    pending.clear();
  }

  onMounted(() => {
    const root = rootRef.value;
    if (!root || !window.IntersectionObserver) return;
    motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const element = entry.target as HTMLElement;
        observer?.unobserve(element);
        pending.delete(element);
        if (motion?.matches || isProtected(element) || !element.animate) continue;
        const animation = element.animate([
          { opacity: 0.15, translate: "0 16px" },
          { opacity: 1, translate: "0 0" },
        ], { duration: 450, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)" });
        animations.set(element, animation);
        animation.onfinish = () => animations.delete(element);
      }
    }, { rootMargin: "0px 0px -96px", threshold: 0.1 });
    collect(root);
    mutations = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) if (node instanceof Element) additions.add(node);
      }
      if (!scanFrame && additions.size) scanFrame = requestAnimationFrame(scanAdditions);
    });
    mutations.observe(root, { childList: true, subtree: true });
    root.addEventListener("focusin", cancelProtected);
    window.addEventListener("hashchange", cancelProtected);
    motion.addEventListener("change", syncMotion);
  });

  onBeforeUnmount(() => {
    observer?.disconnect();
    mutations?.disconnect();
    if (scanFrame) cancelAnimationFrame(scanFrame);
    for (const animation of animations.values()) animation.cancel();
    animations.clear();
    pending.clear();
    additions.clear();
    rootRef.value?.removeEventListener("focusin", cancelProtected);
    window.removeEventListener("hashchange", cancelProtected);
    motion?.removeEventListener("change", syncMotion);
  });
}
