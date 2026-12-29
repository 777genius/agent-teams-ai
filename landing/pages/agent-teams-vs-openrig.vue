<script setup lang="ts">
import { isGuideLocale } from '~/data/guidePages';
import { openRig as en } from '~/data/comparisons/openRig';
import { openRig as ru } from '~/data/comparisons/ru/openRig';
import { openRig as es } from '~/data/comparisons/es/openRig';
import { openRig as de } from '~/data/comparisons/de/openRig';
import { openRig as fr } from '~/data/comparisons/fr/openRig';
import { openRig as ja } from '~/data/comparisons/ja/openRig';
import { openRig as zh } from '~/data/comparisons/zh/openRig';

defineI18nRoute({ locales: ['en', 'ru', 'es', 'de', 'fr', 'ja', 'zh'] });

const { locale } = useI18n();
const translations = { en, ru, es, de, fr, ja, zh };
const guide = computed(() => isGuideLocale(locale.value) ? translations[locale.value] : en);
</script>

<template>
  <GuidePage :key="locale" :guide="guide" />
</template>
