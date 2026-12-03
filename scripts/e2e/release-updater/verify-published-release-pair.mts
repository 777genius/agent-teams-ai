import assert from 'node:assert/strict';

import { parse } from 'yaml';

import { platformNames, textProof } from '../../ci/release/contract.ts';
import { GitHubReleasePort } from '../../ci/release/github.ts';
import {
  published219Asset,
  published219Pair,
  verifyPublished219Pair,
} from './published-release-pair.mts';

assert.equal(
  process.env.GITHUB_REPOSITORY,
  published219Pair.repository,
  'Live release proof must run in the canonical repository'
);
assert(process.env.GH_TOKEN, 'Read-only GitHub token required');

const port = new GitHubReleasePort();
const [predecessor, target, latest, predecessorTagSha, targetTagSha] = await Promise.all([
  port.release(published219Pair.repository, published219Pair.predecessor.tag),
  port.release(published219Pair.repository, published219Pair.target.tag),
  port.latest(published219Pair.repository),
  port.tagSha(published219Pair.repository, published219Pair.predecessor.tag),
  port.tagSha(published219Pair.repository, published219Pair.target.tag),
]);
const evidence = verifyPublished219Pair(
  predecessor,
  target,
  latest,
  predecessorTagSha,
  targetTagSha
);
const publicAssets = published219Pair.targetAssets;
for (const pin of publicAssets) {
  await port.publicAsset(published219Pair.repository, published219Pair.target.tag, pin.name);
}
// A HEAD response and release metadata do not prove the actual updater feed bytes.
const targetVersion = published219Pair.target.tag.slice(1);
const names = platformNames(targetVersion);
const feedGroups = {
  'latest.yml': names.windows,
  'latest-mac.yml': names.mac,
  'latest-linux.yml': names.linux,
};
const normalizedNotes = (body: string) => body.replace(/\r\n/g, '\n').trim();
const publicFeedChecks = [];
for (const [name, expectedNames] of Object.entries(feedGroups)) {
  const pin = published219Asset(published219Pair.target.tag, name);
  const downloadRoot = `https://github.com/${published219Pair.repository}/releases`;
  for (const route of [`download/${published219Pair.target.tag}`, 'latest/download']) {
    const response = await fetch(`${downloadRoot}/${route}/${name}`, {
      signal: AbortSignal.timeout(30_000),
    });
    assert(response.ok, `${route}/${name}: HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    const proof = textProof(name, bytes);
    assert.equal(proof.size, pin.size, name + ': downloaded feed size');
    assert.equal(proof.sha256, pin.sha256, name + ': downloaded feed SHA-256');
    const feed = parse(bytes.toString('utf8')) as {
      version: string;
      files: { url: string; size: number; sha512: string }[];
      path: string;
      sha512: string;
      releaseNotes?: unknown;
    };
    assert.equal(feed.version, targetVersion, name + ': version');
    assert(Array.isArray(feed.files), name + ': files');
    assert.deepEqual(feed.files.map((file) => file.url), expectedNames);
    for (const file of feed.files) {
      const asset = published219Asset(published219Pair.target.tag, file.url);
      assert.equal(file.size, asset.size, file.url + ': feed size');
      assert.match(file.sha512, /^[A-Za-z0-9+/]{86}==$/, file.url + ': SHA-512 encoding');
    }
    assert.equal(feed.path, feed.files[0]?.url);
    assert.equal(feed.sha512, feed.files[0]?.sha512);
    const notes = feed.releaseNotes;
    assert(notes === undefined || typeof notes === 'string', name + ': releaseNotes scalar');
    publicFeedChecks.push({
      name,
      route,
      size: proof.size,
      sha256: proof.sha256,
      version: feed.version,
      files: feed.files.map((file) => file.url),
      releaseNotesPresent: typeof notes === 'string',
      releaseNotesMatchPublicBody:
        typeof notes === 'string' &&
        normalizedNotes(notes) === normalizedNotes(target.body ?? ''),
    });
  }
}
process.stdout.write(
  JSON.stringify(
    {
      ...evidence,
      tagRefs: { predecessor: predecessorTagSha, target: targetTagSha },
      publicAssetsHeadChecked: publicAssets.map((asset) => asset.name),
      publicFeedChecks,
      releaseMutation: false,
    },
    null,
    2
  ) + '\n'
);
