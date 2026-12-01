import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";

import type { ParsedMessage } from "@main/types/messages";
import { getPricing } from "@shared/utils/pricing";

import {
  collectBranchActivity,
  collectWorktreeActivity,
} from "../../../src/features/pr-monitor/main/adapters/output/branchActivity";
import {
  redactSessionPreview,
  summarizeSessionMessages,
} from "../../../src/features/pr-monitor/main/adapters/output/sessionActivity";

const now = Date.parse("2026-11-30T12:00:00Z");
const root = path.resolve("registered-worktree");

function event(minute: number, branch: string, cwd = root) {
  return { id: String(minute), at: now - minute * 60_000, branch, cwd };
}

function assistantMessage(input: {
  id: string;
  minute: number;
  branch: string;
  cwd: string;
  text: string;
  usage?: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens: number;
    cache_creation_input_tokens: number;
  };
}): ParsedMessage {
  return {
    uuid: input.id,
    parentUuid: null,
    type: "assistant",
    timestamp: new Date(now - input.minute * 60_000),
    content: [{ type: "text", text: input.text }],
    isSidechain: false,
    isMeta: false,
    isSynthetic: false,
    isReplay: false,
    isCompactSummary: false,
    toolCalls: [],
    toolResults: [],
    cwd: input.cwd,
    gitBranch: input.branch,
    model: "claude-3-5-sonnet-20241022",
    ...(input.usage ? { usage: input.usage } : {}),
  } as unknown as ParsedMessage;
}

await test("branch activity is bounded to the registered worktree and split at branch switches", () => {
  const events = [
    event(50, "topic"),
    event(49, "topic"),
    event(48, "other"),
    event(47, "topic"),
    event(46, "topic", path.resolve("other-worktree")),
    event(20 * 60, "topic"),
  ];
  assert.deepEqual(collectBranchActivity(events, root, "topic", now), [
    [new Date(now - 50 * 60_000).toISOString(), new Date(now - 49 * 60_000).toISOString()],
    [new Date(now - 47 * 60_000).toISOString(), new Date(now - 47 * 60_000).toISOString()],
  ]);
});

await test("overall worktree activity includes nested folders and visits to other branches", () => {
  const events = [
    event(10, "feature/one", path.join(root, "src")),
    event(9, "feature/two", path.join(root, "tests")),
    event(8, "feature/one", path.join(root, "src")),
    event(7, "outside", path.resolve("other-worktree")),
  ];
  assert.deepEqual(collectWorktreeActivity(events, root, now), [
    [new Date(now - 10 * 60_000).toISOString(), new Date(now - 8 * 60_000).toISOString()],
  ]);
  assert.equal(collectBranchActivity(events, root, "feature/one", now).length, 2);
});

await test("session previews redact credentials, provider keys and private-key blocks", () => {
  const raw = [
    "Deploy with ghp_abcdefghijklmnopqrstuvwxyz1234567890",
    "OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz123456",
    "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature",
    "https://user:password@example.test/path",
    "-----BEGIN PRIVATE KEY-----secret-material-----END PRIVATE KEY-----",
  ].join(" ");
  const preview = redactSessionPreview(raw);
  assert.match(preview, /\\[redacted\\]/);
  assert.doesNotMatch(preview, /ghp_abcdefghijklmnopqrstuvwxyz|sk-proj-abcdefghijklmnopqrstuvwxyz|password@example|secret-material|eyJhbGci/);
  assert.ok(preview.length <= 280);
});

await test("session summary exposes bounded metadata without absolute paths or raw secrets", () => {
  const secret = "ghp_abcdefghijklmnopqrstuvwxyz1234567890";
  const messages = [
    assistantMessage({
      id: "assistant-1",
      minute: 10,
      branch: "feature/one",
      cwd: root,
      text: "Inspect the release and update the project board.",
      usage: {
        input_tokens: 1000,
        output_tokens: 100,
        cache_read_input_tokens: 200,
        cache_creation_input_tokens: 50,
      },
    }),
    assistantMessage({
      id: "assistant-2",
      minute: 5,
      branch: "feature/two",
      cwd: path.join(root, "src"),
      text: `The temporary credential is ${secret}; OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz123456`,
    }),
  ];
  const summary = summarizeSessionMessages(
    messages,
    root,
    path.join(path.sep, "home", "test", ".claude", "projects", "project", "session.jsonl"),
    "feature/one",
    now,
  );
  assert.ok(summary);
  assert.equal(summary.tool, "claude-code");
  assert.equal(summary.title, "Inspect the release and update the project board.");
  assert.equal(summary.folder, "src");
  assert.equal(summary.branch, "feature/two");
  assert.equal(summary.model, "claude-3-5-sonnet-20241022");
  assert.equal(summary.tokens, 1350);
  assert.ok(summary.activity.length > 0);
  assert.deepEqual(Object.keys(summary.branchActivity).sort(), ["feature/one", "feature/two"]);
  assert.equal(summary.recent.length, 2);
  assert.ok(summary.lastWords?.text.includes("[redacted]"));
  assert.ok(!summary.lastWords?.text.includes(secret));
  assert.ok(summary.recent.every((message) => !message.text.includes(secret)));
  assert.ok(summary.folder.length > 0);
  assert.ok(summary.costUsd === null || (Number.isFinite(summary.costUsd) && summary.costUsd >= 0));
  assert.ok(summary.contextPct === null || (summary.contextPct >= 0 && summary.contextPct <= 100));
  assert.ok(["running", "idle", "waiting", "unknown"].includes(summary.state));
  assert.ok(["talking", "tool", "waiting", null].includes(summary.activityState));
  assert.ok(getPricing("claude-3-5-sonnet-20241022") === null || summary.costUsd !== null);
});
