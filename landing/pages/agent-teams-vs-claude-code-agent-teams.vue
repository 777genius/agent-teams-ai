<script setup lang="ts">
import { isGuideLocale } from '~/data/guidePages';
import { claudeCode as en } from '~/data/comparisons/claudeCode';
import { claudeCode as ru } from '~/data/comparisons/ru/claudeCode';
import { claudeCode as es } from '~/data/comparisons/es/claudeCode';
import { claudeCode as de } from '~/data/comparisons/de/claudeCode';
import { claudeCode as fr } from '~/data/comparisons/fr/claudeCode';
import { claudeCode as ja } from '~/data/comparisons/ja/claudeCode';
import { claudeCode as zh } from '~/data/comparisons/zh/claudeCode';

defineI18nRoute({ locales: ['en', 'ru', 'es', 'de', 'fr', 'ja', 'zh'] });

const { locale } = useI18n();
const translations = { en, ru, es, de, fr, ja, zh };
const guide = computed(() => isGuideLocale(locale.value) ? translations[locale.value] : en);
</script>

<template>
  <GuidePage :key="locale" :guide="guide" />
</template>
