# Meta Muse Code and OpenAI Dots comparison, 2026-12-27

This update supplements the [November 6 comparison](desktop-comparison-2026-11-06.md). It uses published vendor documentation and does not report a hands-on test or a benchmark. Capability availability can depend on plan, platform, rollout and configuration. Lack of documentation in the reviewed sources does not prove a feature cannot exist.

## Meta Muse Code

[Meta Muse Code](https://dev.meta.ai/docs/muse-code) is a coding agent for terminal and CI workflows. Its documented permissions, approvals and OS sandbox are relevant to human control. [Agent delegation](https://dev.meta.ai/docs/muse-code/extending) supports a lead and child agents, configurable limits and optional isolated Git worktrees. [Agent configuration](https://dev.meta.ai/docs/muse-code/agents) describes per-agent model selection and warns that model fallback can occur, so exports should be checked when the exact model matters.

The reviewed documentation describes session and event logs. It does not establish an Agent Teams-style visual team Kanban, task-level hunk review, or organization map. Do not treat a terminal workflow as proof of a graphical application or make claims about Windows support based on macOS/Linux instructions.

## OpenAI Dots

[OpenAI Dots](https://openai.com/index/introducing-dots/) describes a persistent personal agent with a cloud computer, browser, connected applications, memory and background work. It can delegate work. [Local access](https://help-lb.openai.com/en/articles/20001530-getting-started-with-your-dot) describes working with local files and Codex tasks. [Dots for business](https://openai.com/business/dots/) documents administrative controls, integrations and approvals. Specialist dots are described as a preview, not universal availability.

The reviewed sources do not establish an equivalent visual multi-team graph, cross-team task routing, Kanban board or Git worktree interface. Agent Teams emphasizes teams with explicit task ownership, messages and human review. Dots emphasizes a persistent personal agent and its connected tools. Verify specific availability and pricing with each vendor before choosing a product.
