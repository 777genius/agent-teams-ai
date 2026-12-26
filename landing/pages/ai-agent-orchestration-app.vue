<script setup lang="ts">
import { aiAgentOrchestrationApp } from '~/data/guides/aiAgentOrchestrationApp';

defineI18nRoute(false);
</script>

<template>
  <GuidePage :guide="aiAgentOrchestrationApp" />
</template>
