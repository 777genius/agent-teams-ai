<script setup lang="ts">
import { isGuideLocale } from '~/data/guidePages';
import { multiAgentKanban as en } from '~/data/guides/multiAgentKanban';
import { multiAgentKanban as ru } from '~/data/guides/ru/multiAgentKanban';
import { multiAgentKanban as es } from '~/data/guides/es/multiAgentKanban';
import { multiAgentKanban as de } from '~/data/guides/de/multiAgentKanban';
import { multiAgentKanban as fr } from '~/data/guides/fr/multiAgentKanban';
import { multiAgentKanban as ja } from '~/data/guides/ja/multiAgentKanban';
import { multiAgentKanban as zh } from '~/data/guides/zh/multiAgentKanban';

defineI18nRoute({ locales: ['en', 'ru', 'es', 'de', 'fr', 'ja', 'zh'] });

const { locale } = useI18n();
const translations = { en, ru, es, de, fr, ja, zh };
const guide = computed(() => isGuideLocale(locale.value) ? translations[locale.value] : en);
</script>

<template>
  <GuidePage :key="locale" :guide="guide" />
</template>
