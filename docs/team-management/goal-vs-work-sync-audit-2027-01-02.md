# Goal mode and Work Sync: deep audit (2027-01-02)

**Scope reviewed:** `fix/pr982-green-ci` (PR #1434 head `13d60708454`) stacked on
`feat/provider-migration-stage-1` (PR #982), which carries autonomous goal mode and the
Host-side Work Sync policy copy.

**Question answered:** how the two systems are built, whether they waste tokens, whether
they stop correctly, whether they conflict, whether tasks can sit idle, and what is
critical before production.

## Verdict

Both systems are technically careful and far from a toy implementation, but they answer
different questions and are at different maturity levels.

- **Work Sync** remains the team's "am I looking at the current agenda?" control loop. It
  is broad, event-driven, and well bounded, but its delivery gates and provider-specific
  stall paths still leak silent stalls.
- **Goal mode** is a bounded, receipt-based continuation machine for one explicit
  objective. Its stopping and acceptance contracts are excellent. Its weak spot is not
  safety but **dead ends**: an obligation that hits the recovery limit is parked with a
  free-text reason that neither the lead nor the UI can act on, and the concrete reason
  was not shown at all.
- The two do not literally fight (goal-bound inputs suppress ordinary Work Sync nudges),
  but they **duplicate the obligation logic** and only share the reporting/waits
  artifacts. That is the main maintenance risk.

## Scores (out of 10)

| Dimension | Work Sync | Goal mode |
| --- | ---: | ---: |
| Design and code organization | 8 | 9 |
| Reliability (behaves correctly in failure paths) | 7 | 6.5 |
| Task visibility / no-idle-progress | 8 | 6.5 |
| Token and cost efficiency | 7.5 | 6.5 |
| Stopping, bounds, safety | 8 | 9 |
| UX clarity | 6 | 6 (7 with the UI fix below) |
| Integration / conflict isolation | 8 | 7.5 |
| Test and verification depth | 8.5 | 7.5 |
| **Production readiness** | **7** | **6** |

## How the systems are built

### Work Sync (ordinary)

```mermaid
flowchart LR
  A[Team files: tasks, inbox, runtime events] --> B[MemberWorkSyncTeamChangeRouter]
  B --> C[MemberWorkSyncEventQueue]
  C --> D[MemberWorkSyncReconciler]
  D --> E[ActionableWorkAgenda + fingerprint]
  D --> F[MemberWorkSyncStatus / report token]
  D --> G[Nudge outbox planner]
  G --> H[Outbox + dispatcher + 60s scheduler]
  H --> I[Member inbox / runtime delivery]
  I --> J[Member turn settled / report]
  J --> D
```

- Source of truth for actionable items is
  [`ActionableWorkAgenda.ts`](../../packages/legacy-agent-host/src/work-sync/policy/core/domain/ActionableWorkAgenda.ts):
  owned pending/in-progress work, review cycles, lead clarification, broken dependencies.
- The state question is "does this member acknowledge the current agenda fingerprint?".
  Reports carry a fingerprint-bound lease; a new fingerprint invalidates it.
- Deliveries are gated twice: the outbox planner decides whether a nudge is allowed, and
  the dispatcher re-validates state (busy, cooldown, rate limit, fingerprint) before an
  inbox write.
- Triggers are event-driven (task/inbox/runtime changes, turn-settled hooks) with a
  bounded 60 s scheduler as the fallback
  ([`MemberWorkSyncNudgeDispatchScheduler.ts`](../../packages/legacy-agent-host/src/work-sync/scheduling/MemberWorkSyncNudgeDispatchScheduler.ts)).
- Renderer/main adapters own persistence; policy stays in a pure core.

### Goal mode (autonomous goal)

```mermaid
flowchart LR
  U[User: lead message + Continue until done] --> I[TeamGoals.prepare/intake]
  I --> O[Goal record on Team owner: revision, deadlineAt, attemptLimit, debits]
  O --> G[createGoalWorkSync reconcile]
  G --> P[GoalContinuationPolicy: obligation + evidence]
  P --> C[TeamGoals.continue: one charged message.send]
  C --> R[Runtime admission/claim -> debit]
  R --> T[Turn settles]
  T --> G
  T --> W[member_work_sync_report: wait/status only]
  P --> V[Lead goal_propose]
  V --> Q[Finalizing: quiescence + evidence fingerprint]
  Q --> A[Accepted -> publish original result]
```

- One small Team-owned objective record, no second scheduler/board/outbox. State lives in
  `state.json` (`autonomousGoal`) with immutable receipts for replay.
- `createGoalWorkSync` reconciles on the same Host pump and 60 s scheduler as Work Sync.
- Continuations are charged at durable admission (`TeamGoals.authorizeInput`), so retries
  and replays are free and stale automatic inputs cannot claim after Stop/deadline.
- Acceptance is a proposal plus quiescence check over settled goal-bound inputs and
  artifact evidence; the lead cannot accept its own running tool call.
- Known waits (`CI run at commit`, explicit supersession) are derived from accepted
  Work Sync report receipts; backoff is 5 / 15 / 30 minutes and horizon is capped by the
  goal deadline ([`GoalWaitPolicy.ts`](../../packages/legacy-agent-host/src/work-sync/policy/core/domain/GoalWaitPolicy.ts)).

### Do they conflict?

Mostly no, by construction:

- For goal-bound inputs, the Host disables the ordinary Work Sync outbox and native
  Work Sync message ports
  ([`createHostWorkSyncComposition.ts`](../../packages/legacy-agent-host/src/composition/createHostWorkSyncComposition.ts)):
  goal continuation is the only path that can create automatic inputs.
- `forceNudge` is rejected for goal mode; ordinary Work Sync keeps its own rules for
  human messages on the same team.
- The systems share *data* (Work Sync reports for waits, canonical task board, runtime
  records) but not *decisions*.

The cost of this separation is duplication: `GoalContinuationPolicy` re-derives
obligations from the agenda instead of consuming a shared "next action" decision. The
two can drift when agenda semantics change. A shared pure projection (agenda item -> goal
obligation) would remove that risk, but is not required to ship.

## Answers to the specific concerns

### 1. Will goal mode waste tokens?

It is bounded, but not cheap by default.

- Every automatic continuation is a full model turn and consumes one attempt. Defaults
  are 12 hours and 100 attempts, shared by the whole team. A busy leader can run out of
  budget, while a stuck loop can burn cost up to the cap.
- Bounds are real and conservative: attempts are debited once at admission, replays are
  free, recovery is limited to two attempts per obligation without new evidence, and
  waits are spaced 5/15/30 minutes and capped by the deadline.
- There is no per-token/per-dollar cap; only the attempt count and duration limit cost.
  The user can stop/extend, and the goal card shows used/limit attempts.
- A subtle cost risk: `progressEvidence` is limited to task attachments/comments and
  review history events, plus native artifact refs captured by the qualified change
  ledger. For a provider that cannot produce qualified native capture, a long productive
  task can exhaust the two recovery attempts on evidence silence — that saves tokens but
  can stop real work.

**Recommendation:** keep the conservative bound, lower the default attempt cap (for
example 40–60) or show usage/token attribution next to the counter; consider making
"new durable task comment/status change" an eligible evidence point.

### 2. Will it stop correctly?

Yes, better than Work Sync.

- Stop, Close, deadline, attempt exhaustion, and accepted publication are all covered.
- Deadline closes new claims and does not kill already-started work.
- Stop retains attempts/budget; Close waits for the original request to settle; runtime
  stop propagates into the goal.
- Acceptance is only through the lead's proposal after all goal-bound inputs settle and
  evidence matches. There is no "final chat text equals success" shortcut.
- Failed proposals do not loop forever: they count against recovery.

Weak stopping case: when an obligation exhausts recovery, the goal stays `active` with
an attention reason. It does not progress and does not auto-close. That is correct
safety, but see the dead-end below.

### 3. Will tasks idle? Do agents see them?

For **Work Sync**, mostly no:
- Every task mutation/assignment routes a reconcile to the affected member (or the whole
  team as fallback), and there is a 60 s fallback scan.
- The agenda includes unassigned/owned/review/broken-dependency/clarification items.
- Delivery re-validates busy/cooldown, so a member that is genuinely mid-turn is not
  interrupted; a stuck idle member is nudged after its accepted lease/fingerprint is
  stale.

Known leak: delivery gating in
[`MemberWorkSyncNudgeActivationPolicy.ts`](../../packages/legacy-agent-host/src/work-sync/policy/core/application/MemberWorkSyncNudgeActivationPolicy.ts)
still blocks a member's egress on the team-wide `report_rejection_rate_high` metric.
If a provider/contract mismatch generates rejected reports for the whole team, all
ordinary nudges for that team stop. Review pickup/targeted recovery should not be
suppressed by a team-wide metric.

For **goal mode**, the critical gap is:
- `selectObligation` counts an obligation as recovery after two no-evidence turns, then
  returns `attention`. `addLeadObligations` only wakes the lead for missing owners,
  deleted tasks, missing reviewers or cycles. A task owned by an existing teammate that
  exhausted its recovery is **not** surfaced to the lead.
- The reason text exists in owner state, but the goal UI mapped unknown reasons to
  "Check the team messages for details" — and those messages are never posted. In
  practice the user sees a generic attention state and cannot see which task is stuck or
  why (the raw detail is now shown by this PR's UI fix).
- The lead still has tools to inspect tasks, but nothing wakes it.

Result: a task can sit idle forever in an active goal until the user manually
intervenes. This is the #1 thing to fix after the UI detail.

### 4. How reliable are they?

- **Work Sync: 7/10.** Mature, event-driven, idempotent, large test surface. Main risks
  are provider/runtime stalls (issues #1442), the residual team-wide blocking metric,
  and the amount of provider-specific policy branching.
- **Goal mode: 6.5/10.** Excellent safety/stopping; the paths that are implemented are
  rigorously guarded. It is held back by (a) the recovery dead-end above, (b) the
  duplicated obligation derivation, (c) production qualification: the goal implementation
  doc still records unstarted native/desktop/genuine-provider canaries and open CI gates.
  It is **not yet production-ready** without those gates.

## Critical fixes (with size estimates)

| Priority | Fix | Where | Est. prod LOC | Est. test LOC |
| --- | --- | --- | ---: | ---: |
| P0 | Show the concrete goal attention/wait reason in the goal card instead of the generic "check team messages" text (implemented in this PR). | `autonomousGoalView.ts`, `ContinueUntilDoneControl.tsx` | ~14 | ~25 |
| P0 | Wake the lead when a required task's owner exhausts recovery or its obligation cannot advance. One lead obligation keyed by the stuck task and derived from other members' continuation history (implemented in this PR). | `GoalContinuationPolicy.ts`, `createGoalWorkSync.ts`, `goalContinuationCurrent.ts` | ~60–90 (shipped: ~45) | ~50–70 (shipped: ~45) |
| P0 | Never let the team-wide `report_rejection_rate_high` block targeted recovery or review pickup for individual members. | `MemberWorkSyncNudgeActivationPolicy.ts` | ~10–20 | ~20 |
| P1 | Add a user-visible "team message"/notification when goal attention is set, so the lead or user has an actual thread to read. | `TeamGoals.markAttention` + host notification | ~25–40 | ~20 |
| P1 | Reduce default `maxAttempts` (100 → 40–60) or display actual token usage per goal; document the attempt-per-full-turn cost in the composer. | `autonomousGoal.ts`, localization | ~5–10 | ~5 |
| P1 | Treat a new durable task comment / meaningful status transition as a progress evidence point for non-qualified providers (without counting pure toggles). | `goalCompletion.ts` / `readGoalProgressEvidence` path | ~25–40 | ~20 |
| P2 | Share the agenda→obligation projection between Work Sync and goal mode to remove drift. | policy core | ~80–120 | ~60 |

P0 items are estimates for a correct implementation with tests; the UI item is already
shipped in this stack.

## What this PR changed

- Added `GoalView.detail`, populated from the Host's free-text attention reason when it
  is not one of the fixed reason codes.
- The goal status card now renders that concrete detail instead of the misleading "Check
  the team messages for details" fallback.
- Added a bounded lead escalation: when a required task owned by an active teammate has
  two recovery continuations without fresh evidence, the lead receives an obligation
  (`lead:<goalId>:stuck:task:...`) to inspect, reassign, clarify or complete it. Claim
  validity reuses the same history so a stale escalation is never admitted.
- Added policy tests for lead selection, the two-retry bound and the completed-task
  transition.

Not changed here (tracked in the table above): Work Sync's remaining team-wide
`report_rejection_rate_high` gate, goal attention notifications, and the production
qualification gates recorded in `autonomous-goal-completion-implementation.md`.
