# Review flow

## Public renderer surfaces

- `@features/review-flow/renderer` exports the ReviewFlow UI components.
- `@features/review-flow/renderer/http` exports only `createReviewFlowHttpApi`.

The HTTP entrypoint is store-free. The application HTTP adapter imports it so
loading transport code does not initialize ReviewFlow UI, the application store,
or renderer telemetry. The existing factory keeps its browser-mode unavailable
result; Desktop owner routing remains in the original app API composition.

Both surfaces are explicit public entrypoints. Their implementation modules and
descendants of their `index.ts` files remain private under
`eslint.review-flow-boundaries.mts`.

## Public pure settings entry

`@features/review-flow/settings` exports the existing `parseReviewFlowSettings`
parser without application aliases or composition dependencies. Standalone NodeNext
consumers use the relative `settings.ts` entry. The parser and settings types remain
owned by this feature; its core and contracts implementation modules stay private.

See the [feature architecture standard](../../../docs/FEATURE_ARCHITECTURE_STANDARD.md).
