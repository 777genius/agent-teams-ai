<script setup lang="ts">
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
      <SectionDivider />
      <SponsorsSection />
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
</style>
