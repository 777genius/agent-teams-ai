<script setup lang="ts">
import {
  mdiBookOpenPageVariantOutline,
  mdiDownload,
} from "@mdi/js";
import { getLocalizedHeroMessages, heroAgents, type HeroMessagePhase } from "~/data/heroScene";
import { buildDocsHref } from "~/utils/docsUrl";

const { content } = useLandingContent();
const { t, locale } = useI18n();
const leadAvatar = heroAgents.find(agent => agent.id === "lead")?.asset;
// Fetch the mobile LCP candidate while parsing the document rather than
// after the larger JS/CSS bundles. The same image is visible on desktop.
if (leadAvatar) {
  useHead({ link: [{ rel: "preload", as: "image", href: leadAvatar, fetchpriority: "high" }] });
}
const runtimeConfig = useRuntimeConfig();
const { baseURL } = runtimeConfig.app;
const heroRef = ref<HTMLElement | null>(null);
const activeHeroMessageIndex = ref(0);
const heroMessagePhase = ref<HeroMessagePhase>("cooldown");
const isHeroVisible = ref(false);
const heroReducedMotion = ref(false);
let heroMessageTimers: number[] = [];
let heroMessageObserver: IntersectionObserver | null = null;
let heroMotionQuery: MediaQueryList | null = null;

const downloadStore = useDownloadStore();
const { resolve, platformInfo, data: releaseData } = useReleaseDownloads();
const { trackDownloadClick } = useAnalytics();
const { latestReleaseUrl, releaseDownloadUrl } = useGithubRepo();
const { selectedDownloadAsset } = useDownloadAssetPresentation(platformInfo);

useCyberHeroParallax(heroRef);

const selectedRelease = computed(() => {
  const asset = selectedDownloadAsset.value;
  return asset ? platformInfo(asset.os, asset.resolvedArch) : releaseData.value;
});
const releaseLabel = computed(() => selectedDownloadAsset.value?.label || 'GitHub Release');
const releaseVersion = computed(() => selectedRelease.value?.version || null);
const releaseDate = computed(() => {
  if (!selectedRelease.value?.pubDate) return "";
  return new Date(selectedRelease.value.pubDate).toLocaleDateString(locale.value, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
});
const localizedHeroMessages = computed(() => getLocalizedHeroMessages(locale.value));
const activeHeroMessage = computed(() => localizedHeroMessages.value[activeHeroMessageIndex.value] ?? null);
const supportedProviders = [
  {
    id: "claude",
    name: "Claude Code",
    accent: "#d97757",
  },
  {
    id: "codex",
    name: "Codex",
    accent: "#10e7ff",
  },
  {
    id: "opencode",
    name: "OpenCode",
    accent: "#a78bfa",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    accent: "#b7c9f8",
  },
  {
    id: "cursor",
    name: "Cursor",
    accent: "#f2f0e9",
  },
  {
    id: "supergrok",
    name: "SuperGrok",
    accent: "#f8fafc",
  },
  {
    id: "github-copilot",
    name: "GitHub Copilot",
    accent: "#f8fafc",
  },
  {
    id: "zai",
    name: "Z.AI",
    accent: "#7aa2ff",
  },
  {
    id: "minimax",
    name: "MiniMax",
    accent: "#e73562",
  },
  {
    id: "kiro",
    name: "Kiro",
    accent: "#a66bff",
  },
  {
    id: "google",
    name: "Google Gemini",
    accent: "#4285f4",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    accent: "#4d84ff",
  },
  {
    id: "moonshotai",
    name: "Kimi",
    accent: "#f8fafc",
  },
  {
    id: "xiaomi",
    name: "Xiaomi MiMo",
    accent: "#ff6900",
  },
  {
    id: "mistral",
    name: "Mistral AI",
    accent: "#fa520f",
  },
  {
    id: "alibaba",
    name: "Alibaba Cloud",
    accent: "#ff6a00",
  },
] as const;
const supportedProvidersLabel = computed(() => (
  t("hero.supportedProviders")
));
const heroSlogan = computed(() => (
  t("hero.slogan")
));

const heroDownloadUrl = computed(() => {
  const asset = selectedDownloadAsset.value;
  if (!asset) return latestReleaseUrl.value;
  if ((asset.os === "windows" || asset.os === "macos") && asset.resolvedArch === "unknown") {
    return "#download";
  }
  return resolve(asset.os, asset.resolvedArch)?.url || releaseDownloadUrl(asset.fileName);
});

const heroDownloadTarget = computed(() => (
  (selectedDownloadAsset.value?.os === "windows" || selectedDownloadAsset.value?.os === "macos")
    && selectedDownloadAsset.value.resolvedArch === "unknown"
    ? undefined
    : "_blank"
));

function handleHeroDownloadClick() {
  const asset = selectedDownloadAsset.value;
  if (!asset || ((asset.os === 'windows' || asset.os === 'macos') && asset.resolvedArch === 'unknown')) return;
  trackDownloadClick({ os: asset.os, arch: asset.resolvedArch,
    version: resolve(asset.os, asset.resolvedArch)?.version ?? null, source: 'hero' });
}

const docsHref = computed(() => buildDocsHref({
  locale: locale.value,
  docsSiteUrl: runtimeConfig.public.docsSiteUrl,
  embeddedBaseURL: baseURL,
}));
const downloadActionSubtitle = computed(() => {
  if (!selectedDownloadAsset.value) {
    return t("hero.platformDefault");
  }

  const asset = selectedDownloadAsset.value;
  return asset.actionSubtitle;
});
const docsActionSubtitle = computed(() => (
  t("hero.guidesSetup")
));

function clearHeroMessageTimers() {
  heroMessageTimers.forEach(window.clearTimeout);
  heroMessageTimers = [];
}

function setHeroMessageTimer(callback: () => void, delay: number) {
  const id = window.setTimeout(callback, delay);
  heroMessageTimers.push(id);
}

function runHeroMessageCycle() {
  clearHeroMessageTimers();

  if (!isHeroVisible.value || heroReducedMotion.value || localizedHeroMessages.value.length === 0) {
    heroMessagePhase.value = "cooldown";
    return;
  }

  heroMessagePhase.value = "sender";
  setHeroMessageTimer(() => {
    heroMessagePhase.value = "packet";
  }, 900);
  setHeroMessageTimer(() => {
    heroMessagePhase.value = "receiver";
  }, 2200);
  setHeroMessageTimer(() => {
    heroMessagePhase.value = "cooldown";
  }, 3900);
  setHeroMessageTimer(() => {
    activeHeroMessageIndex.value = (activeHeroMessageIndex.value + 1) % localizedHeroMessages.value.length;
    runHeroMessageCycle();
  }, 4700);
}

function syncHeroMotion() {
  heroReducedMotion.value = Boolean(heroMotionQuery?.matches);
  runHeroMessageCycle();
}

function onHeroVisibilityChange() {
  if (document.hidden) {
    clearHeroMessageTimers();
    heroMessagePhase.value = "cooldown";
    return;
  }

  runHeroMessageCycle();
}

onMounted(() => {
  void downloadStore.init();

  heroMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  heroReducedMotion.value = heroMotionQuery.matches;
  heroMotionQuery.addEventListener("change", syncHeroMotion);
  document.addEventListener("visibilitychange", onHeroVisibilityChange);

  heroMessageObserver = new IntersectionObserver(
    ([entry]) => {
      isHeroVisible.value = Boolean(entry?.isIntersecting);
      runHeroMessageCycle();
    },
    { threshold: 0.15 },
  );

  if (heroRef.value) heroMessageObserver.observe(heroRef.value);
});

onUnmounted(() => {
  clearHeroMessageTimers();
  heroMessageObserver?.disconnect();
  heroMotionQuery?.removeEventListener("change", syncHeroMotion);
  document.removeEventListener("visibilitychange", onHeroVisibilityChange);
});
</script>

<template>
  <section id="hero" ref="heroRef" class="hero-section cyber-hero section anchor-offset" data-cyber-hero>
    <!-- Background video disabled: do not mount, load, or render its component.
    <CyberHeroMontereyBackground />
    -->
    <CyberHeroLightTunnel />
    <div class="cyber-hero__background" aria-hidden="true" />
    <div class="cyber-hero__wash" aria-hidden="true" />
    <div class="cyber-hero__gridlines" aria-hidden="true" />
    <div class="cyber-hero__scanlines" aria-hidden="true" />

    <v-container class="cyber-hero__container">
      <div class="cyber-hero__layout">
        <div class="cyber-hero__copy">
          <h1 class="cyber-hero__title" aria-label="Agent Teams AI">
            <GlitchText children="Agent" :intensity="0.28" />{{ ' ' }}
            <GlitchText class="cyber-hero__title-accent" children="Teams" :intensity="0.28" />{{ ' ' }}
            <GlitchText class="cyber-hero__title-accent" children="AI" :intensity="0.28" />
          </h1>

          <p class="cyber-hero__slogan cyber-panel">
            {{ heroSlogan }}
          </p>

          <p class="cyber-hero__description">
            {{ content.hero.subtitle }}
          </p>

          <div
            class="cyber-hero__providers"
            :aria-label="supportedProvidersLabel"
          >
            <div class="cyber-hero__providers-heading">
              <p class="cyber-hero__providers-label">
                {{ supportedProvidersLabel }}
              </p>
              <dl class="cyber-hero__provider-coverage">
                <div class="cyber-hero__provider-coverage-item">
                  <dt>200+</dt>
                  <dd>{{ t("hero.providers") }}</dd>
                </div>
                <div class="cyber-hero__provider-coverage-item">
                  <dt>300+</dt>
                  <dd>{{ t("hero.models") }}</dd>
                </div>
              </dl>
            </div>
            <ul class="cyber-hero__provider-list">
              <li
                v-for="provider in supportedProviders"
                :key="provider.id"
                class="cyber-hero__provider"
                :style="{ '--provider-accent': provider.accent }"
              >
                <span class="cyber-hero__provider-icon" aria-hidden="true">
                  <CyberProviderIcon :provider="provider.id" />
                </span>
                <span class="cyber-hero__provider-name">
                  {{ provider.name }}
                </span>
              </li>
            </ul>
          </div>

          <div class="cyber-hero__actions">
            <CyberHeroActionButton
              :href="heroDownloadUrl"
              :target="heroDownloadTarget"
              tone="primary"
              :icon="mdiDownload"
              :subtitle="downloadActionSubtitle"
              @click="handleHeroDownloadClick"
            >
              {{ t("hero.downloadNow") }}
            </CyberHeroActionButton>
            <CyberHeroActionButton
              :href="docsHref"
              tone="secondary"
              :icon="mdiBookOpenPageVariantOutline"
              :subtitle="docsActionSubtitle"
            >
              {{ t("hero.ctaDocs") }}
            </CyberHeroActionButton>
          </div>

          <p
            v-if="releaseVersion"
            class="cyber-hero__terminal-note cyber-panel"
          >
            <span class="cyber-hero__release">
              {{ releaseLabel }} · v{{ releaseVersion }}
              <span v-if="releaseDate" class="cyber-hero__release-date">
                · {{ releaseDate }}
              </span>
            </span>
          </p>
        </div>

        <CyberHeroScene
          class="cyber-hero__scene"
          :message="activeHeroMessage"
          :phase="heroMessagePhase"
          :reduced-motion="heroReducedMotion"
        />
      </div>

      <CyberHeroFeatureStrip
        class="cyber-hero__feature-strip"
        :active-message="activeHeroMessage"
        :phase="heroMessagePhase"
        :reduced-motion="heroReducedMotion"
      />
    </v-container>
  </section>
</template>
