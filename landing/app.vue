<script setup lang="ts">
import { loadLandingContent } from '~/data/content';
import type { LocaleCode } from '~/data/i18n';

const { locale } = useI18n();
await useAsyncData('landing-content', () => loadLandingContent(locale.value as LocaleCode), {
  watch: [locale],
  deep: false,
});
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
