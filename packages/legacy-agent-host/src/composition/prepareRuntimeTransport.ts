import { isDeepStrictEqual } from 'node:util';
import { PreparedRuntimeTransport, withoutRuntimeTransportEnvironment } from '../management/runtimeTransport.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import { providerManagementProfileSchema } from '../management/profile.js';
import { observeManagementNamespace } from '../management/readLegacyManagementTarget.js';
import { captureOpenCodeManagementCoordinates } from './captureOpenCodeManagementCoordinates.js';
import type { RuntimeTransportMaterial, RuntimeTransportReference } from '../management/runtimeTransport.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { ProviderManagementOperationPorts } from './createProviderManagementMethods.js';

type Ports = Pick<ProviderManagementOperationPorts,
  'claude' | 'codex' | 'targets' | 'select' | 'assertCurrent' | 'admitTeamProbeProfile'>;
const held = (): never => { throw new ManagementCommandError('held'); };

/** The existing profile maps and target pending/ready slots own one immutable private attachment. */
export async function prepareRuntimeTransport(ports: Ports, input: {
  seed: ProviderManagementProfile;
  material: RuntimeTransportMaterial;
  identity: CapturedHostFingerprintIdentity;
  previous?: RuntimeTransportReference;
  original?: RuntimeTransportReference;
  assertPreparing(): void;
}): Promise<PreparedRuntimeTransport> {
  ports.assertCurrent();
  input.assertPreparing();
  const rawSeed = input.seed, identity = input.identity;
  const seed = structuredClone(rawSeed);
  const source = seed.provider === 'claude'
    ? ports.claude.observeSelection(seed.profileId, seed.configRevision, seed)
    : seed.provider === 'codex'
      ? ports.codex.observeSelection(seed.profileId, seed.configRevision, seed)
      : (() => {
          const selected = ports.select(seed.profileId, seed.configRevision);
          if (!isDeepStrictEqual(selected, seed)) return held();
          return observeManagementNamespace(selected,
            () => captureOpenCodeManagementCoordinates(selected), () => {
              ports.assertCurrent();
              if (ports.select(seed.profileId, seed.configRevision) !== selected) held();
            });
        })();
  const current = () => {
    ports.assertCurrent();
    source.assertCurrent();
    identity.assertCurrent();
    if (!isDeepStrictEqual(rawSeed, seed)) held();
    source.assertCurrent();
  };
  const preparing = () => { current(); input.assertPreparing(); current(); };
  const coordinates = { provider: seed.provider, profileId: seed.profileId, configRevision: seed.configRevision };
  const previous = input.original ?? input.previous;
  preparing();
  if (previous) {
    const retained = ports.targets.findRuntimeTransport(previous);
    if (retained) {
      retained.assertSeed(coordinates);
      if (retained.matchesMaterial(input.material, coordinates)) {
        preparing();
        return retained;
      }
      if (input.original) held();
    }
  }
  const value = await PreparedRuntimeTransport.prepare(input.material, coordinates, identity, current, preparing);
  preparing();
  if (input.original && !value.matches(input.original)) held();
  const id = `runtime-transport:${value.reference.fingerprint}`;
  const holder = providerManagementProfileSchema.parse({
    ...seed,
    profileId: id,
    configRevision: id,
    runtimeTransport: value.reference,
    environment: withoutRuntimeTransportEnvironment(seed.environment, input.material.platform),
  });
  ports.admitTeamProbeProfile(holder);
  const target = holder.provider === 'claude'
    ? await ports.claude.prepareTarget(holder, preparing, value)
    : holder.provider === 'codex'
      ? await ports.codex.prepareTarget(holder, preparing, value)
      : await ports.targets.prepare(holder,
          () => captureOpenCodeManagementCoordinates(holder), () => {
            ports.assertCurrent();
            if (!isDeepStrictEqual(ports.select(id, id), holder)) held();
          }, preparing, value);
  preparing();
  const retained = target.captureRuntimeTransport() ?? held();
  if (!retained.matchesPrepared(value)) held();
  retained.assertSeed(coordinates);
  preparing();
  return retained;
}
