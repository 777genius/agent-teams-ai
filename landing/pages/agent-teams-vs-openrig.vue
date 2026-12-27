<script setup lang="ts">
import { openRig } from '~/data/comparisons/openRig';

defineI18nRoute(false);
</script>

<template>
  <GuidePage :guide="openRig" comparison />
</template>
