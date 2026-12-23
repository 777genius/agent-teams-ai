<!-- Adapted from Vue Bits (David Haz); see /licenses/LICENSE.vue-bits-effects.txt. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, type CSSProperties } from 'vue';
import { THEMES, PILLS, SIZES, DEFAULT_ITEMS, MAX_DROPS, MAX_PILLS, MARGIN, parse, contrastInk, clamp01, travelEase, bezier, pillPath, build, GooeyNavNodeView } from './gooey-nav-core';
import type { GooeyNavPalette, GooeyNavItem, GooeyNavProps, Rect, PillState, Drop, Box, Blob } from './gooey-nav-core';

const props = withDefaults(defineProps<GooeyNavProps>(), {
  items: () => DEFAULT_ITEMS,
  initialActiveIndex: 0,
  activeIndex: undefined,
  onChange: undefined,
  theme: 'dark',
  color: undefined,
  activeTextColor: undefined,
  colors: () => [],
  size: 'md',
  frame: true,
  animationTime: 600,
  particleCount: 15,
  timeVariance: 300,
  spread: 56,
  gooeyness: 0.5,
  wobble: 0.5,
  hoverEffect: true,
  className: '',
  style: undefined
});

const innerIndex = ref(props.initialActiveIndex);
const current = computed(() =>
  Math.min(Math.max(-1, props.activeIndex ?? innerIndex.value), Math.max(-1, props.items.length - 1))
);
const stageRef = ref<HTMLDivElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);
const listRef = ref<HTMLUListElement | null>(null);
const overlayRef = ref<HTMLUListElement | null>(null);
const fallbackRef = ref<HTMLSpanElement | null>(null);
let engine: { go: (index: number) => void; refresh: () => void } | null = null;
let teardown: (() => void) | null = null;

const palette = computed<GooeyNavPalette>(() => (props.theme === 'light' ? 'light' : 'dark'));
const pillColor = computed(() => props.color || PILLS[palette.value].color);
const pillRgb = computed(() => parse(pillColor.value));
const settings = computed(() => ({
  animationTime: props.animationTime,
  particleCount: props.particleCount,
  timeVariance: props.timeVariance,
  spread: props.spread,
  gooeyness: props.gooeyness,
  wobble: props.wobble,
  hoverEffect: props.hoverEffect,
  pillRgb: pillRgb.value,
  tints: props.colors.map(parse),
  hoverRgb: parse(PILLS[palette.value].hover),
  shadow: PILLS[palette.value].shadow
}));

const textColor = computed(() => props.activeTextColor || contrastInk(pillRgb.value));

const navClass = computed(() =>
  `gooey-nav ${SIZES[props.size] ?? SIZES.md}${props.frame ? ' gooey-nav--framed' : ''} ${props.className}`.trim()
);

const navStyle = computed(
  () =>
    ({
      ...THEMES[palette.value],
      '--gn-pill': pillColor.value,
      '--gn-active-ink': textColor.value,
      ...(props.style ?? {})
    }) as CSSProperties
);

const select = (index: number) => {
  if (index === current.value) return;
  if (props.activeIndex === undefined) innerIndex.value = index;
  props.onChange?.(index, props.items[index]);
};

const onLinkClick = (event: MouseEvent, item: GooeyNavItem, index: number) => {
  if (!item.href || item.href === '#') event.preventDefault();
  select(index);
};

const createEngine = () => {
  const stage = stageRef.value;
  const canvas = canvasRef.value;
  const list = listRef.value;
  const overlay = overlayRef.value;
  const fallback = fallbackRef.value;
  if (!stage || !canvas || !list || !overlay || !fallback) return null;

  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reduced = motionQuery.matches;
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false });
  const pipeline = gl ? build(gl) : null;
  fallback.style.display = pipeline ? 'none' : 'block';
  canvas.style.display = pipeline ? 'block' : 'none';

  const view = { width: 0, height: 0 };
  let rects: Rect[] = [];
  let target = -1;
  const pills = new Map<number, PillState>();
  const drops: Drop[] = [];
  const hover = { x: 0, y: 0, w: 0, h: 0, alpha: 0, index: -1 };
  const pillData = new Float32Array(MAX_PILLS * 4);
  const dropData = new Float32Array(MAX_DROPS * 4);
  const tailData = new Float32Array(MAX_DROPS * 2);
  const tintData = new Float32Array(MAX_DROPS * 3);
  let raf = 0;
  let last = 0;
  let disposed = false;

  const measure = () => {
    const box = stage.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    view.width = box.width;
    view.height = box.height;
    const outerWidth = box.width + MARGIN * 2;
    const outerHeight = box.height + MARGIN * 2;
    Object.assign(canvas.style, {
      left: `${-MARGIN}px`,
      top: `${-MARGIN}px`,
      width: `${outerWidth}px`,
      height: `${outerHeight}px`
    });
    const width = Math.max(1, Math.round(outerWidth * ratio));
    const height = Math.max(1, Math.round(outerHeight * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    rects = Array.from(list.children).map(item => {
      const rect = item.getBoundingClientRect();
      return { x: rect.left - box.left, y: rect.top - box.top, w: rect.width, h: rect.height };
    });
  };

  const trace = (boxes: Box[], blobs: Blob[], smooth: number) => {
    const field = (x: number, y: number) => {
      let d = 1e5;
      const merge = (value: number) => {
        const h = clamp01(0.5 + (0.5 * (value - d)) / smooth);
        d = value + (d - value) * h - smooth * h * (1 - h);
      };
      for (const box of boxes) {
        const r = Math.min(box.hw, box.hh);
        const qx = Math.abs(x - box.cx) - box.hw + r;
        const qy = Math.abs(y - box.cy) - box.hh + r;
        merge(Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r);
      }
      for (const blob of blobs) {
        const px = x - blob.x;
        const py = y - blob.y;
        const bx = -blob.tx;
        const by = -blob.ty;
        const span = bx * bx + by * by;
        const h = span > 0.0001 ? clamp01((px * bx + py * by) / span) : 0;
        const value = Math.hypot(px - bx * h, py - by * h) - blob.r;
        if (value > d + smooth) continue;
        merge(value);
      }
      return d;
    };
    const step = 2;
    const parts: string[] = [];
    for (let y = 0; y < view.height; y += 1) {
      const cy = y + 0.5;
      let previous = field(0, cy);
      let start: number | null = previous < 0 ? 0 : null;
      for (let x = step; x <= view.width + step; x += step) {
        const value = field(Math.min(x, view.width), cy);
        if (previous < 0 !== value < 0) {
          const cross = x - step + (step * previous) / (previous - value);
          if (value < 0) start = cross;
          else if (start !== null) {
            parts.push(`M${start.toFixed(1)},${y}H${cross.toFixed(1)}V${y + 1}H${start.toFixed(1)}Z`);
            start = null;
          }
        }
        previous = value;
      }
      if (start !== null) parts.push(`M${start.toFixed(1)},${y}H${view.width}V${y + 1}H${start.toFixed(1)}Z`);
    }
    return parts.join('');
  };

  const pill = (index: number): PillState => {
    if (!pills.has(index)) pills.set(index, { mass: 0, scale: 0, velocity: 0, outgoing: 0 });
    return pills.get(index) as PillState;
  };

  const shape = (index: number, amount: number): Rect | null => {
    const rect = rects[index];
    if (!rect || amount <= 0.002) return null;
    const h = rect.h * Math.min(1.08, 0.42 + 0.58 * Math.sqrt(Math.max(0, amount)));
    const w = Math.max(h, rect.w * Math.max(0, amount) ** 0.75);
    return { x: rect.x + rect.w / 2 - w / 2, y: rect.y + rect.h / 2 - h / 2, w, h };
  };

  const plan = (drop: Drop, index: number, now: number, fresh: boolean) => {
    const s = settings.value;
    const rect = rects[index];
    if (!rect) return;
    const reach = Math.max(0, s.spread);
    const ex = rect.x + rect.w / 2 + (Math.random() - 0.5) * rect.w * 0.45;
    const ey = rect.y + rect.h / 2 + (Math.random() - 0.5) * rect.h * 0.2;
    const base = Math.max(0.15, s.animationTime / 1000);
    const variance = (Math.random() - 0.5) * (Math.max(0, s.timeVariance) / 1000);
    const duration = Math.max(0.15, base * (0.62 + Math.random() * 0.32) + variance * 0.6);
    const out = Math.random() * Math.PI * 2;
    const into = Math.random() * Math.PI * 2;
    const burst = reach * (0.7 + Math.random() * 0.6);
    const swing = reach * (0.55 + Math.random() * 0.55);
    const carry = Math.min(duration / 3, 0.12);
    drop.index = index;
    drop.start = now;
    drop.duration = duration;
    drop.path = [
      drop.x,
      drop.y,
      fresh ? drop.x + Math.cos(out) * burst * 1.6 : drop.x + drop.vx * carry,
      fresh ? drop.y + Math.sin(out) * burst * 1.6 : drop.y + drop.vy * carry,
      ex + Math.cos(into) * swing * 1.5,
      ey + Math.sin(into) * swing * 1.5,
      ex,
      ey
    ];
  };

  const emit = (from: number, to: number, now: number) => {
    const s = settings.value;
    const source = pills.get(from);
    const rect = rects[from];
    if (!source || !rect || !rects[to]) return;
    const available = source.mass - source.outgoing;
    if (available <= 0.002) return;
    const room = MAX_DROPS - drops.length;
    const count = Math.min(room, Math.max(1, Math.round(Math.max(1, s.particleCount) * available)));
    if (count <= 0) return;
    const window = Math.max(0.15, s.animationTime / 1000) * 0.16;
    for (let i = 0; i < count; i++) {
      const mass = available / count;
      source.outgoing += mass;
      drops.push({
        x: rect.x + rect.w / 2 + (Math.random() - 0.5) * rect.w * 0.6,
        y: rect.y + rect.h / 2 + (Math.random() - 0.5) * rect.h * 0.3,
        vx: 0,
        vy: 0,
        mass,
        size: 0.8 + Math.random() * 0.4,
        given: 0,
        source: from,
        index: to,
        leave: now + Math.random() * window * 1000,
        emerged: 0,
        absorbed: 0,
        state: 'waiting',
        tint: s.tints.length ? s.tints[Math.floor(Math.random() * s.tints.length)] : null
      });
    }
  };

  const render = () => {
    const s = settings.value;
    const height = rects[target]?.h ?? rects[0]?.h ?? 36;
    const smooth = height * (0.18 + 0.5 * clamp01(s.gooeyness));
    const boxes: Box[] = [];
    const blobs: Blob[] = [];
    for (const [index, state] of pills) {
      const box = shape(index, state.scale);
      if (box) boxes.push({ cx: box.x + box.w / 2, cy: box.y + box.h / 2, hw: box.w / 2, hh: box.h / 2 });
    }
    for (const drop of drops) {
      if (drop.state === 'waiting') continue;
      const radius = 0.26 * height * drop.size * Math.min(drop.emerged, 1 - drop.absorbed);
      if (radius <= 0.05) continue;
      const speed = Math.hypot(drop.vx, drop.vy);
      const length = Math.min(radius * 1.1, speed * 0.018);
      blobs.push({
        x: drop.x,
        y: drop.y,
        r: radius,
        tx: speed > 0.01 ? (drop.vx / speed) * length : 0,
        ty: speed > 0.01 ? (drop.vy / speed) * length : 0,
        tint: drop.tint
      });
    }

    const settledPill = boxes.length === 1 && !blobs.length;
    if (settledPill) {
      const box = boxes[0];
      overlay.style.clipPath = `path('${pillPath(box.cx - box.hw, box.cy - box.hh, box.hw * 2, box.hh * 2)}')`;
    } else {
      overlay.style.clipPath = `path('${trace(boxes, blobs, smooth) || 'M0,0Z'}')`;
    }
    overlay.style.visibility = 'visible';

    if (!pipeline || !gl) {
      const box = shape(target, 1);
      if (box) {
        fallback.style.transform = `translate(${box.x.toFixed(2)}px, ${box.y.toFixed(2)}px)`;
        fallback.style.width = `${box.w}px`;
        fallback.style.height = `${box.h}px`;
      }
      fallback.style.opacity = box ? '1' : '0';
      return;
    }

    let slot = 0;
    for (const box of boxes) {
      if (slot >= MAX_PILLS) break;
      pillData[slot * 4] = box.cx + MARGIN;
      pillData[slot * 4 + 1] = box.cy + MARGIN;
      pillData[slot * 4 + 2] = box.hw;
      pillData[slot * 4 + 3] = box.hh;
      slot += 1;
    }
    pillData.fill(0, slot * 4);
    let count = 0;
    for (const blob of blobs) {
      if (count >= MAX_DROPS) break;
      dropData[count * 4] = blob.x + MARGIN;
      dropData[count * 4 + 1] = blob.y + MARGIN;
      dropData[count * 4 + 2] = blob.r;
      dropData[count * 4 + 3] = 0;
      tailData[count * 2] = blob.tx;
      tailData[count * 2 + 1] = blob.ty;
      const tint = blob.tint || s.pillRgb;
      tintData[count * 3] = tint[0];
      tintData[count * 3 + 1] = tint[1];
      tintData[count * 3 + 2] = tint[2];
      count += 1;
    }

    const { program, uniforms, buffer, position } = pipeline;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(uniforms.uSize, view.width + MARGIN * 2, view.height + MARGIN * 2);
    gl.uniform1f(uniforms.uRatio, canvas.width / Math.max(1, view.width + MARGIN * 2));
    gl.uniform4fv(uniforms.uPills, pillData);
    gl.uniform4f(uniforms.uHover, hover.x + MARGIN, hover.y + MARGIN, hover.w / 2, hover.h / 2);
    gl.uniform4fv(uniforms.uDrops, dropData);
    gl.uniform2fv(uniforms.uTails, tailData);
    gl.uniform3fv(uniforms.uTints, tintData);
    gl.uniform1i(uniforms.uCount, count);
    gl.uniform1f(uniforms.uSmooth, smooth);
    gl.uniform3f(uniforms.uPill, s.pillRgb[0], s.pillRgb[1], s.pillRgb[2]);
    gl.uniform4f(uniforms.uHoverColor, s.hoverRgb[0], s.hoverRgb[1], s.hoverRgb[2], s.hoverRgb[3] * hover.alpha);
    gl.uniform1f(uniforms.uShadow, s.shadow);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };

  const frame = (now: number) => {
    raf = 0;
    const s = settings.value;
    const dt = Math.min(0.05, (now - last) / 1000 || 0);
    last = now;
    const emergeTime = 0.09;
    const absorbTime = 0.12;

    for (let i = drops.length - 1; i >= 0; i--) {
      const drop = drops[i];
      if (drop.state === 'waiting') {
        if (now < drop.leave) continue;
        drop.state = 'flying';
        plan(drop, drop.index, now, true);
      }
      if (drop.state === 'flying') {
        drop.emerged = Math.min(1, drop.emerged + dt / emergeTime);
        const source = pills.get(drop.source);
        if (source && drop.given < drop.mass) {
          const step = Math.min(drop.mass * (dt / emergeTime), drop.mass - drop.given);
          source.mass = Math.max(0, source.mass - step);
          source.outgoing = Math.max(0, source.outgoing - step);
          drop.given += step;
        }
        const t = clamp01((now - (drop.start ?? now)) / 1000 / (drop.duration ?? 1));
        const eased = travelEase(t);
        const [x0, y0, x1, y1, x2, y2, x3, y3] = drop.path ?? [
          drop.x,
          drop.y,
          drop.x,
          drop.y,
          drop.x,
          drop.y,
          drop.x,
          drop.y
        ];
        const x = bezier(x0, x1, x2, x3, eased);
        const y = bezier(y0, y1, y2, y3, eased);
        if (dt > 0) {
          drop.vx = (x - drop.x) / dt;
          drop.vy = (y - drop.y) / dt;
        }
        drop.x = x;
        drop.y = y;
        if (t >= 1) {
          if (source && drop.given < drop.mass) {
            const remaining = drop.mass - drop.given;
            source.mass = Math.max(0, source.mass - remaining);
            source.outgoing = Math.max(0, source.outgoing - remaining);
            drop.given = drop.mass;
          }
          drop.state = 'absorbing';
        }
      }
      if (drop.state === 'absorbing') {
        const step = Math.min(1 - drop.absorbed, dt / absorbTime);
        drop.absorbed += step;
        drop.vx *= 0.8;
        drop.vy *= 0.8;
        const host = pill(drop.index);
        host.mass = Math.min(1, host.mass + drop.mass * step);
        if (drop.absorbed >= 1) drops.splice(i, 1);
      }
    }

    const zeta = reduced ? 1 : 1 - 0.72 * clamp01(s.wobble);
    const omega = 26;
    const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
    const h = dt / steps;
    for (const [index, state] of pills) {
      for (let n = 0; n < steps; n++) {
        state.velocity += (omega * omega * (state.mass - state.scale) - 2 * zeta * omega * state.velocity) * h;
        state.scale += state.velocity * h;
      }
      if (index !== target && state.mass <= 0.002 && state.outgoing <= 0.002 && Math.abs(state.scale) < 0.004) {
        pills.delete(index);
      }
    }

    if (hover.index >= 0 && rects[hover.index]) {
      const rect = rects[hover.index];
      const k = 1 - Math.exp(-dt / 0.06);
      hover.x += (rect.x + rect.w / 2 - hover.x) * k;
      hover.y += (rect.y + rect.h / 2 - hover.y) * k;
      hover.w += (rect.w - hover.w) * k;
      hover.h += (rect.h - hover.h) * k;
    }
    const hoverGoal = s.hoverEffect && hover.index >= 0 && hover.index !== target ? 1 : 0;
    hover.alpha += (hoverGoal - hover.alpha) * (1 - Math.exp(-dt / 0.08));

    render();

    const host = pills.get(target);
    const resting =
      drops.length === 0 &&
      pills.size === 1 &&
      host &&
      Math.abs(host.mass - host.scale) < 0.0008 &&
      Math.abs(host.velocity) < 0.004;
    const hoverRect = rects[hover.index];
    const hovering =
      Math.abs(hoverGoal - hover.alpha) > 0.003 ||
      (hoverRect && Math.abs(hoverRect.x + hoverRect.w / 2 - hover.x) + Math.abs(hoverRect.w - hover.w) > 0.1);
    if (!resting || hovering) raf = requestAnimationFrame(frame);
    else {
      host.mass = 1;
      host.scale = 1;
      host.velocity = 0;
      hover.alpha = hoverGoal;
      render();
    }
  };

  const wake = () => {
    if (raf || disposed) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  };

  const settle = (index: number) => {
    pills.clear();
    drops.length = 0;
    target = index;
    const state = pill(index);
    state.mass = 1;
    state.scale = 1;
    state.velocity = 0;
    render();
  };

  const go = (index: number, animate: boolean) => {
    if (index === target) return;
    if (!pipeline || !gl || !rects[index] || !animate || reduced || target < 0) {
      settle(index);
      return;
    }
    const now = performance.now();
    target = index;
    pill(index);
    for (const drop of drops) {
      drop.index = index;
      if (drop.state === 'flying') plan(drop, index, now, false);
      if (drop.state === 'absorbing') {
        drop.state = 'flying';
        drop.mass *= 1 - drop.absorbed;
        drop.absorbed = 0;
        plan(drop, index, now, false);
      }
    }
    for (const from of [...pills.keys()]) {
      if (from !== index) emit(from, index, now);
    }
    wake();
  };

  const onOver = (event: PointerEvent) => {
    const item = (event.target as Element).closest<HTMLElement>('[data-gooey-index]');
    if (!item || !list.contains(item)) return;
    const index = Number(item.dataset.gooeyIndex);
    const rect = rects[index];
    if (!rect) return;
    if (hover.alpha < 0.01) {
      hover.x = rect.x + rect.w / 2;
      hover.y = rect.y + rect.h / 2;
      hover.w = rect.w;
      hover.h = rect.h;
    }
    hover.index = index;
    wake();
  };

  const onLeave = () => {
    hover.index = -1;
    wake();
  };

  const onMotionChange = (event: MediaQueryListEvent) => {
    reduced = event.matches;
    if (reduced) {
      cancelAnimationFrame(raf);
      raf = 0;
      hover.index = -1;
      hover.alpha = 0;
      settle(current.value);
    }
  };
  motionQuery.addEventListener('change', onMotionChange);

  const resizeObserver = new ResizeObserver(() => {
    measure();
    if (!drops.length) settle(target < 0 ? current.value : target);
    else render();
  });
  resizeObserver.observe(stage);
  resizeObserver.observe(list);

  list.addEventListener('pointerover', onOver);
  list.addEventListener('pointerleave', onLeave);

  measure();
  settle(current.value);
  document.fonts?.ready.then(() => {
    if (disposed) return;
    measure();
    if (!drops.length) settle(target);
  });

  engine = {
    go: index => go(index, true),
    refresh: () => {
      render();
      wake();
    }
  };

  return () => {
    disposed = true;
    cancelAnimationFrame(raf);
    resizeObserver.disconnect();
    list.removeEventListener('pointerover', onOver);
    list.removeEventListener('pointerleave', onLeave);
    motionQuery.removeEventListener('change', onMotionChange);
    if (gl && pipeline) {
      gl.deleteBuffer(pipeline.buffer);
      gl.deleteProgram(pipeline.program);
    }
    engine = null;
  };
};

const start = () => {
  teardown?.();
  teardown = createEngine();
};

onMounted(start);

watch(
  () => props.items.length,
  () => start(),
  { flush: 'post' }
);

watch(current, index => engine?.go(index), { flush: 'post' });

watch(
  () => [pillColor.value, palette.value, props.gooeyness, props.size, props.frame],
  () => engine?.refresh(),
  { flush: 'post' }
);

onBeforeUnmount(() => {
  teardown?.();
  teardown = null;
});
</script>

<template>
  <nav :class="navClass" :style="navStyle">
    <span v-if="frame" class="gooey-nav__rim" />
    <div ref="stageRef" class="gooey-nav__stage">
      <canvas ref="canvasRef" class="gooey-nav__canvas" aria-hidden="true" />
      <span ref="fallbackRef" class="gooey-nav__fallback" aria-hidden="true" />
      <ul ref="listRef" class="gooey-nav__list">
        <li
          v-for="(item, index) in items"
          :key="index"
          class="gooey-nav__item"
          :data-gooey-index="index"
          :data-active="index === current ? '' : undefined"
        >
          <a
            v-if="item.href"
            :href="item.href"
            class="gooey-nav__link"
            :aria-current="index === current ? 'page' : undefined"
            @click="onLinkClick($event, item, index)"
          >
            <span v-if="item.icon" class="gooey-nav__icon"><GooeyNavNodeView :node="item.icon" /></span>
            <span v-if="item.label" class="gooey-nav__label"><span class="app-header__nav-label--full">{{ item.label }}</span><span class="app-header__nav-label--short">{{ item.shortLabel || item.label }}</span></span>
          </a>
          <button
            v-else
            type="button"
            class="gooey-nav__link"
            :aria-current="index === current ? 'page' : undefined"
            @click="onLinkClick($event, item, index)"
          >
            <span v-if="item.icon" class="gooey-nav__icon"><GooeyNavNodeView :node="item.icon" /></span>
            <span v-if="item.label" class="gooey-nav__label"><span class="app-header__nav-label--full">{{ item.label }}</span><span class="app-header__nav-label--short">{{ item.shortLabel || item.label }}</span></span>
          </button>
        </li>
      </ul>
      <ul ref="overlayRef" class="gooey-nav__list gooey-nav__list--active" aria-hidden="true">
        <li v-for="(item, index) in items" :key="index" class="gooey-nav__item">
          <span class="gooey-nav__link">
            <span v-if="item.icon" class="gooey-nav__icon"><GooeyNavNodeView :node="item.icon" /></span>
            <span v-if="item.label" class="gooey-nav__label"><span class="app-header__nav-label--full">{{ item.label }}</span><span class="app-header__nav-label--short">{{ item.shortLabel || item.label }}</span></span>
          </span>
        </li>
      </ul>
    </div>
  </nav>
</template>

<style src="./GooeyNav.css"></style>
