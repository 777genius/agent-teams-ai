# Independent native payment boundary review

Reviewer: Desktop implementation lane, independent of the payment implementation owner. Review date: 2026-12-06. GetTok base commit: `3cf5b613627c5e5ee793dd2871d2bd559d656252`. The reviewed candidate is uncommitted; the content hashes below identify this source snapshot. Recheck changed files against the eventual candidate SHA before closing a review round.

This is source review and inspection of existing test assertions. It is not a GitHub approval, a claim that this reviewer executed the payment suites, or a replacement for the joined release gate.

## R4 — Payment intent and correlation

**Falsifying scenario:** the checkout response is lost, the configured offer changes, and the buyer retries from another portal session. A second external purchase or a grant based on replacement terms would violate the boundary.

The inspected native coordinator persists the payer-owned purchase and complete commercial snapshot before calling the SDK host. Its unknown state is committed before external dispatch. Repeated request keys return the original purchase and reject another offer identity. The repository locks the payer and refuses another live recurring purchase or an overlapping still-paid grant. Exact charge values remain decimal minor-unit strings until PostgreSQL numeric conversion.

The private host verifies the configured application, canonical payment account and environment. Its recovery path resolves an existing SDK request before today's catalog, compares the original offer, and returns the original SDK operation. A transport failure remains unknown. Browser recovery receives the owner's original request key, with exact decimal-string order identity, and cannot change payer, price or paid boundaries. The response URL itself cannot activate an allowance.

No additional blocking defect was identified in this inspected R4 source. The installed SDK/Go qualification now passes original request idempotency, exact intent correlation and one external provider mutation. The ordinary authenticated portal and joined Desktop flow still require their own execution. Immutable external price references and the exact inclusive-price USD profile remain deployment qualification requirements; this review does not qualify arbitrary discounts, taxes, proration or another payment provider.

## R5 — Durable inbox and finalization

**Falsifying scenario:** commit succeeds but its ACK is lost, the same message is replayed with different bytes, or one financial owner is restored behind a completed external effect. A duplicate allowance, overwritten original evidence, or premature resume would violate custody.

The receiver verifies the detached digest of bounded original bytes and the configured producer/scope. Original receipt insertion, paid-cycle identity, order completion and native grant creation share one SQL transaction. The ACK includes the exact original message and digest only after commit. Repeated exact receipts verify that their associated financial effect still exists; an incomplete restore is retained as a restore gap rather than acknowledged as complete. Conflicting bytes and correlation remain separately retained, put the affected original grant on hold, and return an error. Financial identity excludes application aliases and SDK storage namespaces, so a republished transaction cannot create another benefit.

The installed host retains SDK worker ownership of delivery and unknown mutation reconciliation. Shutdown drains the workers and payment owner independently before the database pool can be closed. Restore qualification uses an explicit external fence and the SDK's public recovery APIs.

**Verification finding closed at this boundary:** the latest inspected `native-service-qualification.log` passes the actual SDK/Go test after the complete disposable producer database is recreated and restored. Source assertions prove commit-before-lost-ACK redelivery, full native-owner rollback followed by exact public recovery/backfill, one restored allowance/order, unchanged original checkpoints, one provider mutation, and a still-fenced producer-owner rollback with surviving native effects. The earlier inherited pg-boss constraint failure was a fixture failure; it was not counted as a pass. This logical restore test does not qualify live Paddle, infrastructure PITR or HA.

## R6 — Calendar periods and recurring lifecycle

**Falsifying scenario:** February receives a 30-day grant; an active subscription observation or failed renewal creates quota; an old active observation reverses a later cancellation; or cancellation removes already-paid allowance.

Paid grants use the provider's retained line start and end instants directly and set the paid window anchor to that original start. The code does not replace a paid interval with a fixed month duration. Initial and renewal transactions retain separate orders. Renewal evidence arriving before the original binding remains held and can be replayed through the same durable receiver. Exact scope, buyer, SDK intent/binding, subscription, offer, currency, quantity and collected amount must match the native purchase.

Lifecycle observations update collection state only. They cannot create a grant. Provider timestamps and publication revisions reject stale or conflicting status. Cancellation changes future collection state and leaves paid grants and incurred usage in place. A later transaction still needs its own successful-payment evidence.

**Verification finding closed at this boundary:** the updated actual receiver/SQL tests pass February 28-day, leap-February 29-day, April 30-day and January 31-day receipts, comparing exact provider start/end instants and the monthly anchor. The past-due case retains the sole paid grant/order and its already-used USD 3 against USD 10 allowance. Cancellation, late initial evidence, renewal replay and stale lifecycle ordering also pass. These nearest-boundary SQL fixtures initialize prior usage explicitly; the joined actual inference chain must independently prove settlement and usage without ledger edits.

## Review limits and next check

The Desktop author did not alter payment source or execute the payment suites. This reviewer read the successful owner log and the new assertions: eight PostgreSQL financial scenarios (including four calendar subcases), plus the actual installed SDK/Go restore scenario. The standalone service-bridge Go test intentionally reports skipped because the Node installed-service test starts that bridge; this skip is not counted as an independently passed scenario. Reviewed log SHA-256: `d65bdf1cdb3b65d13f194d77782ccaa083e86c19b25ce0869212948778dda3ad`. Root review must join this source review with normal code generation, canonical Go/frontend/SDK gates, actual OS secure storage and the Electron/OpenCode/browser/payment chain. None of the remaining gates is waived by this document.

## Reviewed source hashes

```json
{
  "backend/internal/payment/native_recurring.go": "3d61128ff83f32ea8d942f4e21df49767d0d20f67e6ba22e0f9c44082f7ce138",
  "backend/internal/payment/native_evidence.go": "cd39f4db4eb5955f75509a41dae52289dfadd96c15c77898ba2d0fb41c354782",
  "backend/internal/payment/native_lifecycle.go": "2815beb5effd107df5bd1104ffb316556e597875e65c91b5329ebe34c5de5c28",
  "backend/internal/payment/postgres/native_recurring.go": "6a006d93d8c3655165ed65f446db3025c8662efce1ee7632c294ffb050dbf6ff",
  "backend/internal/payment/postgres/native_evidence.go": "f1e565c4ff226f05d8f3a0f88f8f305410ae418e92dd4e815d2f875b1f278a85",
  "backend/internal/payment/postgres/native_lifecycle.go": "f166baf58cec60050957355d284e20cadd9bee3dece2d1aa6edd31b2950c5007",
  "backend/internal/payment/httpapi/native_payments.go": "0baf7b67296e81a9f73fcf386819bdeba63eb07c252fc4ffa154a30c15b10486",
  "backend/internal/payment/nativehost/client.go": "a2081b2e6f8e865d272ea098ee7a28acaf3fefc9fbfb117ec3eda339191b4fe0",
  "backend/migrations/325_gettok_native_paid_cycles.sql": "de308b9476b5fd43e49228a4cae6fdc7104f2217c5f8ad521a301e1a67e312fe",
  "integrations/payments-host/src/runtime.ts": "884f8150df7015b4bdea9ec05c57a91c8b0a8028f41d7c99d081a4a3c14f535c",
  "integrations/payments-host/src/http.ts": "f37455a24fb3d7fb053337839d9ae5bbe7768d1eee290d6f3bb79886142ccca7",
  "integrations/payments-host/src/transport.ts": "207ac26437cb6a35aeedaf1025f317b1d7f3be7caa526018aaf4360cf1abda02",
  "frontend/src/views/user/NativeSubscriptionPanel.vue": "4b6ea43581c640a4d49e14f6fdd6d6eb3fe0cfef2ff60c81df5b9150f14db283",
  "frontend/src/api/nativeSubscriptions.ts": "0bd9a8aee574658f5b2ef8e7c87d0832441367a7190a3b15b928f6b1ef79e6d7",
  "backend/internal/payment/postgres/native_evidence_integration_test.go": "a6da26704c1e851b34378710684aa9fd73a8c05fe04d3c9d2b1ec22fd3c4d1e5",
  "integrations/payments-host/src/test/service.integration.test.ts": "af1566b56e5030e1e24ff22849b81a3ba60f0ffacc062f9e851049ed10c22e3a"
}
```
