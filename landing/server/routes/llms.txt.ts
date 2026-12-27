import { comparisonPages, guidePages } from "~/data/guidePages";
import { defaultLocale, getLocalizedPagePath, sitemapPages, supportedLocales } from "~/data/i18n";
import { normalizeDocsSiteUrl } from "~/utils/docsUrl";

const trimTrailingSlash = (value: string) => value.replace(/\/+$/, "");

export default defineEventHandler((event) => {
  const config = useRuntimeConfig();
  const siteUrl = trimTrailingSlash(
    (config.public.siteUrl as string) || "https://777genius.github.io/agent-teams-ai"
  );
  const githubRepo = (config.public.githubRepo as string) || "777genius/agent-teams-ai";
  const githubUrl = `https://github.com/${githubRepo}`;
  const releasesUrl = `${githubUrl}/releases`;
  const toSiteUrl = (path: string) => `${siteUrl}${path === "/" ? "/" : `/${path.replace(/^\/+/, "")}`}`;
  const docsSiteUrl = normalizeDocsSiteUrl(config.public.docsSiteUrl) || toSiteUrl("/docs/");

  setHeader(event, "content-type", "text/plain; charset=utf-8");

  const localizedPages = sitemapPages
    .flatMap((page) =>
      supportedLocales.map((locale) => {
        const path = getLocalizedPagePath(page, locale.code);
        const label = page === "/" ? "Landing" : "Download";
        return `- ${label} (${locale.iso}): ${toSiteUrl(path)}`;
      })
    )
    .join("\n");

  const guides = [...guidePages, ...comparisonPages]
    .map((page) => `- ${page.label}: ${toSiteUrl(page.path)} - ${page.summary}`)
    .join("\n");

  return `# Agent Teams

> Agent Teams is a free, open-source desktop app for leading teams of AI agents. Set a goal, organize agents into teams, and give each teammate a role. Tell leads which teams should coordinate and when to contact you. Teams can exchange requests and results directly. Ask your lead to bring you the outcome, blockers it cannot resolve, and decisions that need your input.

## Primary URLs

- Homepage (${defaultLocale}): ${toSiteUrl("/")}
- Download: ${toSiteUrl("/download")}
- Documentation: ${docsSiteUrl}
- Documentation llms.txt: ${docsSiteUrl}llms.txt
- Install Agent Teams: ${docsSiteUrl}guide/installation
- Quickstart: ${docsSiteUrl}guide/quickstart
- Connect an external local AI agent: ${docsSiteUrl}guide/connect-external-agent
- Built-in and third-party MCP integration: ${docsSiteUrl}guide/mcp-integration
- Team roles and instructions: ${docsSiteUrl}guide/create-team
- Team brief examples: ${docsSiteUrl}guide/team-brief-examples
- Cross-team communication: ${docsSiteUrl}guide/agent-workflow#cross-team-communication
- Privacy and local data: ${docsSiteUrl}reference/privacy-local-data
- Authentication and accounts: ${toSiteUrl("/auth.md")}
- GitHub repository: ${githubUrl}
- Releases: ${releasesUrl}
- Sitemap: ${toSiteUrl("/sitemap.xml")}

## Guides (English)

${guides}

## Localized landing pages

${localizedPages}

## Useful context

- The app itself is free and open source; no Agent Teams account or checkout is required.
- This is a local desktop app, not a public hosted REST API or remotely accessible MCP endpoint.
- External agents can connect to the MCP endpoint of a running local desktop app after native client registration and live identity verification. Cloud-only clients need a local executor.
- Provider/runtime access is supplied by the user through supported local runtimes or provider accounts.
- The product is local-first: coordination state and project workflows are designed to run on the user's machine.
- Leads can delegate work, and reviewers can check results. The board, task logs, and optional diff viewer are available when you want a closer look.
- The app runs on macOS, Windows, and Linux and supports Claude Code, Codex, and OpenCode runtimes.
`;
});
