import { supportedLocales } from "~/data/i18n";
import { useLocaleStore } from "~/stores/locale";

export const useLocation = () => {
  const nuxtApp = useNuxtApp();
  const i18n = nuxtApp.$i18n as { locale?: { value: string }; setLocale?: (code: string) => void } | undefined;
  const localeStore = useLocaleStore();
  const route = useRoute();
  const baseURL = useRuntimeConfig().app.baseURL.replace(/\/?$/, "/");
  const cookie = useCookie("i18n_redirected", { default: () => "", maxAge: 60 * 60 * 24 * 365 });

  const getBrowserLocale = () => {
    if (!import.meta.client) return "en";
    const browserLocale = navigator.language || "en";
    const normalized = browserLocale.split("-")[0].toLowerCase();
    const supported: readonly string[] = supportedLocales.map((item) => item.code);
    return supported.includes(normalized) ? normalized : "en";
  };

  const initLocale = async (initialUrlSuffix = "") => {
    // Sync store with actual i18n locale (already resolved from route by nuxt-i18n)
    const currentLocale = i18n?.locale?.value || "en";

    if (route.path !== "/") {
      // Only a locale-prefixed URL expresses a language preference.
      localeStore.setLocale(currentLocale, false);
      const pathLocale = route.path.split("/")[1];
      if (supportedLocales.some((item) => item.code === pathLocale) && cookie.value !== currentLocale) {
        cookie.value = currentLocale;
      }
      return;
    }

    // On the root page, restore a supported saved language or detect it once.
    const supported = supportedLocales.some((item) => item.code === cookie.value);
    const detected = supported ? cookie.value : getBrowserLocale();
    if (detected !== "en") {
      // Hydrate the localized prerendered page in its own language, including
      // sections that are hydrated later as they enter the viewport.
      cookie.value = detected;
      await nextTick();
      window.location.replace(`${baseURL}${detected}/${initialUrlSuffix}`);
      return;
    }
    localeStore.setLocale(detected, false);
    if (i18n?.setLocale) {
      i18n.setLocale(detected);
    } else if (i18n?.locale?.value) {
      i18n.locale.value = detected;
    }
    cookie.value = detected;
  };

  return { initLocale, getBrowserLocale };
};
