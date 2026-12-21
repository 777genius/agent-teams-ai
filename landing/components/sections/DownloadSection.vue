<script setup lang="ts">
import { mdiApple, mdiMicrosoftWindows, mdiPenguin, mdiDownload, mdiCheckCircle } from '@mdi/js';
import robotAvatarSeatedMagenta from '~/assets/images/hero/robots/robot-avatar-seated-magenta-v1.webp';
import type { PresentedDownloadAsset } from '~/composables/useDownloadAssetPresentation';

type DownloadAsset = Pick<PresentedDownloadAsset, 'id' | 'os' | 'arch' | 'fileName'>;

const { content } = useLandingContent();
const { t, locale } = useI18n();
const downloadStore = useDownloadStore();
const { data: releaseData, resolve, platformInfo } = useReleaseDownloads();
const { trackDownloadClick } = useAnalytics();
const { releaseDownloadUrl } = useGithubRepo();
const { getDownloadArch, requiresArchitectureSelection, selectedDownloadAsset, visibleDownloadAssets: visibleAssets } = useDownloadAssetPresentation(platformInfo);
const isMounted = ref(false);
const showLinuxRobotMessage = ref(false);
const showFallingLinuxRobot = ref(false);
const isLinuxRobotDetached = ref(false);
const hasLinuxRobotDeparted = ref(false);
const linuxRobotFlightState = ref<'idle' | 'falling' | 'landed'>('idle');
const fallingLinuxRobotStyle = ref<Record<string, string>>({});
let linuxRobotObserver: IntersectionObserver | null = null;
let linuxRobotFallRaf = 0;
let linuxRobotFallTimer: number | null = null;
let lastLinuxRobotScrollY = 0;
let faqLandingResizeObserver: ResizeObserver | null = null;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function getPageRect(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  return {
    left: rect.left + window.scrollX,
    top: rect.top + window.scrollY,
    right: rect.right + window.scrollX,
    bottom: rect.bottom + window.scrollY,
    width: rect.width,
    height: rect.height,
  };
}

function clearLinuxRobotFallTimer() {
  if (linuxRobotFallTimer === null) return;
  window.clearTimeout(linuxRobotFallTimer);
  linuxRobotFallTimer = null;
}

function resetLinuxRobotFall(options: { keepSourceHidden?: boolean } = {}) {
  clearLinuxRobotFallTimer();
  showFallingLinuxRobot.value = false;
  isLinuxRobotDetached.value = options.keepSourceHidden || hasLinuxRobotDeparted.value;
  linuxRobotFlightState.value = 'idle';
  fallingLinuxRobotStyle.value = {};
}

function getLinuxRobotFallMetrics() {
  const sourceRobot = document.querySelector<HTMLElement>('.download-section__card-robot');
  const downloadSection = document.querySelector<HTMLElement>('#download');
  const faqTarget = document.querySelector<HTMLElement>('[data-faq-landing-target]');

  if (!sourceRobot || !downloadSection || !faqTarget) return null;

  const sourceViewport = sourceRobot.getBoundingClientRect();
  const download = getPageRect(downloadSection);
  const target = getPageRect(faqTarget);
  const robotWidth = clamp(sourceViewport.width, 92, 112);
  const robotHeight = sourceViewport.height * (robotWidth / sourceViewport.width);
  const landedPageX = target.left + target.width * 0.5 - robotWidth * 0.5;
  const landedPageY = target.top - robotHeight * 0.58;

  return {
    sourceViewport,
    download,
    landedPageX,
    landedPageY,
    robotWidth,
  };
}

function getLinuxRobotLandedStyle(metrics: NonNullable<ReturnType<typeof getLinuxRobotFallMetrics>>) {
  return {
    left: `${metrics.landedPageX}px`,
    top: `${metrics.landedPageY}px`,
    width: `${metrics.robotWidth}px`,
    opacity: '1',
    transform: 'translate3d(0, 0, 0) rotate(-5deg) scale(0.95)',
  };
}

function finishLinuxRobotFall() {
  clearLinuxRobotFallTimer();
  if (linuxRobotFlightState.value !== 'falling') return;

  const metrics = getLinuxRobotFallMetrics();
  if (!metrics) {
    resetLinuxRobotFall();
    return;
  }

  linuxRobotFlightState.value = 'landed';
  showFallingLinuxRobot.value = true;
  isLinuxRobotDetached.value = true;
  fallingLinuxRobotStyle.value = getLinuxRobotLandedStyle(metrics);
}

function launchLinuxRobotFall(metrics: NonNullable<ReturnType<typeof getLinuxRobotFallMetrics>>) {
  clearLinuxRobotFallTimer();

  const endX = metrics.landedPageX - window.scrollX;
  const endY = metrics.landedPageY - window.scrollY;
  const startX = metrics.sourceViewport.left;
  const startY = metrics.sourceViewport.top;

  linuxRobotFlightState.value = 'falling';
  showFallingLinuxRobot.value = true;
  isLinuxRobotDetached.value = true;
  hasLinuxRobotDeparted.value = true;
  fallingLinuxRobotStyle.value = {
    left: `${startX}px`,
    top: `${startY}px`,
    width: `${metrics.robotWidth}px`,
    opacity: '1',
    '--fall-x': `${endX - startX}px`,
    '--fall-y': `${endY - startY}px`,
  };

  linuxRobotFallTimer = window.setTimeout(finishLinuxRobotFall, 3000);
}

function scheduleLinuxRobotFallUpdate() {
  if (linuxRobotFallRaf) return;
  linuxRobotFallRaf = window.requestAnimationFrame(updateLinuxRobotFall);
}

function updateLinuxRobotFall() {
  linuxRobotFallRaf = 0;
  const currentScrollY = window.scrollY;
  const scrollingUp = currentScrollY < lastLinuxRobotScrollY - 4;
  lastLinuxRobotScrollY = currentScrollY;

  if (window.innerWidth <= 960 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    resetLinuxRobotFall();
    return;
  }

  const metrics = getLinuxRobotFallMetrics();
  if (!metrics) {
    resetLinuxRobotFall();
    return;
  }

  const viewportHeight = window.innerHeight;
  const startScroll = metrics.download.bottom - viewportHeight * 0.72;

  if (linuxRobotFlightState.value === 'landed') {
    fallingLinuxRobotStyle.value = getLinuxRobotLandedStyle(metrics);
    return;
  }

  if (currentScrollY < startScroll || scrollingUp) {
    resetLinuxRobotFall({ keepSourceHidden: hasLinuxRobotDeparted.value });
    return;
  }

  if (hasLinuxRobotDeparted.value && linuxRobotFlightState.value === 'idle') return;

  if (linuxRobotFlightState.value === 'idle') {
    launchLinuxRobotFall(metrics);
  }
}

onMounted(() => {
  isMounted.value = true;
  void downloadStore.init();

  nextTick(() => {
    const linuxCard = document.querySelector<HTMLElement>('[data-download-os="linux"]');
    const faqTarget = document.querySelector<HTMLElement>('[data-faq-landing-target]');
    if (!linuxCard) return;

    linuxRobotObserver = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        showLinuxRobotMessage.value = true;
        linuxRobotObserver?.disconnect();
        linuxRobotObserver = null;
      },
      {
        rootMargin: '0px 0px -18% 0px',
        threshold: 0.45,
      },
    );

    linuxRobotObserver.observe(linuxCard);

    if (faqTarget) {
      faqLandingResizeObserver = new ResizeObserver(scheduleLinuxRobotFallUpdate);
      faqLandingResizeObserver.observe(faqTarget);
    }

    scheduleLinuxRobotFallUpdate();
  });

  window.addEventListener('scroll', scheduleLinuxRobotFallUpdate, { passive: true });
  window.addEventListener('resize', scheduleLinuxRobotFallUpdate);
  window.visualViewport?.addEventListener('resize', scheduleLinuxRobotFallUpdate);
});

onUnmounted(() => {
  linuxRobotObserver?.disconnect();
  linuxRobotObserver = null;
  faqLandingResizeObserver?.disconnect();
  faqLandingResizeObserver = null;
  if (linuxRobotFallRaf) window.cancelAnimationFrame(linuxRobotFallRaf);
  linuxRobotFallRaf = 0;
  clearLinuxRobotFallTimer();
  window.removeEventListener('scroll', scheduleLinuxRobotFallUpdate);
  window.removeEventListener('resize', scheduleLinuxRobotFallUpdate);
  window.visualViewport?.removeEventListener('resize', scheduleLinuxRobotFallUpdate);
});

const platformPresentation: Record<string, { icon: string; color: string }> = {
  macos: { icon: mdiApple, color: '#00f0ff' },
  windows: { icon: mdiMicrosoftWindows, color: '#39ff14' },
  linux: { icon: mdiPenguin, color: '#ffd700' },
};

const getDownloadUrl = (asset: DownloadAsset) => {
  if (!isMounted.value) return releaseDownloadUrl(asset.fileName);
  const arch = getDownloadArch(asset);
  return resolve(asset.os, arch)?.url || releaseDownloadUrl(asset.fileName);
};

const handleDownloadClick = (asset: DownloadAsset) => {
  if (requiresArchitectureSelection(asset)) return;
  trackDownloadClick({ os: asset.os, arch: getDownloadArch(asset),
    version: resolve(asset.os, getDownloadArch(asset))?.version ?? null, source: 'download_section' });
  downloadStore.setSelected(asset.id);
};

const getDownloadVersion = (asset: Pick<DownloadAsset, 'os' | 'arch'>) =>
  platformInfo(asset.os, getDownloadArch(asset)).version;
const selectedRelease = computed(() => {
  const asset = selectedDownloadAsset.value;
  return asset ? platformInfo(asset.os, asset.resolvedArch) : releaseData.value;
});
const releaseLabel = computed(() => selectedDownloadAsset.value?.label || 'GitHub Release');
const releaseVersion = computed(() => selectedRelease.value?.version || null);
const releaseDate = computed(() => {
  if (!selectedRelease.value?.pubDate) return '';
  return new Date(selectedRelease.value.pubDate).toLocaleDateString(locale.value, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
});
const linuxRobotBubble = computed(() => t('download.readyToStart'));

</script>

<template>
  <section id="download" class="download-section section anchor-offset">
    <svg class="download-section__mask" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="download-ascii-fade" x1="0" y1="0" x2="0" y2="1" gradientUnits="objectBoundingBox">
          <stop offset="0" stop-color="white" /><stop offset="0.55" stop-color="white" /><stop offset="1" stop-color="black" />
        </linearGradient>
        <mask id="download-ascii-wave" maskContentUnits="objectBoundingBox">
          <path d="M0 .08 C.125 .015 .375 .145 .5 .08 C.625 .015 .875 .145 1 .08 L1 1 L0 1 Z" fill="url(#download-ascii-fade)" />
        </mask>
      </defs>
    </svg>
    <div class="download-section__ascii" aria-hidden="true">
      <GradientASCII :colors="['#042849', '#075478', '#623586', '#00b8ce']" :speed="0.5" :density="0.65" :dpr="1" :mouse-interaction="false" :intro="false" />
    </div>
    <v-container>
      <!-- Header -->
      <AnimatedContent class="download-section__header" :animate-opacity="false">
        <h2 class="download-section__title">{{ content.download.title }}</h2>
        <p class="download-section__subtitle">{{ content.download.note }}</p>
      </AnimatedContent>

      <!-- Platform cards -->
      <div class="download-section__cards">
        <AnimatedContent
          v-for="(asset, index) in visibleAssets"
          :key="asset.id"
          class="download-section__card"
          :animate-opacity="false"
          :class="{
            'download-section__card--active': downloadStore.selectedId === asset.id,
            'download-section__card--with-robot': asset.os === 'linux',
            'download-section__card--robot-flying': asset.os === 'linux' && isLinuxRobotDetached,
          }"
          :style="{
            '--accent': platformPresentation[asset.os]?.color || '#00f0ff',
          }"
          :delay="index * 0.1"
          :data-download-os="asset.os"
          @click="downloadStore.setSelected(asset.id)"
        >
          <BorderGlow overlay aria-hidden="true" background-color="transparent" :fill-opacity="0" glow-color="185 100 70" :border-radius="16" :colors="['#00eaff', '#785cff', '#ff2bff']" />
          <!-- Card glow effect -->
          <div class="download-section__card-glow" />

          <span
            v-if="asset.os === 'linux'"
            class="download-section__card-robot-seat"
            aria-hidden="true"
          >
            <Transition name="download-robot-bubble">
              <RobotSpeechBubble
                v-if="showLinuxRobotMessage"
                class="download-section__card-robot-bubble"
                tail="right"
              >
                {{ linuxRobotBubble }}
              </RobotSpeechBubble>
            </Transition>
            <img
              class="download-section__card-robot"
              :src="robotAvatarSeatedMagenta"
              alt=""
              loading="lazy"
              decoding="async"
              draggable="false"
            >
          </span>

          <!-- Platform icon -->
          <div class="download-section__card-icon-wrap">
            <v-icon
              size="28"
              class="download-section__card-icon"
              :icon="platformPresentation[asset.os]?.icon || mdiDownload"
            />
          </div>

          <!-- Platform info -->
          <div class="download-section__card-info">
            <h3 class="download-section__card-label">{{ asset.label }}</h3>
            <span class="download-section__card-arch">
              {{ asset.os === 'macos' ? asset.actionSubtitle : asset.archLabel }}<template v-if="isMounted && getDownloadVersion(asset)"> · v{{ getDownloadVersion(asset) }}</template>
            </span>
            <DownloadArchitectureToggle
              v-if="(asset.os === 'macos' || asset.os === 'windows') && downloadStore.selectedId === asset.id"
              :os="asset.os"
            />
          </div>

          <!-- Download button -->
          <a
            class="download-section__btn"
            :class="{ 'opacity-50': requiresArchitectureSelection(asset) }"
            :href="requiresArchitectureSelection(asset) ? undefined : getDownloadUrl(asset)"
            :aria-disabled="requiresArchitectureSelection(asset)"
            @click.stop="handleDownloadClick(asset)"
          >
            <v-icon size="18" class="download-section__btn-icon" :icon="mdiDownload" />
            <span>{{ requiresArchitectureSelection(asset) ? asset.archLabel : t('download.title') }}</span>
          </a>

          <div
            v-if="downloadStore.selectedId === asset.id && downloadStore.selectionSource === 'auto' && downloadStore.os === asset.os && downloadStore.arch !== 'unknown'"
            class="download-section__card-indicator"
          >
            <v-icon size="16" :icon="mdiCheckCircle" />
            <span>{{ t('download.detected') }}</span>
          </div>
        </AnimatedContent>
      </div>

      <p v-if="isMounted && releaseVersion" class="download-section__release-info">
        {{ releaseLabel }} · v{{ releaseVersion }}<template v-if="releaseDate"> · {{ releaseDate }}</template>
      </p>
    </v-container>

    <Teleport to="body">
      <div
        v-if="showFallingLinuxRobot"
        class="download-section__falling-robot"
        :class="`download-section__falling-robot--${linuxRobotFlightState}`"
        :style="fallingLinuxRobotStyle"
        aria-hidden="true"
        @animationend.self="finishLinuxRobotFall"
      >
        <img
          class="download-section__falling-robot-image"
          :src="robotAvatarSeatedMagenta"
          alt=""
          decoding="async"
          draggable="false"
        >
      </div>
    </Teleport>
  </section>
</template>

<style scoped src="./DownloadSection.css"></style>
