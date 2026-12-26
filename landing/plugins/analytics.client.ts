export default defineNuxtPlugin(() => {
  const { gaMeasurementId } = useRuntimeConfig().public;

  // Only the production domain reports visits: previews, GitHub Pages and local runs stay out.
  if (!gaMeasurementId || window.location.hostname !== 'agentteams.live') return;

  const analyticsWindow = window as Window & { dataLayer?: unknown[] };
  const dataLayer = (analyticsWindow.dataLayer ||= []);

  // gtag.js only processes the native `arguments` object, not a rest-parameter array.
  function gtag(..._args: unknown[]) {
    // eslint-disable-next-line prefer-rest-params
    dataLayer.push(arguments);
  }

  gtag('js', new Date());
  gtag('config', gaMeasurementId);

  useHead({
    script: [
      { src: `https://www.googletagmanager.com/gtag/js?id=${gaMeasurementId}`, async: true },
    ],
  });
});
