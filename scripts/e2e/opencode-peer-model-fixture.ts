import assert from 'node:assert/strict';

import type { Decision, Json } from './group-chat-model-server.ts';

type Peer = 'alice' | 'bob';
type Kind = 'challenge' | 'ack' | 'seed-report';
export interface PeerCandidate {
  from: Peer;
  to: Peer;
  seedMessageId?: string;
}
export interface PeerAction {
  kind: Kind;
  from: Peer;
  to: Peer | 'user';
  nonce: string;
  text: string;
  completedToolResult: true;
  callId: string;
  messageId: string;
}

function record(value: unknown): Json | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : undefined;
}
function textOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(textOf).join('\n');
  const part = record(value);
  if (!part || part.type === 'tool_result' || part.type === 'tool_use') return '';
  return typeof part.text === 'string' ? part.text : textOf(part.content);
}
function promptText(value: unknown): string {
  return textOf(value).replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '');
}
function parse(value: string): Json | undefined {
  try {
    return record(JSON.parse(value));
  } catch {
    return undefined;
  }
}

function readCommand(value: string): { command: string; retryId?: string } | null {
  if (!/<\/?opencode_delivery_retry\b/.test(value)) return { command: value };
  const wrapper = /^<opencode_delivery_retry>([\s\S]*?)<\/opencode_delivery_retry>([\s\S]*)$/.exec(
    value
  );
  if (!wrapper || /<\/?opencode_delivery_retry\b/.test(wrapper[1]! + wrapper[2]!)) return null;
  const ids = [...wrapper[1]!.matchAll(/for inbound app messageId "([^"\n]+)"\./g)];
  const relays = [...wrapper[1]!.matchAll(/relayOfMessageId="([^"\n]*)"/g)];
  if (
    ids.length !== 1 ||
    !ids[0]![1]!.trim() ||
    [...wrapper[1]!.matchAll(/for inbound app messageId\b/g)].length !== 1 ||
    [...wrapper[1]!.matchAll(/relayOfMessageId=/g)].length !== relays.length ||
    relays.length > 1 ||
    relays.some((relay) => relay[1] !== ids[0]![1])
  )
    return null;
  return { command: wrapper[2]!.trim(), retryId: ids[0]![1]! };
}

function matchesCompleted(
  action: PeerAction | undefined,
  kind: Kind,
  nonce: string,
  from: Peer,
  to: Peer | 'user',
  text: string
): action is PeerAction {
  return (
    action?.completedToolResult === true &&
    action.kind === kind &&
    action.nonce === nonce &&
    action.from === from &&
    action.to === to &&
    action.text === text &&
    action.callId === 'call_' + nonce.replaceAll('-', '') + '_' + kind &&
    typeof action.messageId === 'string' &&
    action.messageId.trim() !== ''
  );
}

// Undefined means no result yet; null means a result was present but did not
// prove the exact effect. Never advance on a mere tool-result block or error.
function toolResult(messages: Json[], id: string, input: Json): string | null | undefined {
  const results = messages.flatMap((message) => {
    if (message.role === 'tool' && message.tool_call_id === id) return [message];
    return Array.isArray(message.content)
      ? message.content
          .map(record)
          .filter((part): part is Json => part?.type === 'tool_result' && part.tool_use_id === id)
      : [];
  });
  if (!results.length) return undefined;
  const result = results[0]!;
  if (results.length !== 1 || result.is_error === true || result.isError === true) return null;
  const payload = parse(textOf(result.content));
  const saved = record(payload?.message);
  if (
    !payload ||
    payload.isError === true ||
    payload.deliveredToInbox !== true ||
    typeof payload.messageId !== 'string' ||
    !payload.messageId.trim() ||
    saved?.messageId !== payload.messageId ||
    saved.from !== input.from ||
    saved.to !== input.to ||
    saved.text !== input.text ||
    (input.source !== undefined && saved.source !== input.source) ||
    (input.relayOfMessageId !== undefined && saved.relayOfMessageId !== input.relayOfMessageId)
  )
    return null;
  return payload.messageId;
}

/** Owns only the synthetic model decisions for the two TEST peer directions. */
export function createPeerModelFixture(options: {
  teamName: string;
  candidates: Map<string, PeerCandidate>;
  actions: Map<string, PeerAction>;
  seedReports: Map<string, PeerAction>;
  waitForChallengeReceipt?: boolean;
}): (body: Json) => Decision | undefined | Promise<Decision | undefined> {
  // This single TEST model instance sees every emitted ACK. A wrapped first
  // model observation is not a repeat of an ACK this fixture already issued.
  const issuedAcks = new Map<string, { active: string; relay: string }>();
  // Seed effects must also be emitted only once while their receipt is uncertain.
  const issuedSeedEffects = new Set<string>();
  const pendingChallengeReceipts = new Map<string, Set<() => void>>();
  const pendingAckReceipts = new Map<string, Set<() => void>>();
  const waitForChallengeReceipt = (nonce: string): Promise<void> =>
    new Promise((resolve) => {
      const waiters = pendingChallengeReceipts.get(nonce) ?? new Set<() => void>();
      waiters.add(resolve);
      pendingChallengeReceipts.set(nonce, waiters);
    });
  const notifyReceipt = (pending: Map<string, Set<() => void>>, nonce: string): void => {
    const waiters = pending.get(nonce);
    if (!waiters) return;
    pending.delete(nonce);
    for (const resolve of waiters) resolve();
  };
  const notifyChallengeReceipt = (nonce: string): void =>
    notifyReceipt(pendingChallengeReceipts, nonce);
  const notifyAckReceipt = (nonce: string): void => notifyReceipt(pendingAckReceipts, nonce);
  const waitForAckReceipt = (nonce: string): Promise<void> =>
    new Promise((resolve) => {
      const waiters = pendingAckReceipts.get(nonce) ?? new Set<() => void>();
      waiters.add(resolve);
      pendingAckReceipts.set(nonce, waiters);
    });
  return (body) => {
    const messages = (Array.isArray(body.messages) ? body.messages : [])
      .map(record)
      .filter((message): message is Json => message !== undefined);
    const userIndex = messages.findLastIndex(
      (message) => message.role === 'user' && promptText(message.content).trim() !== ''
    );
    if (userIndex < 0) return undefined;
    const active = promptText(messages[userIndex]!.content);
    const continuation = messages.slice(userIndex + 1);
    const inbound = [
      ...active.matchAll(
        /<opencode_inbound_app_message>([\s\S]*?)<\/opencode_inbound_app_message>/g
      ),
    ].at(-1);
    if (!inbound) return undefined;
    const header = active.slice(
      active.lastIndexOf('<opencode_app_message_delivery>', inbound.index),
      inbound.index
    );
    const envelope = [
      ...header.matchAll(
        /\{"teamName":"[^"\n]+","to":"[^"\n]+","from":"[^"\n]+","source":"runtime_delivery","relayOfMessageId":"[^"\n]+"\}/g
      ),
    ];
    const origin = envelope.length === 1 ? parse(envelope[0]![0]) : undefined;
    const raw = inbound[1]!.trim();
    const parsed = readCommand(raw);
    // These hints classify malformed peer retries for refusal only. They never
    // select a directive or authorize an effect from quoted or trailing text.
    const retryIds = [
      ...raw.matchAll(/(?:for inbound app messageId "|relayOfMessageId=")([^"\n]+)"/g),
    ].map((match) => match[1]);
    const peerRetry =
      /<\/?opencode_delivery_retry\b/.test(raw) &&
      (/(?:^|\n)(?:PEER_SEED|CHALLENGE|ACK):/.test(raw) ||
        [...options.candidates.values()].some(
          (candidate) =>
            candidate.seedMessageId !== undefined && retryIds.includes(candidate.seedMessageId)
        ) ||
        [...options.actions.values()].some((action) => retryIds.includes(action.messageId)));
    const malformed = (): Decision => ({
      id: 'rejected_retry',
      text: 'Unowned or unconfirmed peer directive',
    });
    if (!parsed) return peerRetry ? malformed() : undefined;
    const seed = /^PEER_SEED:(alice|bob):(alice|bob):([0-9a-f-]{36})$/.exec(parsed.command);
    const peer = /^(CHALLENGE|ACK):([0-9a-f-]{36})$/.exec(parsed.command);
    const retry = parsed.retryId;
    const captured =
      retry && parsed.command === ''
        ? [...options.candidates].filter(([, candidate]) => candidate.seedMessageId === retry)
        : [];
    const candidateNonce =
      seed?.[3] ?? peer?.[2] ?? (captured.length === 1 ? captured[0]![0] : undefined);
    if (!candidateNonce) return peerRetry ? malformed() : undefined;
    const nonce: string = candidateNonce;
    const candidateValue = options.candidates.get(nonce);
    const reject = (): Decision => ({
      id: 'rejected_' + nonce,
      text: 'Unowned or unconfirmed peer directive',
    });
    const done = (): Decision => ({ id: 'done_' + nonce, text: '' });
    if (!candidateValue || candidateValue.from === candidateValue.to) return reject();
    // Capture the validated candidate as a non-optional immutable reference for async receipt waiters.
    const candidate: PeerCandidate = candidateValue;
    const relay = origin?.relayOfMessageId;
    if (
      origin?.teamName !== options.teamName ||
      typeof relay !== 'string' ||
      !relay.trim() ||
      (retry !== undefined && retry !== relay)
    )
      return reject();
    const human = !!seed || (retry !== undefined && !peer);
    let firstSeedObservationOnRetry = false;
    const tool = (Array.isArray(body.tools) ? body.tools : [])
      .map(record)
      .map((row) => record(row?.function)?.name ?? row?.name)
      .find(
        (name): name is string =>
          typeof name === 'string' &&
          (name === 'message_send' || /(?:^|__|_)message_send$/.test(name))
      );
    assert(tool, 'Real OpenCode runtime did not expose message_send');
    function send(
      kind: Kind,
      from: Peer,
      to: Peer | 'user',
      message: string,
      extra: Json = {}
    ): Decision | undefined {
      const key = kind + ':' + nonce;
      const completed = kind === 'seed-report' ? options.seedReports : options.actions;
      const existing = completed.get(key);
      if (existing)
        return matchesCompleted(existing, kind, nonce!, from, to, message) ? undefined : reject();
      const id = 'call_' + nonce!.replaceAll('-', '') + '_' + kind;
      const input = { teamName: options.teamName, from, to, text: message, ...extra };
      const messageId = toolResult(messages, id, input);
      if (messageId === null) {
        if (kind === 'challenge') notifyChallengeReceipt(nonce!);
        if (kind === 'ack') notifyAckReceipt(nonce!);
        return reject();
      }
      if (messageId === undefined) {
        if (kind !== 'ack') {
          if (issuedSeedEffects.has(key)) return reject();
          issuedSeedEffects.add(key);
        }
        return { id, name: tool, input };
      }
      completed.set(key, {
        kind,
        from,
        to,
        nonce: nonce!,
        text: message,
        completedToolResult: true,
        callId: id,
        messageId,
      });
      if (kind === 'challenge') notifyChallengeReceipt(nonce!);
      if (kind === 'ack') notifyAckReceipt(nonce!);
      return undefined;
    }
    if (human) {
      if (
        origin.from !== candidate.from ||
        origin.to !== 'user' ||
        (seed && (seed[1] !== candidate.from || seed[2] !== candidate.to)) ||
        (candidate.seedMessageId !== undefined && candidate.seedMessageId !== relay)
      )
        return reject();
      if (retry !== undefined) {
        const challenge = options.actions.get('challenge:' + nonce);
        const report = options.seedReports.get('seed-report:' + nonce);
        if (candidate.seedMessageId === undefined) {
          // A delivery retry may be the first model observation of the original
          // human seed. Admit it only while no peer effect/report has started;
          // later retries still require the exact completed challenge receipt.
          if (challenge || report) return reject();
          candidate.seedMessageId = relay;
          firstSeedObservationOnRetry = true;
        } else {
          if (candidate.seedMessageId !== relay) return reject();
          if (challenge) {
            if (
              !matchesCompleted(
                challenge,
                'challenge',
                nonce,
                candidate.from,
                candidate.to,
                'CHALLENGE:' + nonce
              )
            )
              return reject();
          } else {
            // The original retry continuation may carry the first confirmed
            // result for the challenge call emitted by the prior observation.
            // Accept only that exact call/result; never emit it a second time.
            const challengeId = 'call_' + nonce.replaceAll('-', '') + '_challenge';
            const messageId = toolResult(messages, challengeId, {
              teamName: options.teamName,
              from: candidate.from,
              to: candidate.to,
              text: 'CHALLENGE:' + nonce,
            });
            if (typeof messageId !== 'string') {
              // Only a terminal invalid result wakes the waiting peer. An
              // absent result is still pending and must not consume delivery.
              if (messageId === null) notifyChallengeReceipt(nonce);
              return reject();
            }
            options.actions.set('challenge:' + nonce, {
              kind: 'challenge',
              from: candidate.from,
              to: candidate.to,
              nonce,
              text: 'CHALLENGE:' + nonce,
              completedToolResult: true,
              callId: challengeId,
              messageId,
            });
            notifyChallengeReceipt(nonce);
          }
        }
        if (
          report &&
          !matchesCompleted(
            report,
            'seed-report',
            nonce,
            candidate.from,
            'user',
            'Sent the requested peer challenge CHALLENGE:' + nonce + ' to ' + candidate.to + '.'
          )
        )
          return reject();
      } else {
        candidate.seedMessageId = relay;
      }
    } else {
      const isAck = peer?.[1] === 'ACK';
      // This is the receiving member's reply envelope, not the inbound sender.
      // The ACK is delivered back to the seed sender, reversing the challenge.
      const expectedFrom = isAck ? candidate.from : candidate.to;
      const expectedTo = isAck ? candidate.to : candidate.from;
      if (origin.from !== expectedFrom || origin.to !== expectedTo) return reject();
      const challenge = options.actions.get('challenge:' + nonce);
      const ack = options.actions.get('ack:' + nonce);
      if (isAck) {
        // ACK delivery can race the sender's tool-result continuation just like
        // the original challenge. Wait only when this fixture issued that exact
        // ACK send for the already-qualified challenge; unsolicited ACKs refuse.
        if (
          !ack &&
          issuedAcks.has(nonce) &&
          issuedAcks.get(nonce)!.relay === challenge?.messageId &&
          matchesCompleted(
            challenge,
            'challenge',
            nonce,
            candidate.from,
            candidate.to,
            'CHALLENGE:' + nonce
          )
        ) {
          return waitForAckReceipt(nonce).then(() => {
            const completed = options.actions.get('ack:' + nonce);
            if (
              !matchesCompleted(
                completed,
                'ack',
                nonce,
                candidate.to,
                candidate.from,
                'ACK:' + nonce
              ) ||
              completed.messageId !== relay
            )
              return reject();
            return { id: 'silent_' + nonce.replaceAll('-', ''), text: '' };
          });
        }
        if (
          !matchesCompleted(ack, 'ack', nonce, candidate.to, candidate.from, 'ACK:' + nonce) ||
          ack.messageId !== relay
        )
          return reject();
        return { id: 'silent_' + nonce.replaceAll('-', ''), text: '' };
      }
      // A peer challenge can arrive before the sender's message_send call returns
      // and its exact receipt is committed to this shared fixture. Hold this model
      // request open rather than returning text that could consume the inbox read.
      // The native delivery remains pending until the sender continuation records
      // the receipt; failed sends therefore fail the E2E instead of being ACKed.
      if (
        !challenge &&
        options.waitForChallengeReceipt &&
        issuedSeedEffects.has('challenge:' + nonce) &&
        continuation.length === 0
      ) {
        return waitForChallengeReceipt(nonce).then(() => {
          const completed = options.actions.get('challenge:' + nonce);
          if (
            !matchesCompleted(
              completed,
              'challenge',
              nonce,
              candidate.from,
              candidate.to,
              'CHALLENGE:' + nonce
            ) ||
            completed.messageId !== relay
          )
            return reject();
          return continuePeerChallenge(completed);
        });
      }
      if (
        !matchesCompleted(
          challenge,
          'challenge',
          nonce,
          candidate.from,
          candidate.to,
          'CHALLENGE:' + nonce
        ) ||
        challenge.messageId !== relay
      )
        return reject();
      return continuePeerChallenge(challenge);

      function continuePeerChallenge(
        completedChallenge: PeerAction
      ): Decision | undefined | Promise<Decision | undefined> {
        if (completedChallenge.messageId !== relay) return reject();
        const completedAck = options.actions.get('ack:' + nonce);
        if (completedAck) {
          return matchesCompleted(
            completedAck,
            'ack',
            nonce,
            candidate.to,
            candidate.from,
            'ACK:' + nonce
          )
            ? done()
            : reject();
        }
        // A repeated delivery cannot issue a second ACK while the first send is
        // uncertain. Only its exact original tool-result continuation can settle it.
        const issued = issuedAcks.get(nonce);
        if (issued !== undefined) {
          if (issued.relay !== relay || (retry === undefined && issued.active !== active))
            return reject();
          const ackCallId = 'call_' + nonce.replaceAll('-', '') + '_ack';
          const ackMessageId = toolResult(messages, ackCallId, {
            teamName: options.teamName,
            from: candidate.to,
            to: candidate.from,
            text: 'ACK:' + nonce,
            source: 'runtime_delivery',
            relayOfMessageId: relay,
          });
          if (ackMessageId === null) {
            notifyAckReceipt(nonce);
            return reject();
          }
          if (ackMessageId === undefined) {
            // A duplicate ordinary challenge is not a terminal send failure.
            // Hold the original inbox delivery until the exact ACK receipt settles.
            return waitForAckReceipt(nonce).then(() => {
              const completed = options.actions.get('ack:' + nonce);
              const current = issuedAcks.get(nonce);
              return matchesCompleted(
                completed,
                'ack',
                nonce,
                candidate.to,
                candidate.from,
                'ACK:' + nonce
              ) &&
                current?.active === issued.active &&
                current.relay === relay
                ? done()
                : reject();
            });
          }
          options.actions.set('ack:' + nonce, {
            kind: 'ack',
            from: candidate.to,
            to: candidate.from,
            nonce,
            text: 'ACK:' + nonce,
            completedToolResult: true,
            callId: ackCallId,
            messageId: ackMessageId,
          });
          notifyAckReceipt(nonce);
          return done();
        }
        if (continuation.length !== 0) return reject();
        const extra = { source: 'runtime_delivery', relayOfMessageId: relay };
        const decision = send('ack', candidate.to, candidate.from, 'ACK:' + nonce, extra);
        if (decision?.name) issuedAcks.set(nonce, { active, relay });
        return decision ?? done();
      }
    }
    if (!human) return reject();
    // Watchdog retries may finish the original human report, but never issue
    // another peer challenge. The original tool result must already be known.
    if (retry === undefined || firstSeedObservationOnRetry) {
      const challenge = send('challenge', candidate.from, candidate.to, 'CHALLENGE:' + nonce);
      if (challenge) return challenge;
    }
    return (
      send(
        'seed-report',
        candidate.from,
        'user',
        'Sent the requested peer challenge CHALLENGE:' + nonce + ' to ' + candidate.to + '.',
        {
          summary: 'Peer challenge sent to ' + candidate.to,
          source: 'runtime_delivery',
          relayOfMessageId: relay,
        }
      ) ?? done()
    );
  };
}
