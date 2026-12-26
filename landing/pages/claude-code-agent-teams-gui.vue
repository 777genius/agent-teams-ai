<script setup lang="ts">
import { isGuideLocale } from '~/data/guidePages';
import { claudeCodeAgentTeamsGui as en } from '~/data/guides/claudeCodeAgentTeamsGui';
import { claudeCodeAgentTeamsGui as ru } from '~/data/guides/ru/claudeCodeAgentTeamsGui';
import { claudeCodeAgentTeamsGui as es } from '~/data/guides/es/claudeCodeAgentTeamsGui';
import { claudeCodeAgentTeamsGui as de } from '~/data/guides/de/claudeCodeAgentTeamsGui';
import { claudeCodeAgentTeamsGui as fr } from '~/data/guides/fr/claudeCodeAgentTeamsGui';
import { claudeCodeAgentTeamsGui as ja } from '~/data/guides/ja/claudeCodeAgentTeamsGui';
import { claudeCodeAgentTeamsGui as zh } from '~/data/guides/zh/claudeCodeAgentTeamsGui';

defineI18nRoute({ locales: ['en', 'ru', 'es', 'de', 'fr', 'ja', 'zh'] });

const { locale } = useI18n();
const translations = { en, ru, es, de, fr, ja, zh };
const guide = computed(() => isGuideLocale(locale.value) ? translations[locale.value] : en);
</script>

<template>
  <GuidePage :key="locale" :guide="guide" />
</template>
