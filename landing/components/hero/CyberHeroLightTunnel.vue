<script setup lang="ts">
// Native WebGL2 shader adapted from Vue Bits LightTunnel, pinned to
// 2c2abc6e78f3e98df22e62e99e04d1be8cbdcb16, with GetTok's hero palette/settings
// (LightTunnel blob 8c003163e2e720bfcaae3dc9b5028c1d3d8584c5).
// Copyright (c) 2025 David Haz. MIT + Commons Clause License Condition v1.0.
// Full license and provenance: /licenses/LICENSE.vue-bits-light-tunnel.txt
// and /licenses/vue-bits-light-tunnel-attribution.txt.
// Hero retains its dark surface in both site themes; keep the luminous palette.
const containerRef = ref<HTMLDivElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);
const ready = ref(false);
let teardown: (() => void) | undefined;

const FRAME_MS = 1000 / 30;
const MAX_PIXELS = 900_000;
const PHONE_PIXELS = 220_000;

const VERTEX = `#version 300 es
in vec2 aPosition;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform vec2 uCenter;
uniform float uScale;
uniform float uRatio;
uniform float uTime;
uniform float uDrift;
uniform vec2 uSteer;
uniform float uBend;
uniform float uCount;
uniform float uSwing;
uniform float uWave;
uniform float uWidth;
uniform float uPulseWidth;
uniform float uHead;
uniform float uTail;
uniform float uChance;
uniform float uSpacing;
uniform float uPulseSpeed;
uniform float uFlow;
uniform float uHalo;
uniform float uGlow;
uniform float uBrightness;
uniform float uVariance;
uniform float uBody;
uniform float uFadeNear;
uniform float uFadeFar;
uniform vec3 uCable;
uniform vec3 uPulse;
uniform vec3 uTunnel;
uniform vec3 uSurge;
uniform float uReveal;
uniform float uGrain;
uniform float uSeed;
uniform float uLight;
uniform float uOpacity;
out vec4 outColor;

const float TAU = 6.2831853;

vec3 inkOf(vec3 color, float depthOfInk) {
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  float peak = max(color.r, max(color.g, color.b));
  float chroma = (peak - min(color.r, min(color.g, color.b))) / max(peak, 0.001);
  return color * min(1.0, mix(depthOfInk, depthOfInk * 1.7, chroma) / max(luma, 0.001));
}

float hash(float n) {
  return fract(sin(n * 127.1 + uSeed * 311.7) * 43758.5453);
}

vec2 bendAt(float depth) {
  float reach = 1.0 - exp(-max(depth, 0.0) * 0.55);
  vec2 wobble = vec2(sin(uDrift * 0.37 + depth * 0.31), cos(uDrift * 0.29 + depth * 0.23)) * uBend;
  return (wobble + uSteer) * reach;
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution - uCenter) / uScale;
  float depth = -log(max(length(p), 1e-5));
  vec2 q = p;
  for (int i = 0; i < 4; i++) {
    q = p - bendAt(depth);
    depth = -log(max(length(q), 1e-5));
  }
  float r = length(q);
  float px = r * uScale;
  float turn = atan(q.y, q.x) / TAU;
  float s = turn - uSwing - uWave * sin(depth * 1.2 + uDrift * 0.5);
  float cell = floor(s * uCount);
  float spacing = TAU * px / uCount;
  float near = smoothstep(0.55, 1.25, r);
  float width = uWidth * (1.0 + near * 1.2);
  float soft = uRatio * (0.55 + near * 0.9);
  float tight = uRatio * uHalo * (1.0 + near);
  float wide = tight * 4.5;

  float lines = 0.0;
  float body = 0.0;
  vec3 glow = vec3(0.0);
  float strokes = 0.0;
  for (int k = -3; k <= 3; k++) {
    float i = cell + float(k);
    float id = mod(i, uCount);
    float h1 = hash(id);
    float h2 = hash(id + 17.0);
    float h3 = hash(id + 41.0);
    float h4 = hash(id + 73.0);
    float center = (i + 0.5 + (h1 - 0.5) * 0.55) / uCount;
    center += 0.12 * sin(depth * (0.8 + h2 * 0.9) + uDrift * (0.4 + h3 * 0.5) + h4 * TAU) / uCount;
    float d = abs(s - center) * TAU * px;
    float shade = 1.0 + uVariance * (h3 - 0.5) * 0.9;
    float reach = smoothstep(spacing * 2.4, spacing * 1.4, d);

    lines += smoothstep(width + soft, width - soft, d) * shade;
    body += exp(-d / max(spacing * 0.22, 0.001)) * shade * reach;

    float x = depth * uSpacing + uTime * uPulseSpeed * (0.55 + h2 * 0.6) * uFlow + h4 * 7.0;
    float lead = (fract(x) - 0.5) / uSpacing * uFlow;
    float lit = step(hash(id * 3.7 + floor(x) * 13.1), uChance);
    float limit = 0.5 / uSpacing;
    float head = exp(-pow(max(-lead, 0.0) / uHead, 2.0)) * smoothstep(-limit, -limit * 0.8, lead);
    float tail = exp(-max(lead, 0.0) / uTail) * smoothstep(limit, limit * 0.55, lead);
    float pulse = (lead < 0.0 ? head : tail) * lit;
    float ring = uSurge.y * exp(-pow((depth - uSurge.x) / uSurge.z, 2.0));
    pulse = max(pulse, ring);
    float hot = pulse * (lead < 0.0 ? 1.0 : exp(-max(lead, 0.0) / (uTail * 0.35)));

    float core = uPulseWidth * width + 0.35 * uRatio;
    float stroke = smoothstep(core + soft, core - soft, d);
    float bloom = (exp(-d / tight) * 0.7 + exp(-d / wide) * 0.18) * uGlow * reach;
    vec3 tint = mix(uPulse, vec3(1.0), hot * 0.55 * (1.0 - uLight));
    glow += tint * pulse * (stroke * 1.5 + bloom) * shade;
    strokes += pulse * stroke * shade;
  }

  float lod = smoothstep(4.0, 1.2, spacing);
  float average = min(2.0 * uWidth / max(spacing, 0.001), 1.0);
  lines = mix(lines, average, lod);
  glow = mix(glow, uPulse * average * 0.6 * uChance, lod);
  strokes = mix(strokes, average * 0.6 * uChance, lod);
  body = mix(body, 1.0, lod) * uBody;

  float rr = r * 0.25;
  float fade = smoothstep(0.0, uFadeNear, rr) * smoothstep(uFadeFar, uFadeFar * 0.55, rr);
  fade *= smoothstep(uReveal - 0.6, uReveal, depth);

  float grain = 1.0;
  if (uGrain > 0.0) {
    grain += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)) + uTime * 7.0) * 43758.5453) - 0.5) * uGrain * 4.0;
  }

  if (uLight > 0.5) {
    float hairline = clamp(lines * 0.26 + body * 0.2, 0.0, 1.0);
    float stroke = clamp(strokes * 1.6, 0.0, 1.0);
    float haze = clamp(length(glow) * 0.12, 0.0, 0.25);
    float ink = clamp(hairline + stroke + haze, 0.0, 1.0) * fade * uOpacity * grain;
    vec3 tone = mix(inkOf(uCable, 0.3), inkOf(uPulse, 0.16), clamp(stroke + haze * 2.0, 0.0, 1.0));
    tone = mix(tone, inkOf(uTunnel, 0.3), clamp(body * uBody, 0.0, 1.0) * 0.5);
    outColor = vec4(tone * ink, ink);
    return;
  }

  vec3 light = (uCable * lines * 0.12 + uTunnel * body * 0.35 + glow) * uBrightness * fade * grain;
  vec3 mapped = (1.0 - exp(-light * 1.4)) * uOpacity;
  outColor = vec4(mapped, max(mapped.r, max(mapped.g, mapped.b)));
}`;

function compile(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  return null;
}


onMounted(() => {
  const container = containerRef.value;
  const canvas = canvasRef.value;
  if (!container || !canvas) return;
  const gl = canvas.getContext("webgl2", {
    alpha: true, premultipliedAlpha: true, antialias: false,
    depth: false, stencil: false, powerPreference: "low-power",
  });
  if (!gl) return;

  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const phone = window.matchMedia("(max-width: 767px)");
  const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
  let scrolling = false;
  let scrollTimer = 0;
  let reduced = motion.matches;
  let visible = false;
  let lost = false;
  let program: WebGLProgram | null = null;
  let buffer: WebGLBuffer | null = null;
  let vao: WebGLVertexArrayObject | null = null;
  let uniforms: Record<string, WebGLUniformLocation | null> = {};
  let raf = 0;
  let last = 0;
  let time = 0;
  let drift = 0;
  let dirty = true;
  const pointer = { x: 0, y: 0 };
  const steer = { x: 0, y: 0 };

  const stop = () => {
    cancelAnimationFrame(raf);
    raf = 0;
    last = 0;
  };
  const release = () => {
    if (!lost) {
      gl.deleteProgram(program);
      gl.deleteBuffer(buffer);
      gl.deleteVertexArray(vao);
    }
    program = null;
    buffer = null;
    vao = null;
    uniforms = {};
    ready.value = false;
  };
  const initialize = () => {
    const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
    program = gl.createProgram();
    if (vertex && fragment && program) {
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.bindAttribLocation(program, 0, "aPosition");
      gl.linkProgram(program);
    }
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!vertex || !fragment || !program || !gl.getProgramParameter(program, gl.LINK_STATUS)) {
      release();
      return false;
    }
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(program, i);
      if (info) uniforms[info.name] = gl.getUniformLocation(program, info.name);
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
    const width = canvas.width;
    const height = canvas.height;
    const ratio = width / Math.max(1, container.clientWidth);
    const minSide = Math.min(width, height);
    gl.viewport(0, 0, width, height);
    gl.useProgram(program);
    gl.bindVertexArray(vao);
    gl.uniform2f(u.uResolution, width, height);
    gl.uniform2f(u.uCenter, 0, 0);
    gl.uniform1f(u.uScale, minSide * 0.5 * 1.3);
    gl.uniform1f(u.uRatio, ratio);
    gl.uniform1f(u.uTime, time);
    gl.uniform1f(u.uDrift, drift);
    gl.uniform2f(u.uSteer, steer.x, steer.y);
    gl.uniform1f(u.uBend, 0.32 * 0.45);
    gl.uniform1f(u.uCount, 36);
    gl.uniform1f(u.uSwing, (Math.sin(drift * 0.9) * 0.35 * 0.5) / (Math.PI * 2));
    gl.uniform1f(u.uWave, 0.3 * 0.15);
    gl.uniform1f(u.uWidth, (0.25 + 0.35 * 1.5) * ratio);
    gl.uniform1f(u.uPulseWidth, 1.5);
    gl.uniform1f(u.uHead, 0.28 * 1.2 * (0.08 + 0.6 * 0.22));
    gl.uniform1f(u.uTail, 0.28 * 1.2 * (0.5 + 0.6 * 0.7));
    gl.uniform1f(u.uChance, 0.5);
    gl.uniform1f(u.uSpacing, 0.4);
    gl.uniform1f(u.uPulseSpeed, 8);
    gl.uniform1f(u.uFlow, -1);
    gl.uniform1f(u.uHalo, 1.2 + 0.15 * 8);
    gl.uniform1f(u.uGlow, 1);
    gl.uniform1f(u.uBrightness, 1);
    gl.uniform1f(u.uVariance, 1);
    gl.uniform1f(u.uBody, 0);
    gl.uniform1f(u.uFadeNear, 0.35);
    gl.uniform1f(u.uFadeFar, 2);
    gl.uniform3f(u.uCable, 34 / 255, 211 / 255, 238 / 255);
    gl.uniform3f(u.uPulse, 103 / 255, 232 / 255, 249 / 255);
    gl.uniform3f(u.uTunnel, 22 / 255, 78 / 255, 99 / 255);
    gl.uniform3f(u.uSurge, 0, 0, 0.22);
    gl.uniform1f(u.uReveal, -1.9);
    gl.uniform1f(u.uGrain, 0);
    gl.uniform1f(u.uSeed, 0);
    gl.uniform1f(u.uLight, 0);
    gl.uniform1f(u.uOpacity, 0.8);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    ready.value = true;
    dirty = false;
  };

  const frame = (now: number) => {
    raf = 0;
    if (lost || !program || !visible || document.hidden || scrolling) return;
    const elapsed = last ? now - last : FRAME_MS;
    if (dirty || elapsed >= FRAME_MS - 0.5) {
      const dt = Math.min(elapsed / 1000, 0.1);
      if (!reduced) {
        time += dt * 0.15;
        drift += dt * 0.35;
        const follow = 1 - Math.exp(-dt / 0.6);
        steer.x += (pointer.x - steer.x) * follow;
        steer.y += (pointer.y - steer.y) * follow;
      }
      last = now;
      render();
    }
    if (!reduced) raf = requestAnimationFrame(frame);
  };
  const wake = () => {
    if (!raf && program && !lost && visible && !document.hidden && !scrolling) raf = requestAnimationFrame(frame);
  };
  const onScroll = () => {
    if (!phone.matches || !visible) return;
    scrolling = true;
    stop();
    window.clearTimeout(scrollTimer);
    scrollTimer = window.setTimeout(() => { scrolling = false; wake(); }, 180);
  };
  const resize = () => {
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const phone = window.matchMedia("(max-width: 767px)").matches;
    const ratio = Math.min(1, window.devicePixelRatio || 1, phone ? 0.75 : 1,
      Math.sqrt((phone ? PHONE_PIXELS : MAX_PIXELS) / (width * height)));
    canvas.width = Math.max(1, Math.floor(width * ratio));
    canvas.height = Math.max(1, Math.floor(height * ratio));
    dirty = true;
    wake();
  };
  const syncMotion = () => {
    reduced = motion.matches;
    stop();
    dirty = true;
    wake();
  };
  const syncVisibility = () => {
    stop();
    wake();
  };
  const move = (event: PointerEvent) => {
    if (reduced || !visible || document.hidden || !finePointer.matches) return;
    const rect = container.getBoundingClientRect();
    const inside = event.clientX >= rect.left && event.clientX <= rect.right
      && event.clientY >= rect.top && event.clientY <= rect.bottom;
    const scale = Math.max(1, Math.min(rect.width, rect.height) * 0.5);
    pointer.x = inside ? (event.clientX - rect.left - rect.width / 2) / scale * 0.25 : 0;
    pointer.y = inside ? (rect.height / 2 - event.clientY + rect.top) / scale * 0.25 : 0;
  };
  const leave = () => { pointer.x = 0; pointer.y = 0; };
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
  const resizeObserver = new ResizeObserver(resize);
  const intersection = new IntersectionObserver(([entry]) => {
    visible = Boolean(entry?.isIntersecting);
    stop();
    wake();
  });
  resizeObserver.observe(container);
  intersection.observe(container);
  motion.addEventListener("change", syncMotion);
  document.addEventListener("visibilitychange", syncVisibility);
  window.addEventListener("pointermove", move, { passive: true });
  window.addEventListener("scroll", onScroll, { passive: true });
  document.documentElement.addEventListener("pointerleave", leave);
  canvas.addEventListener("webglcontextlost", contextLost);
  canvas.addEventListener("webglcontextrestored", contextRestored);
  resize();
  teardown = () => {
    stop();
    window.clearTimeout(scrollTimer);
    resizeObserver.disconnect();
    intersection.disconnect();
    motion.removeEventListener("change", syncMotion);
    document.removeEventListener("visibilitychange", syncVisibility);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("scroll", onScroll);
    document.documentElement.removeEventListener("pointerleave", leave);
    canvas.removeEventListener("webglcontextlost", contextLost);
    canvas.removeEventListener("webglcontextrestored", contextRestored);
    release();
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
});

onBeforeUnmount(() => {
  teardown?.();
  teardown = undefined;
});
</script>

<template>
  <div
    ref="containerRef"
    class="cyber-hero__light-tunnel"
    data-palette="dark"
    :data-renderer="ready ? 'webgl2' : 'fallback'"
    aria-hidden="true"
  >
    <canvas ref="canvasRef" class="cyber-hero__light-tunnel-canvas" :class="{ 'is-ready': ready }" />
  </div>
</template>

<style scoped>
.cyber-hero__light-tunnel {
  position: absolute;
  inset: 0;
  z-index: -4;
  overflow: hidden;
  pointer-events: none;
}

.cyber-hero__light-tunnel-canvas {
  display: block;
  width: 100%;
  height: 100%;
  opacity: 0;
  mask-image:
    radial-gradient(ellipse at center, transparent 7%, black 40%),
    linear-gradient(to bottom, black 84%, transparent 100%);
  mask-composite: intersect;
}

.cyber-hero__light-tunnel-canvas.is-ready { opacity: 1; }
</style>
