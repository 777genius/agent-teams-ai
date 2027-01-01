# User Attention Inbox

Reusable human attention projection with desktop clarification answers; the UI
uses the shared API abstraction.
See [feature standard](../../../docs/FEATURE_ARCHITECTURE_STANDARD.md) and
[implementation plan](../../../docs/plans/2026-11-23-user-attention-inbox-mvp.md).

- `core/domain`: pure task and message policy. Existing tasks, normalized feed and read-state remain authoritative.
- `main`: bounded source-backed aggregation; the facade serves IPC and HTTP reads, and validated desktop answer writes.
- `preload`: IPC transport only.
- `renderer`: shared subscription, view model, compact and full presentations.

Read storage is shared with Messenger and scoped by context and effective local root.
The default local workspace retains its legacy keys; historical unscoped keys
are not copied into custom roots or remote contexts. Read observation waits for
root resolution, so an early visible row is not incorrectly marked as handled.

HTTP clients distinguish an absent Attention route (404) from temporary read
failures. Standalone servers without team services do not show or repeatedly
refresh Attention; the desktop HTTP server uses the same feature facade as IPC.

The full Inbox view combines its text search with client-only filters for item kind,
team, conversation scope and task waiting duration. The renderer uses one pure filter
policy without changing the underlying model, its oldest-waiting-task/newest-chat
order, or Dashboard compact presentation. Unknown legacy task timestamps are
not assigned a fabricated age. Dialog edits apply only on confirmation.

Structured clarification answers are a deliberate desktop-only capability in this
slice. The IPC save API validates task identity, workspace context, request ID and
revision. HTTP snapshots omit question sets, and HTTP clients open task details
instead of offering the answer dialog.

The dialog loads current questions before opening and preserves drafts after a
failed save. Edited answers can be saved in batches; partial answers persist in
the authoritative task file across app restarts. Every required answer must be
present before the request closes. Completion writes one durable user comment
and hands the answers to the team lead through the existing notification journal;
retries do not append duplicate comments. A conflicting save refreshes Attention,
and reopening fetches the latest request and saved answers.

There is no second database or new filesystem watcher. Focused coverage lives in
`test/features/user-attention/renderer/useClarificationAnswers.test.tsx`,
`test/features/user-attention/renderer/ClarificationQuestionsDialog.test.tsx`, and
`agent-teams-controller/test/clarificationHandoff.test.js`.

## Possible UI follow-up

- [ ] Consider unifying the clarification question UI with the existing
  `AskUserQuestion` tool approval sheet by extracting shared question and option
  presentation. Keep their different submission and lifecycle behavior intact.
  Consider presenting a custom answer as a radio option for single-select
  questions and a checkbox option for multi-select questions, preserving draft
  text when switching choices. Retain navigation between multiple questions,
  partial saves, agent resolutions, and accessible keyboard interaction.
