<script setup lang="ts">
const { t } = useI18n();
const { baseURL } = useRuntimeConfig().app;
const modelGoUrl = 'https://modelgo.ai/?utm_source=agent-teams&utm_medium=sponsorship&utm_campaign=website&utm_adgroup=sponsors&aff=8H65L9W3';
</script>

<template>
  <section id="sponsors" class="sponsors section">
    <div class="sponsors__content">
      <h2>{{ t('sponsorsTitle') }}</h2>
      <div class="sponsors__list">
        <div class="sponsors__modelgo-entry">
          <a :href="modelGoUrl" rel="noopener sponsored" class="sponsors__modelgo-link">
            <img class="sponsors__modelgo" :src="`${baseURL}sponsors/modelgo-en-models.webp`" alt="ModelGo — Agent Teams sponsor" loading="lazy" decoding="async">
          </a>
          <div class="sponsors__modelgo-caption">
            <h3>ModelGo · Sponsor</h3>
            <p>One API Key, every model. Access Claude, GPT, Gemini, and DeepSeek through a single API.</p>
            <p><strong>Get $0.50 in credits at signup</strong> with no top-up required, plus up to <strong>$25 in bonus credits</strong> on your first top-up.</p>
            <a :href="modelGoUrl" rel="noopener sponsored">Get a ModelGo API key</a>
          </div>
        </div>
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
.sponsors__list > a,
.sponsors__modelgo-link {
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
.sponsors__list > a:hover,
.sponsors__list > a:focus-visible,
.sponsors__modelgo-link:hover,
.sponsors__modelgo-link:focus-visible {
  border-color: #00eaff;
  box-shadow: 0 0 24px rgba(0, 234, 255, .2);
}
.sponsors__modelgo-entry { width: min(100%, 600px); }
.sponsors__modelgo-link { width: 100%; padding: 0; overflow: hidden; }
.sponsors__modelgo-caption { margin-top: 12px; text-align: start; }
.sponsors__modelgo-caption h3 { margin-bottom: 4px; font-size: 1rem; }
.sponsors__modelgo-caption p { margin-bottom: 6px; }
.sponsors__modelgo-caption a { color: inherit; text-decoration: underline; }
.sponsors__modelgo { display: block; width: 100%; height: auto; }
.sponsors .sponsors__opendesign-link { background: #000; }
.sponsors__opendesign { display: block; width: 100%; height: auto; }
.sponsors__bf16 { gap: 14px; color: #fff; font-size: 1.6rem; font-weight: 700; }
.sponsors__bf16 img { display: block; flex: none; }
</style>
