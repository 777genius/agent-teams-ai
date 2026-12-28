<script setup lang="ts">
// Vue Bits Galaxy adaptation; shader and full license provenance live alongside it
// and under /licenses/LICENSE.vue-bits-galaxy.txt.
import { GALAXY_FRAGMENT, GALAXY_VERTEX } from "./pageGalaxyShader";
import { isConstrainedEffectBudget } from "~/utils/effectBudget";

const props = defineProps<{ lightMode: boolean }>();
const containerRef = ref<HTMLDivElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);
const ready = ref(false);
let teardown: (() => void) | undefined;
let refresh: (() => void) | undefined;
const FRAME_MS = 1000 / 24;
const SCROLL_QUIET_MS = 96;
const MAX_PIXELS = 360_000;
const COLORS = new Float32Array([0.36, 0.85, 1, 0.65, 0.45, 1, 0.85, 0.65, 1, 1, 1, 1]);

watch(() => props.lightMode, () => refresh?.());

onMounted(() => {
  if (window.matchMedia("(max-width: 767px), (prefers-reduced-motion: reduce)").matches) return;
  const container = containerRef.value;
  const canvas = canvasRef.value;
  const pixelBudget = isConstrainedEffectBudget(navigator) ? 160_000 : MAX_PIXELS;
  const gl = canvas?.getContext("webgl2", {
    alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false,
    powerPreference: "low-power",
  });
  if (!container || !canvas || !gl) return;
  let program: WebGLProgram | null = null;
  let buffer: WebGLBuffer | null = null;
  let vao: WebGLVertexArrayObject | null = null;
  let uniforms: Record<string, WebGLUniformLocation | null> = {};
  let timer = 0;
  let raf = 0;
  let last = 0;
  let lastScroll = Number.NEGATIVE_INFINITY;
  let time = 0;
  let visible = false;
  let lost = false;

  const stop = () => {
    window.clearTimeout(timer);
    cancelAnimationFrame(raf);
    timer = raf = last = 0;
  };
  const release = () => {
    gl.deleteProgram(program);
    gl.deleteBuffer(buffer);
    gl.deleteVertexArray(vao);
    program = buffer = vao = null;
    uniforms = {};
    ready.value = false;
  };
  const initialize = () => {
    const vertex = gl.createShader(gl.VERTEX_SHADER);
    const fragment = gl.createShader(gl.FRAGMENT_SHADER);
    program = gl.createProgram();
    if (!vertex || !fragment || !program) {
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      release();
      return false;
    }
    gl.shaderSource(vertex, GALAXY_VERTEX);
    gl.shaderSource(fragment, GALAXY_FRAGMENT.replace("\n", "\n#define PALETTE\n"));
    gl.compileShader(vertex);
    gl.compileShader(fragment);
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.bindAttribLocation(program, 0, "aPosition");
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      release();
      return false;
    }
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
    for (let index = 0; index < count; index++) {
      const info = gl.getActiveUniform(program, index);
      if (info) uniforms[info.name.replace("[0]", "")] = gl.getUniformLocation(program, info.name);
    }
    buffer = gl.createBuffer();
    vao = gl.createVertexArray();
    if (!buffer || !vao) {
      release();
      return false;
    }
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    return true;
  };
  const render = () => {
    if (!program || lost || !visible || document.hidden) return;
    const u = uniforms;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(program);
    gl.bindVertexArray(vao);
    gl.uniform1f(u.uTime, time);
    gl.uniform2f(u.uResolution, canvas.width, canvas.height);
    gl.uniform2f(u.uFocal, 0.5, 0.5);
    gl.uniform2f(u.uRotation, 1, 0);
    gl.uniform1f(u.uGloss, time * 0.025);
    gl.uniform1f(u.uDepth, time * 0.015);
    gl.uniform1f(u.uDensity, 0.85);
    gl.uniform1f(u.uSpeed, 0.45);
    gl.uniform2f(u.uMouse, 0.5, 0.5);
    gl.uniform1f(u.uStarGlow, 0.0125);
    gl.uniform1f(u.uFlareGain, 0.18);
    gl.uniform1f(u.uTwinkleIntensity, 0.2);
    gl.uniform1f(u.uRotationAngle, time * 0.018);
    gl.uniform1i(u.uLayers, 2);
    gl.uniform3fv(u.uColors, COLORS);
    gl.uniform1i(u.uColorCount, 3);
    gl.uniform1f(u.uReveal, 1);
    gl.uniform1f(u.uMode, props.lightMode ? 3 : 1);
    gl.uniform1f(u.uOpacity, props.lightMode ? 0.65 : 0.7);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    ready.value = true;
  };
  // Leave the last frame on screen while native scrolling owns the frame budget.
  const scroll = () => { lastScroll = performance.now(); };
  const frame = (now: number) => {
    raf = 0;
    if (!visible || lost || document.hidden) return;
    const elapsed = last ? now - last : FRAME_MS;
    if (now - lastScroll < SCROLL_QUIET_MS) {
      last = 0;
      wake();
      return;
    }
    if (elapsed >= FRAME_MS - 0.5) {
      time += Math.min(elapsed / 1000, 0.1);
      last = now;
      render();
    }
    wake();
  };
  const wake = () => {
    if (timer || raf || !program || lost || !visible || document.hidden) return;
    const now = performance.now();
    timer = window.setTimeout(() => {
      timer = 0;
      raf = requestAnimationFrame(frame);
    }, Math.max(0, FRAME_MS + last - now, SCROLL_QUIET_MS + lastScroll - now));
  };
  const resize = () => {
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const ratio = Math.min(1, window.devicePixelRatio || 1, Math.sqrt(pixelBudget / (width * height)));
    const nextWidth = Math.max(1, Math.floor(width * ratio));
    const nextHeight = Math.max(1, Math.floor(height * ratio));
    if (canvas.width !== nextWidth || canvas.height !== nextHeight) {
      canvas.width = nextWidth;
      canvas.height = nextHeight;
    }
    wake();
  };
  const visibility = () => { stop(); wake(); };
  const contextLost = (event: Event) => {
    event.preventDefault();
    lost = true;
    stop();
    release();
  };
  const contextRestored = () => {
    lost = false;
    if (initialize()) resize();
  };
  if (!initialize()) {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return;
  }
  const intersection = new IntersectionObserver(([entry]) => {
    visible = Boolean(entry?.isIntersecting);
    stop();
    wake();
  });
  const resizeObserver = new ResizeObserver(resize);
  intersection.observe(container);
  resizeObserver.observe(container);
  window.addEventListener("scroll", scroll, { passive: true });
  document.addEventListener("visibilitychange", visibility);
  canvas.addEventListener("webglcontextlost", contextLost);
  canvas.addEventListener("webglcontextrestored", contextRestored);
  refresh = wake;
  resize();
  teardown = () => {
    stop();
    refresh = undefined;
    intersection.disconnect();
    resizeObserver.disconnect();
    window.removeEventListener("scroll", scroll);
    document.removeEventListener("visibilitychange", visibility);
    canvas.removeEventListener("webglcontextlost", contextLost);
    canvas.removeEventListener("webglcontextrestored", contextRestored);
    release();
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
});

onBeforeUnmount(() => teardown?.());
</script>

<template>
  <div ref="containerRef" class="page-galaxy" aria-hidden="true">
    <canvas ref="canvasRef" class="page-galaxy__canvas" :class="{ 'page-galaxy__canvas--ready': ready }" />
  </div>
</template>

<style scoped>
.page-galaxy,
.page-galaxy__canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.page-galaxy__canvas { opacity: 0; }
.page-galaxy__canvas--ready { opacity: 1; }
</style>
