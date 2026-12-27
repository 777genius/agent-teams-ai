<script setup lang="ts">
import { isGuideLocale } from '~/data/guidePages';
import { grokBuild as en } from '~/data/comparisons/grokBuild';
import { grokBuild as ru } from '~/data/comparisons/ru/grokBuild';
import { grokBuild as es } from '~/data/comparisons/es/grokBuild';
import { grokBuild as de } from '~/data/comparisons/de/grokBuild';
import { grokBuild as fr } from '~/data/comparisons/fr/grokBuild';
import { grokBuild as ja } from '~/data/comparisons/ja/grokBuild';
import { grokBuild as zh } from '~/data/comparisons/zh/grokBuild';

defineI18nRoute({ locales: ['en', 'ru', 'es', 'de', 'fr', 'ja', 'zh'] });

const { locale } = useI18n();
const translations = { en, ru, es, de, fr, ja, zh };
const guide = computed(() => isGuideLocale(locale.value) ? translations[locale.value] : en);
</script>

<template>
  <GuidePage :key="locale" :guide="guide" />
</template>
