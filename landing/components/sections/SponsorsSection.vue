<script setup lang="ts">
const { t } = useI18n();
</script>

<template>
  <section id="sponsors" class="sponsors section">
    <div class="sponsors__content">
      <h2>{{ t('sponsorsTitle') }}</h2>
      <div class="sponsors__list">
        <a href="https://go.open-design.ai/?utm_source=affiliate&amp;utm_medium=creator&amp;utm_campaign=affiliate_evergreen&amp;utm_content=aff_041&amp;ref=865fd99429754d27b1721c91236ded6d" rel="noopener">
          <img src="https://i.imgur.com/AJN5mpd.png" alt="OpenDesign" loading="lazy" />
        </a>
        <a href="https://bf16.ai" rel="noopener">Inference supported by bf16.ai</a>
      </div>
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

.sponsors__list {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 28px;
}

.sponsors__list img {
  display: block;
  width: min(100%, 480px);
  height: auto;
  margin: 0 auto;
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
