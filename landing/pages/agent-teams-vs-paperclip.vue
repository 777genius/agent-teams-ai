<script setup lang="ts">
import { isGuideLocale } from '~/data/guidePages';
import { paperclip as en } from '~/data/comparisons/paperclip';
import { paperclip as ru } from '~/data/comparisons/ru/paperclip';
import { paperclip as es } from '~/data/comparisons/es/paperclip';
import { paperclip as de } from '~/data/comparisons/de/paperclip';
import { paperclip as fr } from '~/data/comparisons/fr/paperclip';
import { paperclip as ja } from '~/data/comparisons/ja/paperclip';
import { paperclip as zh } from '~/data/comparisons/zh/paperclip';

defineI18nRoute({ locales: ['en', 'ru', 'es', 'de', 'fr', 'ja', 'zh'] });

const { locale } = useI18n();
const translations = { en, ru, es, de, fr, ja, zh };
const guide = computed(() => isGuideLocale(locale.value) ? translations[locale.value] : en);
</script>

<template>
  <GuidePage :key="locale" :guide="guide" />
</template>
