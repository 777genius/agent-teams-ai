export default defineNuxtPlugin({
  name: "init-theme-locale",
  dependsOn: ["vuetify"],
  setup(nuxtApp) {
    const { initTheme } = useBrowserTheme();
    const { initLocale } = useLocation();
    const initialUrlSuffix = window.location.search + window.location.hash;
    let initialized = false;

    const initializeBrowserState = () => {
      if (initialized) return;
      initialized = true;
      initTheme();
      initLocale(initialUrlSuffix);
    };

    nuxtApp.hook("app:suspense:resolve", initializeBrowserState);
  }
});
