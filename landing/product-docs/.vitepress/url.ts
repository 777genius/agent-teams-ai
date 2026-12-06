import type { HeadConfig } from "vitepress";

export const trimTrailingSlash = (value: string) => value.replace(/\/+$/, "");

export const normalizeBase = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed || trimmed === "/") return "/";
  return `/${trimmed.replace(/^\/+|\/+$/g, "")}/`;
};

export const withTrailingSlash = (value: string) => `${trimTrailingSlash(value)}/`;

export const rewriteDownloadLinks = (html: string, publicBaseUrl: string) =>
  html.replace(
    /href="\/(?:([a-z]{2})\/)?download\/"/g,
    (_match, locale: string | undefined) => `href="${publicBaseUrl}${locale ? `${locale}/` : ""}download/"`
  );

interface PageSeoMetadata {
  title: string;
  description: string;
  lang: string;
  publicBaseUrl: string;
}

/** Keep search, sharing, and structured data aligned with the authored page. */
export function buildPageSeoHead(page: string, docsUrl: string, metadata: PageSeoMetadata): HeadConfig[] {
  const path = page.replace(/(^|\/)index\.md$/, "$1").replace(/\.md$/, "");
  const canonicalUrl = new URL(path, docsUrl).href;
  // Open Graph uses territory codes, while HTML and Schema.org use BCP 47.
  const ogLocale = metadata.lang === "zh-Hans" ? "zh_CN" : metadata.lang.replaceAll("-", "_");
  return [
    ["link", { rel: "canonical", href: canonicalUrl }],
    ["meta", { property: "og:url", content: canonicalUrl }],
    ["meta", { property: "og:title", content: metadata.title }],
    ["meta", { property: "og:description", content: metadata.description }],
    ["meta", { property: "og:locale", content: ogLocale }],
    ["meta", { name: "twitter:title", content: metadata.title }],
    ["meta", { name: "twitter:description", content: metadata.description }],
    [
      "script",
      { type: "application/ld+json" },
      JSON.stringify({
        "@context": "https://schema.org",
        "@type": "WebPage",
        name: metadata.title,
        description: metadata.description,
        url: canonicalUrl,
        inLanguage: metadata.lang,
        about: {
          "@type": "SoftwareApplication",
          name: "Agent Teams",
          url: metadata.publicBaseUrl,
          applicationCategory: "DeveloperApplication",
          operatingSystem: "macOS, Windows, Linux",
          offers: { "@type": "Offer", price: "0", priceCurrency: "USD" }
        }
      }).replaceAll("<", "\\u003c")
    ]
  ];
}
