<script setup lang="ts">
import { paperclip } from '~/data/comparisons/paperclip';

defineI18nRoute(false);
</script>

<template>
  <GuidePage :guide="paperclip" comparison />
</template>
