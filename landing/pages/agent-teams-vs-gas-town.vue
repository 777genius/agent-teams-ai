<script setup lang="ts">
import { gasTown } from '~/data/comparisons/gasTown';

defineI18nRoute(false);
</script>

<template>
  <GuidePage :guide="gasTown" comparison />
</template>
