<script setup lang="ts">
import { isGuideLocale } from '~/data/guidePages';
import { claudeCodeCodexOpencodeTeam as en } from '~/data/guides/claudeCodeCodexOpencodeTeam';
import { claudeCodeCodexOpencodeTeam as ru } from '~/data/guides/ru/claudeCodeCodexOpencodeTeam';
import { claudeCodeCodexOpencodeTeam as es } from '~/data/guides/es/claudeCodeCodexOpencodeTeam';
import { claudeCodeCodexOpencodeTeam as de } from '~/data/guides/de/claudeCodeCodexOpencodeTeam';
import { claudeCodeCodexOpencodeTeam as fr } from '~/data/guides/fr/claudeCodeCodexOpencodeTeam';
import { claudeCodeCodexOpencodeTeam as ja } from '~/data/guides/ja/claudeCodeCodexOpencodeTeam';
import { claudeCodeCodexOpencodeTeam as zh } from '~/data/guides/zh/claudeCodeCodexOpencodeTeam';

defineI18nRoute({ locales: ['en', 'ru', 'es', 'de', 'fr', 'ja', 'zh'] });

const { locale } = useI18n();
const translations = { en, ru, es, de, fr, ja, zh };
const guide = computed(() => isGuideLocale(locale.value) ? translations[locale.value] : en);
</script>

<template>
  <GuidePage :key="locale" :guide="guide" />
</template>
