import type { LandingContent } from "~/types/content";

export const useLandingContent = () => {
  const { data } = useNuxtData<LandingContent>("landing-content");
  // app.vue resolves this before rendering the page on the server and client.
  const content = computed(() => {
    if (!data.value) throw new Error("Landing content was not initialized");
    return data.value;
  });
  return { content };
};
