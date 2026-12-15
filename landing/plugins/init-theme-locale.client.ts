export default defineNuxtPlugin({
  name: "init-theme-locale",
  dependsOn: ["vuetify"],
  setup(nuxtApp) {
    const { initTheme } = useBrowserTheme();
    const { initLocale } = useLocation();
    let initialized = false;

    const initializeBrowserState = () => {
      if (initialized) return;
      initialized = true;
      initTheme();
      initLocale();
    };

    nuxtApp.hook("app:suspense:resolve", initializeBrowserState);
  }
});
