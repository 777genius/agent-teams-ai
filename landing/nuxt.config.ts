import { dirname, resolve } from "node:path";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import englishCopy from "./locales/en.json";
import vuetify from "vite-plugin-vuetify";
import { partnershipLocales, partnershipPath } from "./data/partnerships";
import { englishOnlyComparisonPages, guideLocales, localizedGuidePages } from "./data/guidePages";
import { generateI18nRoutes, getLocalizedPagePath, supportedLocales } from "./data/i18n";

declare const process: {
  env: Record<string, string | undefined>;
};

const siteUrl =
  process.env.NUXT_PUBLIC_LANDING_SITE_URL ||
  process.env.AGENT_TEAMS_LANDING_SITE_URL ||
  process.env.NUXT_PUBLIC_SITE_URL ||
  "https://agentteams.live";
const githubRepo = process.env.NUXT_PUBLIC_GITHUB_REPO || "777genius/agent-teams-ai";
const githubReleasesUrl = `https://github.com/${githubRepo}/releases`;
const muxPlaybackId = process.env.NUXT_PUBLIC_MUX_PLAYBACK_ID || "XTe00IekIDsI01CCJvnxaUgsDAFcDVGmniUJAHSrFsd6I";
const muxBackgroundPlaybackId = process.env.NUXT_PUBLIC_MUX_BACKGROUND_PLAYBACK_ID || "qyeNuDjFqoDALK8eB02jMTOWUz006BdIhiqiAip3U00x7I";
const gaMeasurementId = process.env.NUXT_PUBLIC_GA_MEASUREMENT_ID || "G-1Y7KQ05329";
const docsSiteUrl =
  process.env.AGENT_TEAMS_DOCS_SITE_URL || process.env.NUXT_PUBLIC_DOCS_SITE_URL || "";

// Mirror builds (GitHub Pages) point search engines at the production host.
const canonicalSiteUrl = process.env.NUXT_PUBLIC_CANONICAL_SITE_URL || siteUrl;

process.env.NUXT_PUBLIC_SITE_URL = siteUrl;
if (docsSiteUrl) {
  process.env.NUXT_PUBLIC_DOCS_SITE_URL = docsSiteUrl;
}

const baseURL = process.env.NUXT_APP_BASE_URL || "/";
const basePrefixedDocsPath = `${baseURL.replace(/\/?$/, "/")}docs`;
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { homeTitle: defaultSeoTitle, homeDescription: defaultSeoDescription } = englishCopy.meta;
const defaultSeoImage = `${siteUrl.replace(/\/+$/, "")}/og-image-agent-teams-v7.png`;
const robots = process.env.NUXT_PUBLIC_ROBOTS || "noindex, nofollow";

export default defineNuxtConfig({
  compatibilityDate: "2026-01-19",
  devtools: { enabled: false },
  features: { inlineStyles: false },
  ssr: true,
  hooks: {
    "build:manifest"(manifest) {
      // v-if prevents rendering, but Nuxt otherwise prefetches this desktop-only effect on phones.
      for (const [id, entry] of Object.entries(manifest)) {
        if (id === "components/backgrounds/PageGalaxy.vue" || /^PageGalaxy\.[^/]+\.css$/.test(entry.file)) {
          entry.prefetch = false;
          entry.preload = false;
        }
      }
    }
  },
  app: {
    baseURL,
    head: {
      title: defaultSeoTitle,
      meta: [
        { name: "description", content: defaultSeoDescription },
        { name: "robots", content: robots },
        { property: "og:title", content: defaultSeoTitle },
        { property: "og:description", content: defaultSeoDescription },
        { property: "og:type", content: "website" },
        { property: "og:site_name", content: "Agent Teams" },
        { property: "og:image", content: defaultSeoImage },
        { property: "og:image:type", content: "image/png" },
        { property: "og:image:width", content: "1200" },
        { property: "og:image:height", content: "630" },
        { property: "og:image:alt", content: "A human boss directs AI robot agents working beside a Kanban board" },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: defaultSeoTitle },
        { name: "twitter:description", content: defaultSeoDescription },
        { name: "twitter:image", content: defaultSeoImage },
        { name: "twitter:image:alt", content: "A human boss directs AI robot agents working beside a Kanban board" }
      ],
      link: [
        { rel: "icon", type: "image/x-icon", href: `${baseURL}favicon.ico` },
        { rel: "icon", type: "image/png", sizes: "32x32", href: `${baseURL}favicon-32.png` },
        { rel: "apple-touch-icon", sizes: "192x192", href: `${baseURL}logo-192.png` },
        { rel: "alternate", type: "text/plain", title: "llms.txt", href: `${baseURL}llms.txt` },
        { rel: "dns-prefetch", href: "https://api.github.com" },
      ]
    }
  },
  modules: [
    "@pinia/nuxt",
    "@nuxtjs/i18n",
    "@vueuse/nuxt",
    "nuxt-icon",
    "@nuxt/eslint"
  ],
  css: ["@fontsource-variable/inter", "@fontsource-variable/jetbrains-mono", "~/assets/styles/vuetify-base.scss", "~/assets/styles/main.scss"],
  components: [
    {
      path: "~/components",
      pathPrefix: false
    }
  ],
  build: {
    transpile: ["vuetify"]
  },
  vue: {
    compilerOptions: {
      isCustomElement: (tag: string) => tag.startsWith("swiper-") || tag === "mux-video"
    }
  },
  vite: {
    server: { fs: { allow: [repoRoot, realpathSync(resolve(repoRoot, "landing/node_modules"))] } },
    plugins: [vuetify({ autoImport: true })]
  },
  nitro: {
    compressPublicAssets: true,
    publicAssets: [
      {
        baseURL: "/screenshots",
        dir: resolve(repoRoot, "docs/screenshots"),
        maxAge: 60 * 60 * 24 * 365
      }
    ],
    prerender: {
      ignore: [
        "/docs",
        "/docs/**",
        basePrefixedDocsPath,
        `${basePrefixedDocsPath}/**`
      ],
      routes: [
        ...generateI18nRoutes(),
        ...englishOnlyComparisonPages.map(page => page.path),
        ...partnershipLocales.map(code => getLocalizedPagePath(partnershipPath, code)),
        ...localizedGuidePages.flatMap(({ path }) => guideLocales.map(code => getLocalizedPagePath(path, code))),
        "/privacy",
        "/sitemap.xml",
        "/robots.txt",
        "/llms.txt"
      ]
    }
  },
  routeRules: {
    "/_nuxt/**": {
      headers: { "Cache-Control": "public, max-age=31536000, immutable" }
    }
  },
  i18n: {
    restructureDir: false,
    locales: [...supportedLocales],
    defaultLocale: "en",
    strategy: "prefix_except_default",
    lazy: true,
    langDir: "locales",
    experimental: {
      // Keep build-machine locale paths out of the public runtime config and crawlers.
      generatedLocaleFilePathFormat: "off"
    },
    bundle: {
      optimizeTranslationDirective: false
    },
    detectBrowserLanguage: false
  },
  // @ts-expect-error - field provided by nuxt modules
  site: {
    url: siteUrl,
    name: "Agent Teams"
  },
  runtimeConfig: {
    github: {
      token: process.env.GITHUB_TOKEN
    },
    public: {
      siteUrl,
      canonicalSiteUrl,
      githubRepo,
      githubReleasesUrl,
      docsSiteUrl,
      muxPlaybackId,
      muxBackgroundPlaybackId,
      gaMeasurementId
    }
  }
});
