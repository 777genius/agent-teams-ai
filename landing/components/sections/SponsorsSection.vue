<script setup lang="ts">
const { t } = useI18n();
const { baseURL } = useRuntimeConfig().app;
</script>

<template>
  <section id="sponsors" class="sponsors section">
    <div class="sponsors__content">
      <h2>{{ t('sponsorsTitle') }}</h2>
      <div class="sponsors__list">
        <a href="https://modelgo.ai/?utm_source=agent-teams&amp;utm_medium=sponsorship&amp;utm_campaign=website&amp;utm_adgroup=sponsors&amp;aff=8H65L9W3" rel="noopener" class="sponsors__modelgo-link">
          <img class="sponsors__modelgo" :src="`${baseURL}sponsors/modelgo-en-models.webp`" alt="Sponsor: ModelGo — one API key for 100+ models" loading="lazy" decoding="async">
        </a>
        <a href="https://go.open-design.ai/?utm_source=affiliate&amp;utm_medium=creator&amp;utm_campaign=affiliate_evergreen&amp;utm_content=aff_041&amp;ref=865fd99429754d27b1721c91236ded6d" rel="noopener" class="sponsors__opendesign-link">
          <img class="sponsors__opendesign" :src="`${baseURL}sponsors/opendesign-go.jpg`" alt="OpenDesign GO" loading="lazy" decoding="async">
        </a>
        <a href="https://bf16.ai/?ref=q663abn3" rel="noopener" class="sponsors__bf16">
          <img :src="`${baseURL}sponsors/bf16.svg`" alt="" width="52" height="52" loading="lazy" decoding="async">
          <span>bf16.ai</span>
        </a>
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
  gap: 20px;
}

/* Logos are displayed on a dark surface to preserve their original colors. */
.sponsors a {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 80px;
  width: min(100%, 360px);
  padding: 16px 24px;
  border: 1px solid rgba(0, 234, 255, .2);
  border-radius: 14px;
  background: #070d19;
  text-decoration: none;
  box-sizing: border-box;
  transition: border-color .2s ease, box-shadow .2s ease;
}
.sponsors a:hover,
.sponsors a:focus-visible {
  border-color: #00eaff;
  box-shadow: 0 0 24px rgba(0, 234, 255, .2);
}
.sponsors .sponsors__modelgo-link { width: min(100%, 600px); padding: 0; overflow: hidden; }
.sponsors__modelgo { display: block; width: 100%; height: auto; }
.sponsors .sponsors__opendesign-link { background: #000; }
.sponsors__opendesign { display: block; width: 100%; height: auto; }
.sponsors__bf16 { gap: 14px; color: #fff; font-size: 1.6rem; font-weight: 700; }
.sponsors__bf16 img { display: block; flex: none; }
</style>
