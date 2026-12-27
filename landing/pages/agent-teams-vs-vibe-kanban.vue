<script setup lang="ts">
import { vibeKanban } from '~/data/comparisons/vibeKanban';

defineI18nRoute(false);
</script>

<template>
  <GuidePage :guide="vibeKanban" comparison />
</template>
