import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

import { TeamTaskAttachmentStore } from '@main/services/team/TeamTaskAttachmentStore';
import { getTeamsBasePath, setAppDataBasePath, setClaudeBasePathOverride } from '@main/utils/pathDecoder';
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
            return store.saveAttachment(previousTeam, taskId, id, filename, 'image/png', data.toString('base64'));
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

    await expect(store.getAttachment(projectTeam, taskId, 'image', 'image/png', lookup)).resolves.toBe(
      payload
    );
    expect(lookup).not.toHaveBeenCalled();
  });

  it('rejects paths outside the attachment store or belonging to a different task or attachment', async () => {
    const outside = path.join(profile, previousTeam, taskId, 'image--outside.png');
    await fs.mkdir(path.dirname(outside), { recursive: true });
    await fs.writeFile(outside, 'outside store');
    const payload = Buffer.from('unrelated content').toString('base64');
    const otherTask = await store.saveAttachment(previousTeam, 'other-task', 'image', 'image.png', 'image/png', payload);
    const otherImage = await store.saveAttachment(previousTeam, taskId, 'other-image', 'image.png', 'image/png', payload);

    for (const candidate of [outside, otherTask.filePath, otherImage.filePath]) {
      await expect(
        store.getAttachment(projectTeam, taskId, 'image', 'image/png', async () => candidate ?? undefined)
      ).resolves.toBeNull();
    }
  });

  it('rejects parent-relative historical paths that escape either store root', async () => {
    // Raw, unnormalized `..` segments: a stored filePath string is preserved
    // verbatim, so the lexical layout check can still treat it as in-store.
    const sep = path.sep;
    const appRoot = path.join(profile, 'task-attachments');
    const teamsRoot = getTeamsBasePath();
    const candidates = [
      `${appRoot}${sep}..${sep}migrated-task${sep}image--outside.png`,
      `${teamsRoot}${sep}..${sep}task-attachments${sep}migrated-task${sep}image--outside.png`,
    ];

    // Materialize the real escape targets so rejection is proven by containment,
    // not by a missing file (ENOENT would also yield null for the wrong reason).
    for (const candidate of candidates) {
      const resolved = path.normalize(candidate);
      await fs.mkdir(path.dirname(resolved), { recursive: true });
      await fs.writeFile(resolved, 'outside store');
    }

    for (const candidate of candidates) {
      await expect(
        store.getAttachment(projectTeam, taskId, 'image', 'image/png', async () => candidate)
      ).resolves.toBeNull();
    }
  });
});
