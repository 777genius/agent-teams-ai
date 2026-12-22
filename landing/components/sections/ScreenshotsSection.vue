<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue';
import { register } from 'swiper/element/bundle';
import { mdiChevronLeft, mdiChevronRight, mdiClose, mdiArrowExpand } from '@mdi/js';
import { screenshots as screenshotData } from '~/data/screenshots';

const { t, locale } = useI18n();
const { baseURL } = useRuntimeConfig().app;

register();

const publicPath = (path: string, version?: string) =>
  `${baseURL}${path.replace(/^\//, '')}${version ? `?v=${encodeURIComponent(version)}` : ''}`;

type SwiperApi = {
  slidePrev: () => void;
  slideNext: () => void;
  autoplay?: { start: () => void; stop: () => void };
};

type SwiperContainerElement = HTMLElement & {
  initialize: () => void;
  swiper?: SwiperApi;
};

const screenshots = computed(() =>
  screenshotData.map((s) => ({
    src: publicPath(s.path, s.version),
    previewSrc: publicPath(s.previewPath, s.version),
    alt: locale.value === 'ru' ? (s.ruAlt ?? s.alt) : s.alt,
    width: s.width,
    height: s.height,
  })),
);
const prevLabel = computed(() => t('common.previous'));
const nextLabel = computed(() => t('common.next'));
const closeLabel = computed(() => locale.value === 'ru' ? 'Закрыть' : 'Close');

const swiperRef = ref<SwiperContainerElement | null>(null);
const sectionRef = ref<HTMLElement | null>(null);
const swiperReady = ref(false);
const lightboxOpen = ref(false);
const lightboxIndex = ref(0);
const lightboxDisplaySrc = ref('');
const lightboxImageLoading = ref(false);
const lightboxLoadingLabel = computed(() =>
  locale.value === 'ru' ? 'Загрузка скриншота' : 'Loading screenshot',
);

const fullImageLoads = new Map<string, Promise<void>>();
let lightboxLoadToken = 0;
let carouselVisibilityObserver: IntersectionObserver | null = null;
let carouselPhoneQuery: MediaQueryList | null = null;
let carouselMotionQuery: MediaQueryList | null = null;
let carouselVisible = false;

function syncCarouselAutoplay() {
  const autoplay = swiperRef.value?.swiper?.autoplay;
  if (carouselVisible && !document.hidden && !carouselPhoneQuery?.matches && !carouselMotionQuery?.matches && !lightboxOpen.value) autoplay?.start();
  else autoplay?.stop();
}

watch(lightboxOpen, syncCarouselAutoplay);

function preloadPreview(src: string) {
  const image = new Image();
  image.decoding = 'async';
  image.src = src;
}

function preloadFullImage(src: string): Promise<void> {
  const existing = fullImageLoads.get(src);
  if (existing) return existing;

  const image = new Image();
  image.decoding = 'async';

  const load = new Promise<void>((resolve, reject) => {
    image.onload = async () => {
      try {
        await image.decode();
      } catch {
        // The image is still usable when decode() is unsupported or already completed.
      }
      resolve();
    };
    image.onerror = () => {
      fullImageLoads.delete(src);
      reject(new Error(`Failed to preload screenshot: ${src}`));
    };
  });

  fullImageLoads.set(src, load);
  image.src = src;
  return load;
}

function preloadNeighborPreviews(index: number) {
  const count = screenshots.value.length;
  if (count < 2) return;

  for (const offset of [-1, 1]) {
    const neighbor = screenshots.value[(index + offset + count) % count];
    if (neighbor) preloadPreview(neighbor.previewSrc);
  }
}

function preloadNeighborFullImages(index: number) {
  const count = screenshots.value.length;
  if (count < 2) return;

  for (const offset of [-1, 1]) {
    const neighbor = screenshots.value[(index + offset + count) % count];
    if (neighbor) void preloadFullImage(neighbor.src).catch(() => undefined);
  }
}

function preloadScreenshot(index: number) {
  const shot = screenshots.value[index];
  if (shot) void preloadFullImage(shot.src).catch(() => undefined);
}

async function showLightboxImage(index: number) {
  const count = screenshots.value.length;
  if (count === 0) return;

  const normalizedIndex = (index + count) % count;
  const shot = screenshots.value[normalizedIndex];
  if (!shot) return;

  const loadToken = ++lightboxLoadToken;
  lightboxIndex.value = normalizedIndex;
  lightboxDisplaySrc.value = shot.previewSrc;
  lightboxImageLoading.value = true;
  preloadNeighborPreviews(normalizedIndex);

  try {
    await preloadFullImage(shot.src);
    if (loadToken !== lightboxLoadToken || !lightboxOpen.value) return;

    lightboxDisplaySrc.value = shot.src;
    lightboxImageLoading.value = false;
    preloadNeighborFullImages(normalizedIndex);
  } catch {
    if (loadToken === lightboxLoadToken) {
      // Keep the preview visible instead of leaving an empty lightbox.
      lightboxImageLoading.value = false;
    }
  }
}

function openLightbox(index: number) {
  lightboxOpen.value = true;
  document.body.style.overflow = 'hidden';
  void showLightboxImage(index);
}

function closeLightbox() {
  lightboxLoadToken += 1;
  lightboxOpen.value = false;
  lightboxImageLoading.value = false;
  document.body.style.overflow = '';
}

function lightboxPrev() {
  void showLightboxImage(lightboxIndex.value - 1);
}

function lightboxNext() {
  void showLightboxImage(lightboxIndex.value + 1);
}

function onKeydown(e: KeyboardEvent) {
  if (!lightboxOpen.value) return;
  if (e.key === 'Escape') closeLightbox();
  if (e.key === 'ArrowLeft') lightboxPrev();
  if (e.key === 'ArrowRight') lightboxNext();
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
  carouselPhoneQuery = window.matchMedia('(max-width: 767px)');
  carouselMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  carouselPhoneQuery.addEventListener('change', syncCarouselAutoplay);
  carouselMotionQuery.addEventListener('change', syncCarouselAutoplay);
  document.addEventListener('visibilitychange', syncCarouselAutoplay);

  if (swiperRef.value) {
    Object.assign(swiperRef.value, {
      slidesPerView: 1.2,
      spaceBetween: 16,
      centeredSlides: true,
      loop: true,
      grabCursor: true,
      autoplay: {
        delay: 4000,
        disableOnInteraction: true,
        pauseOnMouseEnter: true,
      },
      pagination: {
        clickable: true,
      },
      injectStyles: [
        `
        .swiper-pagination {
          position: relative !important;
          bottom: auto !important;
          margin-top: 28px;
        }
        .swiper-pagination-bullet {
          width: 10px;
          height: 10px;
          background: rgba(0, 240, 255, 0.4);
          opacity: 1;
          transition: all 0.2s ease;
        }
        .swiper-pagination-bullet-active {
          background: #00f0ff;
          width: 28px;
          border-radius: 5px;
        }
        @media (max-width: 767px) {
          .swiper-pagination { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px; }
          .swiper-pagination-bullet {
            box-sizing: border-box; width: 24px; height: 24px; margin: 0 !important;
            border: 7px solid transparent; background-clip: content-box;
          }
          .swiper-pagination-bullet-active { width: 36px; }
        }
        :host-context(.v-theme--light) .swiper-pagination-bullet {
          background: rgba(0, 139, 178, 0.35);
        }
        :host-context(.v-theme--light) .swiper-pagination-bullet-active {
          background: #0891b2;
        }
      `,
      ],
      breakpoints: {
        600: {
          slidesPerView: 1.5,
          spaceBetween: 20,
        },
        960: {
          slidesPerView: 2.2,
          spaceBetween: 24,
        },
        1264: {
          slidesPerView: 2.5,
          spaceBetween: 28,
        },
      },
    });
    swiperRef.value.initialize();
    swiperRef.value.swiper?.autoplay?.stop();
    swiperReady.value = true;

    if (sectionRef.value) {
      carouselVisibilityObserver = new IntersectionObserver(([entry]) => {
        carouselVisible = Boolean(entry?.isIntersecting);
        syncCarouselAutoplay();
      }, { threshold: 0.15 });
      carouselVisibilityObserver.observe(sectionRef.value);
    }
  }
});

onUnmounted(() => {
  carouselVisibilityObserver?.disconnect();
  carouselPhoneQuery?.removeEventListener('change', syncCarouselAutoplay);
  carouselMotionQuery?.removeEventListener('change', syncCarouselAutoplay);
  document.removeEventListener('visibilitychange', syncCarouselAutoplay);
  lightboxLoadToken += 1;
  window.removeEventListener('keydown', onKeydown);
  if (lightboxOpen.value) {
    document.body.style.overflow = '';
  }
});

function slidePrev() {
  swiperRef.value?.swiper?.slidePrev();
}

function slideNext() {
  swiperRef.value?.swiper?.slideNext();
}
</script>

<template>
  <section id="screenshots" ref="sectionRef" class="screenshots-section section anchor-offset">
    <v-container>
      <AnimatedContent class="screenshots-section__header">
        <h2 class="screenshots-section__title">
          {{ t('screenshots.sectionTitle') }}
        </h2>
        <p class="screenshots-section__subtitle">
          {{ t('screenshots.sectionSubtitle') }}
        </p>
      </AnimatedContent>
    </v-container>

    <div class="screenshots-section__carousel-wrap" :class="{ 'is-ready': swiperReady }">
      <swiper-container ref="swiperRef" init="false" class="screenshots-section__swiper">
        <swiper-slide
          v-for="(shot, idx) in screenshots"
          :key="idx"
          class="screenshots-section__slide"
          :data-swiper-autoplay="idx === 0 ? 7000 : 4000"
        >
          <AnimatedContent
            class="screenshots-section__card"
            @mouseenter="preloadScreenshot(idx)"
            @focusin="preloadScreenshot(idx)"
            @pointerdown="preloadScreenshot(idx)"
            @click="openLightbox(idx)"
          >
            <img
              :src="shot.previewSrc"
              :alt="shot.alt"
              :width="shot.width"
              :height="shot.height"
              class="screenshots-section__img"
              loading="lazy"
              decoding="async"
            >
            <div class="screenshots-section__card-overlay">
              <v-icon :icon="mdiArrowExpand" size="24" />
            </div>
          </AnimatedContent>
        </swiper-slide>
      </swiper-container>

      <!-- Nav buttons -->
      <button
        class="screenshots-section__nav screenshots-section__nav--prev"
        :aria-label="prevLabel"
        @click="slidePrev"
      >
        <v-icon :icon="mdiChevronLeft" size="28" />
      </button>
      <button
        class="screenshots-section__nav screenshots-section__nav--next"
        :aria-label="nextLabel"
        @click="slideNext"
      >
        <v-icon :icon="mdiChevronRight" size="28" />
      </button>
    </div>

    <!-- Lightbox -->
    <Teleport to="body">
      <Transition name="lightbox-fade">
        <div v-if="lightboxOpen" class="screenshots-lightbox" @click.self="closeLightbox">
          <button class="screenshots-lightbox__close" :aria-label="closeLabel" @click="closeLightbox">
            <v-icon :icon="mdiClose" size="28" />
          </button>

          <button
            class="screenshots-lightbox__nav screenshots-lightbox__nav--prev"
            :aria-label="prevLabel"
            @click="lightboxPrev"
          >
            <v-icon :icon="mdiChevronLeft" size="36" />
          </button>

          <div class="screenshots-lightbox__content">
            <img
              :src="lightboxDisplaySrc"
              :alt="screenshots[lightboxIndex].alt"
              class="screenshots-lightbox__img"
              :class="{ 'is-loading': lightboxImageLoading }"
              :width="screenshots[lightboxIndex].width"
              :height="screenshots[lightboxIndex].height"
              decoding="async"
            >
            <div
              v-if="lightboxImageLoading"
              class="screenshots-lightbox__loading"
              role="status"
              :aria-label="lightboxLoadingLabel"
            >
              <span class="screenshots-lightbox__spinner" aria-hidden="true" />
            </div>
            <div class="screenshots-lightbox__counter">
              {{ lightboxIndex + 1 }} / {{ screenshots.length }}
            </div>
          </div>

          <button
            class="screenshots-lightbox__nav screenshots-lightbox__nav--next"
            :aria-label="nextLabel"
            @click="lightboxNext"
          >
            <v-icon :icon="mdiChevronRight" size="36" />
          </button>
        </div>
      </Transition>
    </Teleport>
  </section>
</template>

<style scoped>
.screenshots-section {
  position: relative;
}

.screenshots-section__header {
  text-align: center;
  max-width: 640px;
  margin: 0 auto 48px;
  position: relative;
  z-index: 1;
}

.screenshots-section__title {
  font-size: 2.4rem;
  font-weight: 800;
  letter-spacing: -0.03em;
  line-height: 1.15;
  margin-bottom: 16px;
  background: linear-gradient(135deg, #e0e6ff 0%, #00f0ff 100%);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
}

.screenshots-section__subtitle {
  font-size: 1.1rem;
  color: #8892b0;
  line-height: 1.6;
  margin: 0;
}

/* ─── Carousel ─── */
.screenshots-section__carousel-wrap {
  position: relative;
  width: 100vw;
  margin-left: calc(-50vw + 50%);
  padding: 0 0 40px;
  overflow: hidden;
  opacity: 0;
  transition: opacity 0.4s ease;
}

.screenshots-section__carousel-wrap.is-ready {
  opacity: 1;
}

.screenshots-section__swiper {
  overflow: hidden;
}

.screenshots-section__slide {
  height: auto;
}

.screenshots-section__card {
  position: relative;
  border-radius: 12px;
  overflow: hidden;
  border: 1px solid rgba(0, 240, 255, 0.1);
  background: rgba(10, 10, 15, 0.6);
  cursor: pointer;
  transition:
    transform 0.3s ease,
    border-color 0.3s ease,
    box-shadow 0.3s ease;
}

.screenshots-section__card:hover {
  transform: translateY(-4px);
  border-color: rgba(0, 240, 255, 0.3);
  box-shadow:
    0 12px 40px rgba(0, 0, 0, 0.4),
    0 0 20px rgba(0, 240, 255, 0.08);
}

.screenshots-section__card-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
  opacity: 0;
  transition: opacity 0.3s ease;
  color: #fff;
}

.screenshots-section__card:hover .screenshots-section__card-overlay {
  opacity: 1;
}

.screenshots-section__img {
  width: 100%;
  height: auto;
  display: block;
}

/* ─── Nav buttons ─── */
.screenshots-section__nav {
  position: absolute;
  top: 50%;
  transform: translateY(calc(-50% - 24px));
  z-index: 10;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  border: 1px solid rgba(0, 240, 255, 0.2);
  background: rgba(10, 10, 15, 0.85);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  color: #00f0ff;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.2s ease;
}

.screenshots-section__nav:hover {
  background: rgba(0, 240, 255, 0.12);
  border-color: rgba(0, 240, 255, 0.4);
  box-shadow: 0 0 16px rgba(0, 240, 255, 0.15);
}

.screenshots-section__nav--prev {
  left: 16px;
}

.screenshots-section__nav--next {
  right: 16px;
}

/* ─── Lightbox ─── */
.screenshots-lightbox {
  position: fixed;
  inset: 0;
  z-index: 10000;
  background: rgba(0, 0, 0, 0.92);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 16px;
  padding: 40px 16px;
}

.screenshots-lightbox__close {
  position: absolute;
  top: 16px;
  right: 16px;
  z-index: 2;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.15);
  background: rgba(255, 255, 255, 0.08);
  color: #fff;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.2s ease;
}

.screenshots-lightbox__close:hover {
  background: rgba(255, 255, 255, 0.18);
}

.screenshots-lightbox__nav {
  position: absolute;
  top: 50%;
  z-index: 2;
  transform: translateY(-50%);
  width: 48px;
  height: 48px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.15);
  background: rgba(255, 255, 255, 0.06);
  color: #fff;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.2s ease;
}

.screenshots-lightbox__nav:hover {
  background: rgba(255, 255, 255, 0.15);
}

.screenshots-lightbox__nav--prev {
  left: clamp(16px, 4vw, 48px);
}

.screenshots-lightbox__nav--next {
  right: clamp(16px, 4vw, 48px);
}

.screenshots-lightbox__content {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  max-width: min(90vw, calc(100vw - 160px));
  max-height: 85vh;
}

.screenshots-lightbox__img {
  max-width: 100%;
  max-height: calc(85vh - 40px);
  object-fit: contain;
  border-radius: 8px;
  box-shadow: 0 8px 40px rgba(0, 0, 0, 0.6);
  transition:
    opacity 0.2s ease,
    filter 0.2s ease,
    transform 0.2s ease;
}

.screenshots-lightbox__img.is-loading {
  opacity: 0.68;
  filter: blur(1.5px);
  transform: scale(0.995);
}

.screenshots-lightbox__loading {
  position: absolute;
  inset: 0 0 26px;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.screenshots-lightbox__spinner {
  width: 42px;
  height: 42px;
  border-radius: 50%;
  border: 3px solid rgba(255, 255, 255, 0.18);
  border-top-color: #00f0ff;
  background: rgba(10, 10, 15, 0.3);
  box-shadow:
    0 0 0 8px rgba(10, 10, 15, 0.3),
    0 0 24px rgba(0, 240, 255, 0.24);
  animation: screenshots-lightbox-spin 0.75s linear infinite;
}

.screenshots-lightbox__counter {
  font-size: 14px;
  color: rgba(255, 255, 255, 0.6);
  font-family: 'JetBrains Mono', monospace;
  letter-spacing: 0.05em;
}

@keyframes screenshots-lightbox-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .screenshots-lightbox__img {
    transition: none;
  }

  .screenshots-lightbox__spinner {
    animation-duration: 1.5s;
  }
}

/* ─── Lightbox transition ─── */
.lightbox-fade-enter-active,
.lightbox-fade-leave-active {
  transition: opacity 0.25s ease;
}

.lightbox-fade-enter-from,
.lightbox-fade-leave-to {
  opacity: 0;
}

/* ─── Light theme ─── */
.v-theme--light .screenshots-section__title {
  background: linear-gradient(135deg, #1e293b 0%, #0891b2 100%);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
}

.v-theme--light .screenshots-section__subtitle {
  color: #475569;
}

.v-theme--light .screenshots-section__card {
  background: rgba(255, 255, 255, 0.8);
  border-color: rgba(0, 0, 0, 0.08);
}

.v-theme--light .screenshots-section__card:hover {
  border-color: rgba(0, 139, 178, 0.3);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.12);
}

.v-theme--light .screenshots-section__nav {
  background: rgba(255, 255, 255, 0.9);
  border-color: rgba(0, 0, 0, 0.1);
  color: #0891b2;
}

.v-theme--light .screenshots-section__nav:hover {
  background: rgba(0, 139, 178, 0.1);
  border-color: rgba(0, 139, 178, 0.3);
}

/* ─── Responsive ─── */
@media (max-width: 960px) {
  .screenshots-section__title {
    font-size: 1.85rem;
  }

  .screenshots-section__header {
    margin-bottom: 40px;
  }

  .screenshots-section__subtitle {
    font-size: 1rem;
  }

  .screenshots-section__nav {
    display: none;
  }
}

@media (max-width: 600px) {
  .screenshots-section__title {
    font-size: 1.6rem;
  }

  .screenshots-section__header {
    margin-bottom: 32px;
  }

  .screenshots-lightbox__nav {
    top: auto;
    bottom: 16px;
    transform: none;
  }

  .screenshots-lightbox__content {
    max-width: 96vw;
  }

  .screenshots-lightbox {
    padding: 60px 8px 84px;
  }
}
</style>
