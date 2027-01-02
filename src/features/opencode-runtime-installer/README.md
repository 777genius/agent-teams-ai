# OpenCode managed installation

This process-limited slice owns generation selection and the native npm package
boundary. The legacy installer coordinates download, atomic activation, status and
resolver invalidation through the public main entrypoint. V2 CLI releases stay in
the supported stable range; their execution engine comes from the pinned runtime
qualification contract. Native metadata stays beside bin/.
The existing IPC/preload/store transports accept an optional generation choice.
Focused tests cover package identity, archive safety and managed activation.

Fresh installs select V1 by default, including platforms with qualified V2 support.
A first-time implicit V1 install and explicit V1 updates resolve the latest supported
stable release within that generation. Captured Host V2 acquisition and updates
also resolve the latest stable CLI within the Host qualification contract. If the global npm `latest` tag
moves outside that range or its native platform package is unavailable, a root
registry snapshot and at most one snapshot per platform package select the highest
compatible, installable release. The selected exact version is retained through native package lookup and
download; update discovery verifies the same platform package availability.
Package identity and sha512 transport integrity are verified before activation.
Existing V1/V2 installs remain in their selected generation on update; explicit
V2 requests and support-only repair are preserved. The dashboard does not promote
V2 during first-time installation.

Bundled legacy V2 acquisition and update discovery use the exact native CLI from
the bundled runtime qualification. Main captures this policy from the original
runtime owner; renderer options cannot select it. The legacy runtime retains its
256 MiB native acquisition bound. A previously installed CLI exceeding that bound
is reported as incompatible for legacy use, with its selected path, version,
manifest and bytes preserved. Captured Host selection retains its existing
verification and publication contract independently.

External V2 support keeps these resources distinct:

| Resource        | Selection and custody                                                                                                  |
| --------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Native CLI      | Discovery measures the installed CLI and selects the supported generation. V1 executes that CLI.                       |
| V2 engine graph | The optional support archive built by `packages/opencode-v2-engine` pins the complete graph manifest and delivery.     |
| V2 executor     | The support installer captures a separate Bun executable whose bytes match the same platform's qualified base runtime. |

Normal V2 Host startup uses the verified executor to run the embedded JavaScript
engine. No ambient Bun or legacy runtime launcher participates in this selection.
The existing Install transport with `supportOnly: true` acquires both the graph
and executor; native Update retains its existing intent. Executor archives come
from the official Bun release, with archive and binary digests in `opencode-v2.lock.json`.
The required version comes from the existing platform support descriptor. Updating
those pins requires matching the official binary to the checksum-verified base archive.

Each delivery publishes an immutable UUID instance before updating its location
receipt. Running owners retain their original paths. Status checks graph metadata
and helper availability plus complete executor bytes; source capture and repair
also verify every graph file. Missing or corrupt support stays unavailable, and
repair preserves the selected native CLI and credentials. An absent external
descriptor retains the old bundled runtime mode; malformed or incomplete new
metadata fails closed. Focused coverage is in
`test/features/opencode-runtime-installer/v2Support.test.ts` and the existing
installer, quick-connect, environment, and packaged-runtime suites.

When the desktop Host is selected, the existing Install and Refresh actions use
`CapturedOpenCodeRuntimeInstaller`. Native acquisition is followed by publication
through the original private source grant. The Host retains the exact candidate
in its existing command receipt and verifies native identity before new launches
can capture it. A restarted installer recovers that original receipt before a new
acquisition; an unknown native outcome never starts a replacement check.
CLI version, engine version and source revision are distinct status fields.
Running captures keep their original selection. This route retains the selected
V1/V2 generation; transitions and provider versions outside the Host qualification
contract fail explicitly.
