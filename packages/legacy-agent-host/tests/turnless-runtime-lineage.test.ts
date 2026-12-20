import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  MAX_TURNLESS_LINEAGE,
  turnlessRuntimeLineage,
} from '../dist/composition/turnlessRuntimeLineage.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { emptySession, historyDigest } from '../dist/runtime/sessionState.js';
import type {
  RuntimeBinding,
  RuntimeInput,
  RuntimeSessionRecord,
} from '../dist/runtime/contracts.js';

const binding = (generation: number, memberId = 'alice'): RuntimeBinding => ({
  backendId: 'TEST-backend',
  teamId: 'TEST-team',
  runId: 'TEST-run',
  memberId,
  generation: `generation-${generation}`,
});
const reference = (generation: number) => `cp1-${String(generation).padStart(64, '0')}`;

/** A released link that published `reference(generation)` and restored from the previous one. */
function link(generation: number, parent?: number): RuntimeSessionRecord {
  const record = emptySession(binding(generation), 'TEST-profile', 'TEST-host');
  record.phase = 'closed';
  record.custody = 'released';
  record.sealed = true;
  if (parent !== undefined)
    record.restoredFrom = { reference: reference(parent), sourceBinding: binding(parent) };
  return publish(record, reference(generation));
}
function publish(record: RuntimeSessionRecord, published: string): RuntimeSessionRecord {
  record.checkpoints = [
    ...(record.checkpoints ?? []),
    {
      checkpointId: `TEST-${published}`,
      fingerprint: 'TEST',
      hostIncarnation: 'TEST-host',
      status: 'published',
      reference: published,
      historyDigest: historyDigest(record),
      payloadDigest: 'TEST',
    },
  ];
  return record;
}
/** A chain 1 <- 2 <- ... <- length; returns the newest link and a reader over all of them. */
function chain(length: number, mutate?: (records: Map<string, RuntimeSessionRecord>) => void) {
  const records = new Map<string, RuntimeSessionRecord>();
  for (let generation = 1; generation <= length; generation++)
    records.set(
      runtimeDigest(binding(generation)),
      link(generation, generation === 1 ? undefined : generation - 1)
    );
  const attached = new Set<string>();
  mutate?.(records);
  return {
    attached,
    newest: records.get(runtimeDigest(binding(length)))!,
    read: (value: RuntimeBinding) => ({
      record: records.get(runtimeDigest(value)),
      attached: attached.has(runtimeDigest(value)),
    }),
    get: (generation: number) => records.get(runtimeDigest(binding(generation)))!,
  };
}
const prove = (c: ReturnType<typeof chain>, length: number) =>
  turnlessRuntimeLineage(c.newest, reference(length), c.read);

test('a released turnless restore chain is proved with every link, newest first', () => {
  const c = chain(3);
  assert.deepEqual(
    prove(c, 3)?.map((item) => item.reference),
    [reference(3), reference(2), reference(1)]
  );
});

const input = (phase: RuntimeInput['phase']) =>
  ({
    phase,
    intent: { inputId: 'TEST-input' },
    operationRef: 'TEST-op',
  }) as unknown as RuntimeInput;

const refusals: [string, (c: ReturnType<typeof chain>) => void][] = [
  [
    'an ancestor restore cycle',
    (c) => {
      c.get(1).restoredFrom = { reference: reference(3), sourceBinding: binding(3) };
    },
  ],
  [
    'an attached parent',
    (c) => {
      c.attached.add(runtimeDigest(binding(2)));
    },
  ],
  [
    'a missing parent record',
    (c) => {
      c.get(3).restoredFrom = { reference: reference(2), sourceBinding: binding(9) };
    },
  ],
  [
    'a parent of another member',
    (c) => {
      c.get(3).restoredFrom = { reference: reference(2), sourceBinding: binding(2, 'bob') };
    },
  ],
  [
    'an ancestor whose published history digest diverged',
    (c) => {
      c.get(2).checkpoints![0]!.historyDigest = 'f'.repeat(64);
    },
  ],
  [
    'an ancestor with two published checkpoints for one reference',
    (c) => {
      publish(c.get(2), reference(2));
    },
  ],
  [
    'an ancestor that never published the referenced checkpoint',
    (c) => {
      c.get(2).checkpoints![0]!.status = 'held';
    },
  ],
  [
    'an ancestor still owning custody',
    (c) => {
      c.get(1).custody = 'owned';
    },
  ],
  [
    'an ancestor with a conversation turn',
    (c) => {
      c.get(1).conversation = { sequence: 1 } as never;
    },
  ],
  ...(
    [
      'admitted',
      'claimed',
      'consumed',
      'terminal',
      'cancelled',
      'rejected',
      'not-sent',
      'unknown',
    ] as const
  ).map(
    (phase) =>
      [
        `an ancestor with a ${phase} input`,
        (c: ReturnType<typeof chain>) => {
          c.get(2).inputs.push(input(phase));
        },
      ] as [string, (c: ReturnType<typeof chain>) => void]
  ),
  [
    'the source itself with an input',
    (c) => {
      c.get(3).inputs.push(input('admitted'));
    },
  ],
];
for (const [name, mutate] of refusals)
  test(`turnless lineage is not proved for ${name}`, () => {
    const c = chain(3);
    mutate(c);
    assert.equal(prove(c, 3), undefined);
  });

test('turnless lineage is bounded: the limit passes, one more link is not proof', () => {
  assert.equal(
    prove(chain(MAX_TURNLESS_LINEAGE), MAX_TURNLESS_LINEAGE)?.length,
    MAX_TURNLESS_LINEAGE
  );
  assert.equal(prove(chain(MAX_TURNLESS_LINEAGE + 1), MAX_TURNLESS_LINEAGE + 1), undefined);
});
