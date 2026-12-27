<script setup lang="ts">
import { isGuideLocale } from '~/data/guidePages';
import { gasTown as en } from '~/data/comparisons/gasTown';
import { gasTown as ru } from '~/data/comparisons/ru/gasTown';
import { gasTown as es } from '~/data/comparisons/es/gasTown';
import { gasTown as de } from '~/data/comparisons/de/gasTown';
import { gasTown as fr } from '~/data/comparisons/fr/gasTown';
import { gasTown as ja } from '~/data/comparisons/ja/gasTown';
import { gasTown as zh } from '~/data/comparisons/zh/gasTown';

defineI18nRoute({ locales: ['en', 'ru', 'es', 'de', 'fr', 'ja', 'zh'] });

const { locale } = useI18n();
const translations = { en, ru, es, de, fr, ja, zh };
const guide = computed(() => isGuideLocale(locale.value) ? translations[locale.value] : en);
</script>

<template>
  <GuidePage :key="locale" :guide="guide" />
</template>
