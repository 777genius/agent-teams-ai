<script setup lang="ts">
import { multiAgentKanban } from '~/data/guides/multiAgentKanban';

defineI18nRoute(false);
</script>

<template>
  <GuidePage :guide="multiAgentKanban" />
</template>
