import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { englishOnlyComparisonPages, guideLocales, localizedGuidePages } from "../data/guidePages.ts";
import { defaultLocale, getLocaleMeta, getLocalizedPagePath, supportedLocales } from "../data/i18n.ts";
import { getHeroFeatureCopy } from "../data/heroFeatureCopy.ts";
import { isPartnershipLocale, partnershipLocales, partnershipMetadata, partnershipPath } from "../data/partnerships.ts";

// Inspect the actual static output, not source-only helpers. The same generated
// docs are served on the standalone docs host and the GitHub Pages /docs/ mirror.
const outDir = resolve(process.cwd(), ".output/public");
const docsDir = join(outDir, "docs");
const docsSourceDir = resolve(process.cwd(), "product-docs");
const landingUrl = (
  process.env.NUXT_PUBLIC_LANDING_SITE_URL ||
  process.env.NUXT_PUBLIC_SITE_URL ||
  "https://agentteams.live"
).replace(/\/+$/, "");
const docsUrl = (
  process.env.VITEPRESS_SITE_URL ||
  process.env.AGENT_TEAMS_DOCS_SITE_URL ||
  process.env.NUXT_PUBLIC_DOCS_SITE_URL ||
  `${landingUrl}/docs/`
).replace(/\/?$/, "/");
const canonicalLandingUrl = (process.env.NUXT_PUBLIC_CANONICAL_SITE_URL || landingUrl).replace(/\/+$/, "");
const canonicalDocsUrl = (process.env.CANONICAL_DOCS_SITE_URL || docsUrl).replace(/\/?$/, "/");
const appBase = `/${(process.env.NUXT_APP_BASE_URL || "").replace(/^\/+|\/+$/g, "")}/`.replace(/\/+/g, "/");
const docsBase = `/${(process.env.VITEPRESS_BASE || `${appBase}docs/`).replace(/^\/+|\/+$/g, "")}/`.replace(/\/+/g, "/");

function read(path: string): string {
  return readFileSync(path, "utf8");
}

// Verify pages produced from Markdown, never copied legacy /docs redirect files.
function filesWithExtension(dir: string, extension: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const filename = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name.startsWith(".") ? [] : filesWithExtension(filename, extension);
    return entry.isFile() && entry.name.endsWith(extension) ? [filename] : [];
  });
}

function attr(tag: string, name: string): string | null {
  return tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`, "i"))?.[1] ?? null;
}

function tags(html: string, tagName: string): string[] {
  return [...html.matchAll(new RegExp(`<${tagName}\\b[^>]*>`, "gi"))].map((match) => match[0]);
}

function decodeHtml(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt);/gi, (entity, code: string) => {
    if (code.startsWith("#")) {
      return String.fromCodePoint(code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1)));
    }
    return (
      ({ amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" } as Record<string, string>)[code.toLowerCase()] ?? entity
    );
  });
}

function metadata(html: string, key: string, page: string): string {
  const matches = tags(html, "meta").filter((tag) => attr(tag, "name") === key || attr(tag, "property") === key);
  assert.equal(matches.length, 1, `${page}: expected exactly one ${key} tag`);
  const value = attr(matches[0], "content");
  assert(value && value.trim(), `${page}: missing ${key} content`);
  return decodeHtml(value);
}

function pageTitle(html: string, page: string): string {
  const matches = [...html.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/gi)];
  assert.equal(matches.length, 1, `${page}: expected one title`);
  return decodeHtml(matches[0][1]);
}

function verifySocial(html: string, page: string, title: string, description: string, ogLocale: string): void {
  assert.equal(pageTitle(html, page), title, `${page}: wrong localized page title`);
  assert.equal(metadata(html, "description", page), description, `${page}: wrong authored description`);
  for (const key of ["og:title", "twitter:title"]) {
    assert.equal(metadata(html, key, page), title, `${page}: wrong ${key}`);
  }
  for (const key of ["og:description", "twitter:description"]) {
    assert.equal(metadata(html, key, page), description, `${page}: wrong ${key}`);
  }
  assert.equal(metadata(html, "og:locale", page), ogLocale, `${page}: wrong Open Graph locale`);
}

function structuredData(html: string) {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter((match) => attr(match[1], "type") === "application/ld+json")
    .flatMap((match) => {
      const value = JSON.parse(match[2]);
      return Array.isArray(value) ? value : [value];
    });
}

// Both published landing routes must use their own locale's copy, including
// download descriptions that differ from home descriptions and English defaults.
let landingChecked = 0;
const english = JSON.parse(read(resolve(process.cwd(), "locales/en.json")));
for (const locale of supportedLocales) {
  const copy = JSON.parse(read(resolve(process.cwd(), "locales", locale.file)));
  for (const page of ["/", "/download"] as const) {
    const route = getLocalizedPagePath(page, locale.code);
    const name = join(route.replace(/^\//, ""), "index.html");
    const document = read(join(outDir, name));
    const html = document.split("</head>")[0];
    if (page === "/") {
      const titles = [...document.matchAll(/<[^>]*class="[^"]*cyber-feature-rail__title[^"]*"[^>]*>([^<]+)</g)]
        .map(match => decodeHtml(match[1].trim()));
      assert.deepEqual(titles, getHeroFeatureCopy(locale.code).cards.map(card => card.title), `${name}: wrong localized workflow cards`);
      if (locale.code !== defaultLocale) {
        assert.notDeepEqual(titles, getHeroFeatureCopy(defaultLocale).cards.map(card => card.title), `${name}: English workflow fallback`);
      }
      const footer = document.match(/<footer\b[^>]*class="[^"]*app-footer[^"]*"[^>]*>[\s\S]*?<\/footer>/)?.[0] ?? "";
      for (const id of ["footer-product", "footer-guides", "footer-comparisons", "footer-collaboration"]) {
        assert(tags(footer, "nav").some(tag => attr(tag, "aria-labelledby") === id), `${name}: missing footer group ${id}`);
      }
      const partnership = getLocalizedPagePath(partnershipPath, isPartnershipLocale(locale.code) ? locale.code : defaultLocale);
      assert(tags(footer, "a").some(tag => attr(tag, "href") === appBase + partnership.slice(1)), `${name}: missing partnership link`);
    }
    const key = page === "/" ? "home" : "download";
    const title = copy.meta[`${key}Title`];
    const description = copy.meta[`${key}Description`];
    assert.equal(typeof title, "string", `${name}: missing localized title copy`);
    assert.equal(typeof description, "string", `${name}: missing localized description copy`);
    verifySocial(html, name, title, description, locale.iso.replaceAll("-", "_"));
    assert.equal(
      attr(tags(html, "link").find((tag) => attr(tag, "rel") === "canonical") ?? "", "href"),
      `${canonicalLandingUrl}${route}`,
      `${name}: wrong canonical`
    );
    if (locale.code !== defaultLocale) {
      assert.notEqual(description, english.meta[`${key}Description`], `${name}: default English description`);
    }
    const webpages = structuredData(html).filter((item) => item?.["@type"] === "WebPage");
    assert.equal(webpages.length, 1, `${name}: expected one WebPage schema`);
    assert.equal(webpages[0].name, title, `${name}: wrong schema title`);
    assert.equal(webpages[0].description, description, `${name}: wrong schema description`);
    assert.equal(webpages[0].inLanguage, locale.iso, `${name}: wrong schema language`);
    landingChecked++;
  }
}

// Each guide must link back to the same complete set of published translations.
// Check the rendered URLs independently of the page's own locale switcher.
const sitemap = read(join(outDir, "sitemap.xml"));
const landingLlms = read(join(outDir, "llms.txt"));
for (const code of partnershipLocales) {
  const path = getLocalizedPagePath(partnershipPath, code);
  const url = `${canonicalLandingUrl}${path}`;
  const html = read(join(outDir, path, "index.html"));
  const head = html.split("</head>")[0];
  const copy = partnershipMetadata[code];
  verifySocial(head, path, copy.title, copy.description, getLocaleMeta(code).iso.replaceAll("-", "_"));
  const links = tags(head, "link");
  assert.deepEqual(links.filter(tag => attr(tag, "rel") === "canonical").map(tag => attr(tag, "href")), [url]);
  for (const language of [...partnershipLocales, "x-default"] as const) {
    const alternate = getLocalizedPagePath(partnershipPath, language === "x-default" ? defaultLocale : language);
    assert.deepEqual(links.filter(tag => attr(tag, "hreflang") === language).map(tag => attr(tag, "href")), [
      `${canonicalLandingUrl}${alternate}`,
    ]);
  }
  assert.equal(links.filter(tag => attr(tag, "hreflang")).length, 3);
  assert(sitemap.includes(`<loc>${url}</loc>`), `${path}: absent from sitemap`);
  assert(html.includes('href="mailto:iliya@agentteams.live"'), `${path}: missing partnership contact`);
  for (const sponsor of ["https://go.open-design.ai/", "https://bf16.ai/"]) {
    assert(tags(html, "a").some(tag =>
      attr(tag, "href")?.startsWith(sponsor) && attr(tag, "rel")?.split(/\s+/).includes("sponsored")
    ), `${path}: missing sponsored link to ${sponsor}`);
  }
}

const guideTitles = new Set<string>();
const guideDescriptions = new Set<string>();
for (const code of guideLocales) {
  const locale = getLocaleMeta(code);
  const homeHtml = read(join(outDir, getLocalizedPagePath("/", code), "index.html"));
  const homeLinks = new Set(tags(homeHtml, "a").map((tag) => attr(tag, "href")));
  const routes = localizedGuidePages.map(page => ({
    path: getLocalizedPagePath(page.path, code),
    languages: [...guideLocales, "x-default"] as const,
    alternate: (language: typeof defaultLocale) => getLocalizedPagePath(page.path, language),
    comparison: "tableKey" in page,
    sourcePath: page.path,
  }));
  const comparisons = code === defaultLocale
    ? englishOnlyComparisonPages.map(({ path }) => ({ path, languages: [] as const, alternate: () => path, comparison: true, sourcePath: path }))
    : [];
  for (const { path, languages, alternate, comparison, sourcePath } of [...routes, ...comparisons]) {
    const url = `${canonicalLandingUrl}${path}`;
    const html = read(join(outDir, path, "index.html"));
    const head = html.split("</head>")[0];
    const title = pageTitle(head, path);
    const description = metadata(head, "description", path);
    verifySocial(head, path, title, description, locale.iso.replaceAll("-", "_"));
    assert.equal(attr(tags(head, "html")[0], "lang"), locale.iso, `${path}: wrong document language`);
    assert.equal(metadata(head, "og:url", path), url, `${path}: wrong og:url`);
    const titleLimit = code === defaultLocale ? 60 : 75;
    const descriptionLimit = code === defaultLocale ? 160 : 180;
    assert(title.trim() && title.length <= titleLimit, `${path}: title must be 1-${titleLimit} characters`);
    assert(description.length <= descriptionLimit, `${path}: description exceeds ${descriptionLimit} characters`);
    assert(!guideTitles.has(title), `${path}: duplicate guide title`);
    assert(!guideDescriptions.has(description), `${path}: duplicate guide description`);
    guideTitles.add(title);
    guideDescriptions.add(description);
    assert.match(metadata(head, "robots", path), /^index, follow/, `${path}: page is not indexable`);
    assert.equal(tags(html, "h1").length, 1, `${path}: expected one h1`);
    const links = tags(head, "link");
    const canonical = links.filter((tag) => attr(tag, "rel") === "canonical").map((tag) => attr(tag, "href"));
    assert.deepEqual(canonical, [url], `${path}: wrong canonical`);
    const alternates = links.filter((tag) => attr(tag, "hreflang"));
    assert.equal(alternates.length, languages.length, `${path}: wrong number of hreflang links`);
    for (const language of languages) {
      const target = language === "x-default" ? defaultLocale : language;
      const hrefs = alternates
        .filter((tag) => attr(tag, "rel") === "alternate" && attr(tag, "hreflang") === language)
        .map((tag) => attr(tag, "href"));
      const expected = `${canonicalLandingUrl}${alternate(target)}`;
      assert.deepEqual(hrefs, [expected], `${path}: wrong hreflang for ${language}`);
    }
    if (comparison && languages.length) {
      assert.equal(attr(tags(html, "article")[0], "lang"), code, path + ": wrong article language");
      assert(tags(homeHtml, "a").some(tag =>
        attr(tag, "href") === appBase + path.slice(1) &&
        attr(tag, "class")?.includes("comparison-table__product-link")
      ), path + ": not linked from the homepage comparison table");
    }
    if (comparison) {
      assert(tags(html, "table").length, path + ": comparison table missing");
      const article = html.split("<article")[1]?.split("</article>")[0] ?? "";
      const primarySources = {
        "/agent-teams-vs-grok-build": "https://docs.grok.com/",
        "/agent-teams-vs-gas-town": "https://github.com/gastownhall/gastown",
        "/agent-teams-vs-paperclip": "https://docs.paperclip.ing/",
        "/agent-teams-vs-openrig": "https://github.com/mvschwarz/openrig",
        "/agent-teams-vs-vibe-kanban": "https://www.vibekanban.com/",
        "/agent-teams-vs-claude-code-agent-teams": "https://code.claude.com/",
      };
      const primary = Object.entries(primarySources).find(([route]) => route === sourcePath)?.[1];
      assert(primary && tags(article, "a").some(tag => attr(tag, "href")?.startsWith(primary)), path + ": missing primary source");
    }
    const schema = structuredData(html);
    assert.deepEqual(
      schema.map((item) => item?.["@type"]).sort(),
      ["FAQPage", "Organization", "WebPage", "WebSite"],
      `${path}: wrong structured data`
    );
    for (const type of ["WebPage", "FAQPage"]) {
      const item = schema.find((entry) => entry["@type"] === type);
      assert.equal(item.inLanguage, locale.iso, `${path}: wrong ${type} language`);
    }
    assert(sitemap.includes(`<loc>${url}</loc>`), `${path}: missing from sitemap`);
    if (code === defaultLocale) {
      assert(landingLlms.includes(`${landingUrl}${path} `), `${path}: missing from llms.txt`);
    }
    assert(homeLinks.has(`${appBase}${path.slice(1)}`), `${path}: not linked from the localized home page`);
    // Guide links to the docs must resolve on the embedded docs mirror.
    for (const href of tags(html, "a").map((tag) => attr(tag, "href"))) {
      if (!href?.startsWith(docsBase)) continue;
      const file = join(docsDir, href.slice(docsBase.length));
      assert(
        [`${file}.html`, join(file, "index.html")].some((candidate) => existsSync(candidate)),
        `${path}: broken docs link ${href}`
      );
    }
  }
}

function docsRouteFromHtml(filename: string): string {
  return filename.replace(/(^|\/)index\.html$/, "$1").replace(/\.html$/, "");
}

// Verify the URL algorithm independently for both production deployment shapes.
for (const host of ["https://docs.agentteams.live/", "https://example.github.io/agent-teams-ai/docs/"]) {
  assert.equal(new URL(docsRouteFromHtml("index.html"), host).href, host);
  assert.equal(new URL(docsRouteFromHtml("developers/index.html"), host).href, `${host}developers/`);
  assert.equal(new URL(docsRouteFromHtml("ru/guide/quickstart.html"), host).href, `${host}ru/guide/quickstart`);
}

const sourcePaths = filesWithExtension(docsSourceDir, ".md");
assert(sourcePaths.length > 5, "Expected nonempty VitePress docs Markdown source");
const generatedPages = new Set<string>();

const docsLanguages: Record<string, [string, string]> = {
  en: ["en-US", "en_US"],
  ru: ["ru-RU", "ru_RU"],
  zh: ["zh-Hans", "zh_CN"],
  es: ["es-ES", "es_ES"],
  ja: ["ja-JP", "ja_JP"],
  fr: ["fr-FR", "fr_FR"],
  de: ["de-DE", "de_DE"]
};

let checked = 0;
for (const source of sourcePaths) {
  const name = relative(docsSourceDir, source).replaceAll("\\", "/").replace(/\.md$/, ".html");
  const file = join(docsDir, name);
  assert(existsSync(file), `Missing generated VitePress page: ${name}`);
  generatedPages.add(name);
  const expected = new URL(docsRouteFromHtml(name), canonicalDocsUrl).href;
  const html = read(file).split("</head>")[0];
  const locale = docsLanguages[name.split("/")[0]] ? name.split("/")[0] : "en";
  const [language, ogLocale] = docsLanguages[locale];
  const title = pageTitle(html, name);
  const description = metadata(html, "description", name);
  verifySocial(html, name, title, description, ogLocale);
  // Compare against authored YAML so article-specific copy cannot silently be
  // replaced by a marketing fallback, even when all social tags agree with it.
  const frontmatter = read(source).match(/^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
  const authoredDescription = frontmatter ? parseYaml(frontmatter)?.description : undefined;
  if (typeof authoredDescription === "string") {
    assert.equal(description, authoredDescription, `${name}: authored description replaced`);
  }
  const webpages = structuredData(html).filter((item) => item?.["@type"] === "WebPage");
  assert.equal(webpages.length, 1, `${name}: expected one WebPage schema`);
  assert.equal(webpages[0].description, description, `${name}: wrong schema description`);
  assert.equal(webpages[0].name, title, `${name}: wrong schema title`);
  assert.equal(webpages[0].inLanguage, language, `${name}: wrong schema language`);
  const canonical = tags(html, "link").filter((tag) => attr(tag, "rel") === "canonical");
  const ogUrl = tags(html, "meta").filter((tag) => attr(tag, "property") === "og:url");
  assert.equal(canonical.length, 1, `${name}: expected one canonical link`);
  if (ogUrl.length !== 1) {
    const headMeta = tags(html, "meta").filter((tag) => /og:|url|description/.test(tag));
    console.error(`${name}: candidate metadata: ${JSON.stringify(headMeta.slice(0, 12))}`);
    console.error(`${name}: raw og:url present: ${html.includes("og:url")}`);
    console.error(`${name}: canonical: ${JSON.stringify(canonical)}`);
  }
  assert.equal(ogUrl.length, 1, `${name}: expected one og:url`);
  assert.equal(attr(canonical[0], "href"), expected, `${name}: wrong canonical`);
  assert.equal(attr(ogUrl[0], "content"), expected, `${name}: wrong og:url`);
  checked++;
}

// Check rendered anchors, including language menus, on standalone and mirror deployments.
const renderedDocsRoot = new URL(docsBase, docsUrl);
const docsRoots = [renderedDocsRoot, new URL(docsUrl)]
  .sort((a, b) => b.pathname.length - a.pathname.length);
let checkedLinks = 0;
for (const name of generatedPages) {
  const pageUrl = new URL(docsRouteFromHtml(name), renderedDocsRoot);
  for (const anchor of tags(read(join(docsDir, name)), "a")) {
    const href = attr(anchor, "href");
    if (!href) continue;
    const target = new URL(href.replaceAll("&amp;", "&"), pageUrl);
    const root = docsRoots.find((candidate) => target.origin === candidate.origin && target.pathname.startsWith(candidate.pathname));
    // Landing download links and external sites are outside the docs output.
    if (!root) continue;
    const path = decodeURIComponent(target.pathname.slice(root.pathname.length));
    const file = join(docsDir, path);
    assert(
      [file, `${file}.html`, join(file, "index.html")].some((candidate) => existsSync(candidate) && statSync(candidate).isFile()),
      `${name}: broken docs link ${href}`
    );
    checkedLinks++;
  }
}

const docsRobots = read(join(docsDir, "robots.txt"));
assert.match(docsRobots, /^User-agent: \*$/m, "Docs robots.txt must address all crawlers");
assert.match(docsRobots, /^Allow: \/$/m, "Docs robots.txt must allow crawling");
assert(docsRobots.includes(`Sitemap: ${docsUrl}sitemap.xml`), "Docs robots.txt has the wrong sitemap URL");

// Raw HTML in Markdown is also compiled into JS for client-side navigation.
for (const file of filesWithExtension(join(docsDir, "assets"), ".js")) {
  assert.doesNotMatch(
    read(file),
    /href=\\?["']\/(?:[a-z]{2}\/)?download\/?\\?["']/i,
    `${relative(docsDir, file)}: client navigation contains a docs-host download link`
  );
}

let checkedLandingPages = 0;
for (const file of filesWithExtension(outDir, ".html")) {
  if (relative(outDir, file).replaceAll("\\", "/").startsWith("docs/")) continue;
  const html = read(file).replaceAll("\\/", "/").replaceAll("\\u002F", "/");
  assert.doesNotMatch(
    html,
    /\/(?:home|Users)\/[^/\s"<>]+\/|\/opt\/render\/project\/|\/(?:private\/)?tmp\/|[A-Z]:[\\/](?:Users|builds)[\\/]/i,
    `${relative(outDir, file)}: leaked absolute build-machine path`
  );
  checkedLandingPages++;
}
assert(checkedLandingPages > 0, "Expected generated landing HTML");

// Critical pages must exist in the generated docs, not merely as Markdown.
for (const page of [
  "index.html",
  "developers/index.html",
  "guide/installation.html",
  "guide/connect-external-agent.html",
  "ru/guide/installation.html"
]) {
  assert(generatedPages.has(page), `Missing authored docs page: ${page}`);
}

const guide = read(join(docsDir, "guide/connect-external-agent.html"));
assert(guide.includes("app_get_connection_info"), "External agent guide must explain app identity verification");
assert(guide.includes("Cloud-only agent"), "External agent guide must disclose local-only access");

const llms = read(join(outDir, "llms.txt"));
assert(llms.includes(`${docsUrl}guide/connect-external-agent`), "Landing llms.txt lacks external-agent instructions");
assert(llms.includes("auth.md"), "Landing llms.txt lacks authentication guidance");
assert(read(join(docsDir, "llms.txt")).trim().length > 30, "Docs llms.txt is missing or empty");
const auth = read(join(outDir, "auth.md"));
assert(auth.includes("No Agent Teams account"), "Auth guidance must explain account-free installation");
assert(auth.includes("local"), "Auth guidance must describe the local integration");

const home = read(join(outDir, "index.html"));
const schemaEntries = structuredData(home);
const software = schemaEntries.find((item) => item?.["@type"] === "SoftwareApplication");
assert(software, "SSR homepage must publish SoftwareApplication JSON-LD");
assert.equal(String(software.offers?.price), "0", "Agent Teams app must advertise free pricing");
assert.equal(software.offers?.priceCurrency, "USD");
assert(software.softwareVersion !== "latest", "Do not publish a fake software version");

console.log(
  `Agent discovery SSG E2E passed: ${landingChecked} localized landing pages, ${guideTitles.size} guides, ${checked} docs HTML pages, ${checkedLinks} docs links, ${checkedLandingPages} landing pages, robots, llms, auth and product JSON-LD`
);
