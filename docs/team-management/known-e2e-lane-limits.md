# Known E2E lane limits

- V2 source-selection Desktop lane takes about 17-20 minutes: real download and install of V2 plus 3-4 Electron epochs. The test ceiling is 1_500_000 ms and the job `timeout-minutes` is 45. The lane is not split into two jobs because Electron state does not carry over between jobs.
- Repair in that lane (reinstall plus the cold provider catalog refresh; the install flag spans both) takes more than 90 s on the runner, so its wait budget is 180 s.
- Stage 1 current-tuple process and packed qualification is unstable (about 2 of 3 runs green): the neighbor service can be killed during owner cleanup without its SIGTERM handler running, so the `closed` lifecycle event never appears. Rerun the failed job; revisit if it fails twice in three runs.
