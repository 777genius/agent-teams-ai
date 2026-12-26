import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

import { TeamTaskAttachmentStore } from '@main/services/team/TeamTaskAttachmentStore';
import {
  getAppDataPath,
  getTeamsBasePath,
  setAppDataBasePath,
  setClaudeBasePathOverride,
} from '@main/utils/pathDecoder';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('TeamTaskAttachmentStore historical paths', () => {
  let profile: string;
  const store = new TeamTaskAttachmentStore();
  const taskId = 'migrated-task';
  const previousTeam = 'previous-team';
  const projectTeam = 'project-team';

  beforeEach(async () => {
    profile = await fs.mkdtemp(path.join(os.tmpdir(), 'task-thumbnails-'));
    setAppDataBasePath(profile);
    setClaudeBasePathOverride(path.join(profile, '.claude'));
  });

  afterEach(async () => {
    setAppDataBasePath(null);
    setClaudeBasePathOverride(null);
    await fs.rm(profile, { recursive: true, force: true });
  });

  it.each(['app data', 'legacy team data'])(
    'reads all five images from %s after the team identifier changes',
    async (layout) => {
      const images = await Promise.all(
        Array.from({ length: 5 }, async (_, index) => {
          const id = `image-${index}`;
          const filename = `image-${index}.png`;
          const data = Buffer.from(`image payload ${index}`);
          if (layout === 'app data') {
            return store.saveAttachment(
              previousTeam,
              taskId,
              id,
              filename,
              'image/png',
              data.toString('base64')
            );
          }

          const directory = path.join(getTeamsBasePath(), previousTeam, 'task-attachments', taskId);
          await fs.mkdir(directory, { recursive: true });
          const filePath = path.join(directory, `${id}--${filename}`);
          await fs.writeFile(filePath, data);
          return { id, mimeType: 'image/png', filePath };
        })
      );
      const reads = images.map(({ id, mimeType, filePath }) =>
        store.getAttachment(projectTeam, taskId, id, mimeType, async () => filePath ?? undefined)
      );
      await expect(Promise.all(reads)).resolves.toEqual(
        images.map((_, index) => Buffer.from(`image payload ${index}`).toString('base64'))
      );
    }
  );

  it('uses the current directory first and does not consult the historical path', async () => {
    const payload = Buffer.from('current content').toString('base64');
    await store.saveAttachment(projectTeam, taskId, 'image', 'image.png', 'image/png', payload);
    const lookup = vi.fn(async () => undefined);

    await expect(
      store.getAttachment(projectTeam, taskId, 'image', 'image/png', lookup)
    ).resolves.toBe(payload);
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each(['throw', 'reject'])(
    'returns null for a missing attachment when metadata lookup fails with %s',
    async (failure) => {
      const lookup = vi.fn(() => {
        const error = new Error('Task board unavailable');
        if (failure === 'throw') throw error;
        return Promise.reject(error);
      });

      await expect(
        store.getAttachment(projectTeam, taskId, 'image', 'image/png', lookup)
      ).resolves.toBeNull();
      expect(lookup).toHaveBeenCalledOnce();
      expect(console.warn).toHaveBeenCalledExactlyOnceWith(
        '[Service:TeamTaskAttachmentStore]',
        'Historical task attachment metadata lookup failed'
      );
      vi.mocked(console.warn).mockClear();
    }
  );

  it('preserves historical bytes still used by the source team when deleting a migrated reference', async () => {
    const payload = Buffer.from('shared historical image').toString('base64');
    const meta = await store.saveAttachment(
      previousTeam,
      taskId,
      'image',
      'image.png',
      'image/png',
      payload
    );

    await expect(
      store.getAttachment(
        projectTeam,
        taskId,
        'image',
        'image/png',
        async () => meta.filePath ?? undefined
      )
    ).resolves.toBe(payload);
    await store.deleteAttachment(projectTeam, taskId, 'image', 'image/png');
    await expect(store.getAttachment(previousTeam, taskId, 'image', 'image/png')).resolves.toBe(
      payload
    );
  });

  it('rejects paths outside the attachment store or belonging to a different task or attachment', async () => {
    const outside = path.join(profile, previousTeam, taskId, 'image--outside.png');
    await fs.mkdir(path.dirname(outside), { recursive: true });
    await fs.writeFile(outside, 'outside store');
    const payload = Buffer.from('unrelated content').toString('base64');
    const otherTask = await store.saveAttachment(
      previousTeam,
      'other-task',
      'image',
      'image.png',
      'image/png',
      payload
    );
    const otherImage = await store.saveAttachment(
      previousTeam,
      taskId,
      'other-image',
      'image.png',
      'image/png',
      payload
    );

    for (const candidate of [outside, otherTask.filePath, otherImage.filePath]) {
      await expect(
        store.getAttachment(
          projectTeam,
          taskId,
          'image',
          'image/png',
          async () => candidate ?? undefined
        )
      ).resolves.toBeNull();
    }
  });

  // Raw, unnormalized `..` segments: a stored filePath string is preserved
  // verbatim, so the lexical layout check can still treat it as in-store even
  // though the file lives outside the store root. `getAppDataPath()` appends a
  // `data` segment, so the app store root is `<profile>/data/task-attachments`.
  it.each([
    {
      layout: 'app data',
      // path.join(getAppDataPath(), 'task-attachments')
      root: () => path.join(getAppDataPath(), 'task-attachments'),
      candidate: (root: string) =>
        `${root}${path.sep}..${path.sep}migrated-task${path.sep}image--outside.png`,
    },
    {
      layout: 'legacy team data',
      root: () => getTeamsBasePath(),
      candidate: (root: string) =>
        `${root}${path.sep}..${path.sep}task-attachments${path.sep}migrated-task${path.sep}image--outside.png`,
    },
  ])(
    'rejects parent-relative historical paths that escape the $layout store root',
    async ({ root, candidate }) => {
      const storeRoot = root();
      const historicalPath = candidate(storeRoot);

      // The store root must exist so realpath(root) does not throw ENOENT, which
      // would yield null for the wrong reason and mask a containment regression.
      await fs.mkdir(storeRoot, { recursive: true });

      // Materialize the real escape target the `..` traversal resolves to, so a
      // vulnerable implementation would actually return its contents.
      const resolved = path.normalize(historicalPath);
      await fs.mkdir(path.dirname(resolved), { recursive: true });
      await fs.writeFile(resolved, 'outside store');

      await expect(
        store.getAttachment(projectTeam, taskId, 'image', 'image/png', async () => historicalPath)
      ).resolves.toBeNull();
    }
  );
});
