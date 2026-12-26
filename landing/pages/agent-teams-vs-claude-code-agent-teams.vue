<script setup lang="ts">
import { claudeCode } from '~/data/comparisons/claudeCode';

defineI18nRoute(false);
</script>

<template>
  <GuidePage :guide="claudeCode" comparison />
</template>
