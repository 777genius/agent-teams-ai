#!/usr/bin/env node
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../out/renderer');
const forbidden = ['react_get_component_tree', 'devtoolstooldiscovery', 'react-devtools-cdt-mcp'];
let checked = 0;
async function walk(dir: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(file);
    else if (entry.isFile() && /\.(?:html|js|mjs)$/.test(entry.name)) {
      checked++;
      const source = await readFile(file, 'utf8');
      for (const marker of forbidden)
        if (source.includes(marker)) throw new Error(`Production file ${file} contains ${marker}`);
    }
  }
}
await walk(root);
if (!checked) throw new Error('No renderer build found; run pnpm build first');
console.log(`Checked ${checked} production renderer files; no React agent bridge found.`);
