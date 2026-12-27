<script setup lang="ts">
import type { GuideContent } from '~/data/guidePages';
import { getGuideUi } from '~/data/guideUi';
import { screenshots } from '~/data/screenshots';
import { buildDocsHref } from '~/utils/docsUrl';

const { guide, comparison } = defineProps<{ guide: GuideContent; comparison?: boolean }>();

const route = useRoute();
const { locale } = useI18n();
const ui = getGuideUi(comparison ? 'en' : locale.value);
const { repoUrl } = useGithubRepo();
const runtimeConfig = useRuntimeConfig();
const { baseURL } = runtimeConfig.app;

const docsRoot = buildDocsHref({
  locale: 'en',
  docsSiteUrl: runtimeConfig.public.docsSiteUrl,
  embeddedBaseURL: baseURL,
});
// Only use a language prefix when the docs build has a translation of this page.
const docs = new Set(Object.keys(import.meta.glob('../../product-docs/*/{guide,reference}/*.md', { query: '?raw' })));
const docHref = (doc: string) => {
  const localized = `${ui.locale}/${doc}`;
  return docsRoot + (docs.has(`../../product-docs/${localized}.md`) ? localized : doc);
};

const screenshot = screenshots.find((item) => item.path === guide.screenshot);
const currentPath = route.path.replace(/\/+$/, '');
const otherGuides = ui.pages.filter((page) => page.path !== currentPath);

const localePath = useLocalePath();

usePageSeo(guide.title, guide.description, { guide: comparison ? 'comparison' : 'localized', faq: guide.faq });
</script>

<template>
  <v-container class="guide-page">
    <article aria-labelledby="guide-title" :lang="ui.locale" dir="ltr">
      <header>
        <h1 id="guide-title">{{ guide.heading }}</h1>
        <p v-for="text in guide.intro" :key="text" class="guide-page__intro">{{ text }}</p>
        <div class="guide-page__actions">
          <NuxtLink class="guide-page__button" :to="localePath('/download', ui.locale)">{{ ui.downloadFree }}</NuxtLink>
          <a :href="repoUrl" target="_blank" rel="noopener">{{ ui.source }}</a>
        </div>
      </header>

      <figure v-if="screenshot" class="guide-page__figure">
        <a :href="`${baseURL}${screenshot.path}`">
          <img
            :src="`${baseURL}${screenshot.previewPath}`"
            :alt="guide.screenshotAlt ?? screenshot.alt"
            :width="screenshot.width"
            :height="screenshot.height"
            decoding="async"
          >
        </a>
        <figcaption>{{ guide.screenshotAlt ?? screenshot.alt }}</figcaption>
      </figure>

      <section v-for="section in guide.sections" :key="section.heading">
        <h2>{{ section.heading }}</h2>
        <div v-if="section.table" class="guide-page__table" tabindex="0">
          <table>
            <thead>
              <tr>
                <th v-for="cell in section.table.head" :key="cell" scope="col">{{ cell }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="[name, ...cells] in section.table.rows" :key="name">
                <th scope="row">{{ name }}</th>
                <td v-for="cell in cells" :key="cell">{{ cell }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-for="text in section.paragraphs" :key="text">{{ text }}</p>
        <blockquote v-if="section.example">{{ section.example }}</blockquote>
        <component :is="section.list.ordered ? 'ol' : 'ul'" v-if="section.list">
          <li v-for="item in section.list.items" :key="item">{{ item }}</li>
        </component>
        <ul v-if="section.sources">
          <li v-for="source in section.sources" :key="source.href">
            <a :href="source.href">{{ source.label }}</a>
          </li>
        </ul>
        <p v-if="section.link">
          <a :href="docHref(section.link.doc)">{{ section.link.label }}</a>
        </p>
      </section>

      <section>
        <h2>{{ ui.questions }}</h2>
        <template v-for="item in guide.faq" :key="item.question">
          <h3>{{ item.question }}</h3>
          <p>{{ item.answer }}</p>
        </template>
      </section>

      <section class="guide-page__cta">
        <h2>{{ ui.tryTask }}</h2>
        <p>{{ ui.setup }}</p>
        <NuxtLink class="guide-page__button" :to="localePath('/download', ui.locale)">{{ ui.download }}</NuxtLink>
      </section>

      <div class="guide-page__more">
        <nav aria-labelledby="guide-docs">
          <h2 id="guide-docs">{{ ui.docs }}</h2>
          <ul>
            <li v-for="item in guide.docs" :key="item.doc">
              <a :href="docHref(item.doc)">{{ item.label }}</a>
            </li>
          </ul>
        </nav>
        <nav aria-labelledby="guide-related">
          <h2 id="guide-related">{{ ui.related }}</h2>
          <ul>
            <li v-for="page in otherGuides" :key="page.path">
              <NuxtLink :to="page.path">{{ page.label }}</NuxtLink>
              <span>{{ page.summary }}</span>
            </li>
          </ul>
        </nav>
      </div>
    </article>
  </v-container>
</template>

<style scoped>
.guide-page {
  --guide-accent: var(--at-c-cyan);
  --guide-on-accent: var(--at-c-dark-0);

  max-width: 860px;
  padding: 128px 24px 200px;
  color: var(--at-c-text);
  overflow-wrap: break-word;
}

.v-theme--light .guide-page {
  --guide-accent: #005c66;
  --guide-on-accent: var(--at-c-light-0);
}

.guide-page h1 {
  margin-bottom: 24px;
  font-size: clamp(2rem, 5vw, 3rem);
  line-height: 1.15;
}

.guide-page h2 {
  margin-bottom: 16px;
  font-size: 1.5rem;
  line-height: 1.3;
}

.guide-page h3 {
  margin: 24px 0 8px;
  font-size: 1.05rem;
}

.guide-page section {
  margin-top: 48px;
}

.guide-page p,
.guide-page li {
  line-height: 1.75;
}

.guide-page p,
.guide-page blockquote,
.guide-page ol,
.guide-page ul {
  margin-bottom: 16px;
}

.guide-page ol,
.guide-page ul {
  padding-left: 24px;
}

.guide-page li + li {
  margin-top: 8px;
}

.guide-page a:not(.guide-page__button) {
  color: var(--guide-accent);
  text-underline-offset: 3px;
}

.guide-page a:focus-visible {
  outline: 2px solid var(--guide-accent);
  outline-offset: 3px;
}

.guide-page blockquote {
  padding: 16px 20px;
  border-left: 3px solid var(--guide-accent);
  background: var(--at-c-surface-soft);
  line-height: 1.7;
}

.guide-page .guide-page__intro {
  color: var(--at-c-text-soft);
  font-size: 1.1rem;
}

.guide-page__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px 24px;
  margin-top: 28px;
}

.guide-page__button {
  display: inline-block;
  padding: 12px 24px;
  border-radius: var(--at-radius-sm);
  background: var(--guide-accent);
  color: var(--guide-on-accent);
  font-weight: 700;
  text-decoration: none;
}

.guide-page__button:hover {
  opacity: 0.88;
}

.guide-page__figure {
  margin-top: 48px;
}

.guide-page__figure img {
  display: block;
  width: 100%;
  height: auto;
  border: 1px solid var(--at-c-border-strong);
  border-radius: var(--at-radius-lg);
}

.guide-page__figure figcaption {
  margin-top: 10px;
  color: var(--at-c-text-soft);
  font-size: 0.9rem;
}

.guide-page__table {
  margin-bottom: 16px;
  overflow-x: auto;
}

.guide-page__table table {
  width: 100%;
  border-collapse: collapse;
}

.guide-page__table th,
.guide-page__table td {
  padding: 12px 16px 12px 0;
  border-bottom: 1px solid var(--at-c-border-strong);
  line-height: 1.5;
  text-align: left;
  vertical-align: top;
}

.guide-page .guide-page__cta {
  padding: 28px;
  border: 1px solid var(--at-c-border-strong);
  border-radius: var(--at-radius-lg);
  background: var(--at-c-surface-soft);
}

.guide-page__more {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 32px;
  margin-top: 48px;
}

.guide-page__more h2 {
  font-size: 1.15rem;
}

.guide-page__more ul {
  padding: 0;
  list-style: none;
}

.guide-page__more span {
  display: block;
  color: var(--at-c-text-soft);
  font-size: 0.92rem;
}

@media (max-width: 600px) {
  .guide-page {
    padding: 112px 24px 80px;
  }

  .guide-page__more {
    grid-template-columns: 1fr;
  }
}
</style>
