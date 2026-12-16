<script setup lang="ts">
const { t } = useI18n();
</script>

<template>
  <section id="sponsors" class="sponsors section">
    <div class="sponsors__content">
      <h2>{{ t('sponsorsTitle') }}</h2>
      <a href="https://bf16.ai" rel="noopener">Inference supported by bf16.ai</a>
    </div>
  </section>
</template>

<style scoped>
.sponsors__content {
  max-width: 800px;
  margin: 0 auto;
  padding: 40px 24px 64px;
  text-align: center;
}

.sponsors h2 {
  margin-bottom: 24px;
  font-size: clamp(1.6rem, 3vw, 2.5rem);
  color: rgb(var(--v-theme-on-background));
}

.sponsors a {
  color: rgb(var(--v-theme-primary));
  text-decoration: underline;
  text-underline-offset: 4px;
}

.v-theme--light .sponsors a {
  color: #006b76;
}
</style>
