<script setup lang="ts">
import MarkdownIt from 'markdown-it';
import english from '~/content/partnerships/en.md?raw';
import russian from '~/content/partnerships/ru.md?raw';
import { isPartnershipLocale, partnershipLocales, partnershipMetadata } from '~/data/partnerships';

defineI18nRoute({ locales: ['en', 'ru'] });

const { locale } = useI18n();
const language = computed(() => isPartnershipLocale(locale.value) ? locale.value : 'en');
const copy = computed(() => partnershipMetadata[language.value]);

// Only versioned content enters the renderer, with raw HTML disabled.
const renderer = new MarkdownIt({ html: false });
renderer.renderer.rules.link_open = (tokens, index, options, _env, self) => {
  const link = tokens[index];
  const href = link.attrGet('href');
  if (href?.startsWith('https://go.open-design.ai/') || href?.startsWith('https://bf16.ai/')) {
    link.attrSet('rel', 'sponsored');
  }
  return self.renderToken(tokens, index, options);
};
const body = computed(() => renderer.render(language.value === 'ru' ? russian : english));

usePageSeo(
  () => copy.value.title,
  () => copy.value.description,
  { type: 'article', guide: 'localized', locales: partnershipLocales },
);
</script>

<template>
  <v-container class="partnership-page">
    <article :lang="language" aria-labelledby="partnership-title">
      <h1 id="partnership-title">{{ copy.heading }}</h1>
      <!-- eslint-disable-next-line vue/no-v-html -- Renders versioned Markdown with HTML disabled. -->
      <div class="partnership-page__body" v-html="body" />
      <a class="partnership-page__contact" href="mailto:iliya@agentteams.live">{{ copy.contact }}</a>
    </article>
  </v-container>
</template>

<style scoped>
.partnership-page {
  max-width: 840px;
  padding-block: clamp(44px, 8vw, 104px);
  color: rgb(var(--v-theme-on-background));
}
.partnership-page h1 {
  font-size: clamp(2rem, 5vw, 3.5rem);
  line-height: 1.1;
  margin-block-end: 1.5rem;
}
.partnership-page__body {
  max-width: 70ch;
  line-height: 1.7;
}
.partnership-page__body :deep(h2) {
  margin-block: 2rem 0.55rem;
  font-size: clamp(1.2rem, 3vw, 1.65rem);
  line-height: 1.3;
}
.partnership-page__body :deep(p + p) {
  margin-block-start: 0.8rem;
}
.partnership-page__body :deep(a) {
  color: var(--at-c-cyan);
  overflow-wrap: anywhere;
}
.partnership-page__contact {
  display: inline-block;
  margin-block-start: 1.5rem;
  padding: 0.65rem 1rem;
  border: 1px solid currentColor;
  border-radius: 0.5rem;
  color: var(--at-c-cyan);
  font-weight: 700;
}
.v-theme--light .partnership-page__body :deep(a),
.v-theme--light .partnership-page__contact {
  color: #006575;
}
</style>
