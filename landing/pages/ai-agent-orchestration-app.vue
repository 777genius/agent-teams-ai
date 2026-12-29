<script setup lang="ts">
import { isGuideLocale } from '~/data/guidePages';
import { aiAgentOrchestrationApp as en } from '~/data/guides/aiAgentOrchestrationApp';
import { aiAgentOrchestrationApp as ru } from '~/data/guides/ru/aiAgentOrchestrationApp';
import { aiAgentOrchestrationApp as es } from '~/data/guides/es/aiAgentOrchestrationApp';
import { aiAgentOrchestrationApp as de } from '~/data/guides/de/aiAgentOrchestrationApp';
import { aiAgentOrchestrationApp as fr } from '~/data/guides/fr/aiAgentOrchestrationApp';
import { aiAgentOrchestrationApp as ja } from '~/data/guides/ja/aiAgentOrchestrationApp';
import { aiAgentOrchestrationApp as zh } from '~/data/guides/zh/aiAgentOrchestrationApp';

defineI18nRoute({ locales: ['en', 'ru', 'es', 'de', 'fr', 'ja', 'zh'] });

const { locale } = useI18n();
const translations = { en, ru, es, de, fr, ja, zh };
const guide = computed(() => isGuideLocale(locale.value) ? translations[locale.value] : en);
</script>

<template>
  <GuidePage :key="locale" :guide="guide" />
</template>
