<script setup lang="ts">
const { locale } = useI18n();
const contentRef = ref<HTMLElement | null>(null);
usePageScrollReveal(contentRef);

usePageSeo("meta.homeTitle", "meta.homeDescription");
</script>

<template>
  <div class="page page--home">
    <HeroSection />
    <div ref="contentRef" class="page--home__content">
      <PageBackground />
      <SectionDivider />
      <LazyScreenshotsSection :hydrate-on-visible="{ rootMargin: '350px' }" />
      <SectionDivider :flip="true" />
      <LazyFeaturesSection :hydrate-on-visible="{ rootMargin: '350px' }" />
      <SectionDivider />
      <LazyDownloadSection />
      <SectionDivider />
      <LazyComparisonSection :hydrate-on-visible="{ rootMargin: '350px' }" />
      <SectionDivider :flip="true" />
      <LazyPricingSection :hydrate-on-visible="{ rootMargin: '350px' }" />
      <SectionDivider />
      <LazyFAQSection :hydrate-on-visible="{ rootMargin: '350px' }" />
      <v-container v-if="locale === 'en'" class="shared-sign-in" lang="en">
        <section aria-labelledby="shared-sign-in-title">
          <h2 id="shared-sign-in-title" class="text-h5 mb-4">Shared sign-in for connected services</h2>
          <p>
            Agent Teams AI shared sign-in is being prepared for GetTok and ReviewRouter, with Google
            and GitHub sign-in. Production qualification is incomplete. The desktop application remains
            available without an Agent Teams AI account.
          </p>
          <NuxtLink to="/privacy">Read our shared sign-in privacy notice</NuxtLink>
        </section>
      </v-container>
      <!-- <LazyTestimonialsSection /> -->
    </div>
  </div>
</template>

<style scoped>
.page--home {
  padding-top: 0;
}

.page--home__content {
  position: relative;
}

.shared-sign-in {
  position: relative;
  z-index: 1;
  padding: 48px 24px 160px;
}

.shared-sign-in section {
  max-width: 760px;
}

.shared-sign-in p {
  margin-bottom: 16px;
  line-height: 1.7;
}

.shared-sign-in a {
  color: rgb(var(--v-theme-primary));
  text-underline-offset: 3px;
}
</style>
