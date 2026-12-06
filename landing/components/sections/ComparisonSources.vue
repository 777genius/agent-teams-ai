<script setup lang="ts">
import { ref, useId } from 'vue';
import { mdiChevronDown, mdiChevronUp } from '@mdi/js';

defineProps<{
  prefix: string;
  links: readonly { label: string; href: string }[];
  title: string;
  date: string;
}>();

const expanded = ref(false);
const contentId = useId();
</script>

<template>
  <div class="comparison-sources">
    <v-btn
      class="comparison-sources__toggle"
      variant="text"
      :aria-expanded="expanded"
      :aria-controls="contentId"
      @click="expanded = !expanded"
    >
      <span class="comparison-sources__label">
        <span>{{ title }}</span>
        <small>{{ date }} · {{ links.length }}</small>
      </span>
      <v-icon :icon="expanded ? mdiChevronUp : mdiChevronDown" size="20" />
    </v-btn>
    <p :id="contentId" class="comparison-sources__content" :class="{ 'is-expanded': expanded }">
      {{ prefix }}
      <template v-for="(source, index) in links" :key="source.href">
        <a :href="source.href" target="_blank" rel="noopener noreferrer">{{ source.label }}</a><span v-if="index < links.length - 1">, </span>
      </template>.
    </p>
  </div>
</template>

<style scoped>
.comparison-sources {
  position: relative;
  z-index: 1;
  max-width: 1040px;
  margin: 18px auto 0;
  color: rgba(136, 146, 176, 0.9);
}
.comparison-sources__toggle { display: none; }
.comparison-sources__content { margin: 0; font-size: 0.78rem; line-height: 1.65; }
.comparison-sources a { color: #00d4e6; text-decoration: none; }
.comparison-sources a:hover { text-decoration: underline; }
.v-theme--light .comparison-sources { color: #475569; }
.v-theme--light .comparison-sources a { color: #0891b2; }

@media (max-width: 767px) {
  .comparison-sources__toggle {
    display: flex;
    width: 100%;
    height: auto !important;
    min-height: 60px;
    padding: 10px 14px !important;
    color: inherit;
    border: 1px solid rgba(0, 180, 200, 0.24);
    border-radius: 12px;
    background: rgba(0, 180, 200, 0.04);
    text-transform: none;
    letter-spacing: normal;
  }
  .comparison-sources__toggle :deep(.v-btn__content) {
    width: 100%;
    justify-content: space-between;
    gap: 12px;
    white-space: normal;
    text-align: start;
  }
  .comparison-sources__label { display: grid; gap: 4px; font-size: 0.86rem; }
  .comparison-sources__label small { font-size: 0.7rem; opacity: 0.75; font-weight: 400; }
  .comparison-sources__content { display: none; margin-top: 12px; font-size: 0.875rem; overflow-wrap: anywhere; }
  .comparison-sources__content.is-expanded { display: block; }
  .comparison-sources a { display: inline-block; padding-block: 5px; }
}
</style>
