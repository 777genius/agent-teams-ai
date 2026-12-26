<script setup lang="ts">
import { claudeCodeAgentTeamsGui } from '~/data/guides/claudeCodeAgentTeamsGui';

defineI18nRoute(false);
</script>

<template>
  <GuidePage :guide="claudeCodeAgentTeamsGui" />
</template>
