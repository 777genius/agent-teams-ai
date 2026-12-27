<script setup lang="ts">
import { grokBuild } from '~/data/comparisons/grokBuild';

defineI18nRoute(false);
</script>

<template>
  <GuidePage :guide="grokBuild" comparison />
</template>
