import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { unified } from 'unified';
import rehypeRaw from 'rehype-raw';

test('Electron builder can round-trip property lists through the patched dependency', () => {
  const electronBuilderRequire = createRequire(import.meta.resolve('electron-builder'));
  const appBuilderRequire = createRequire(electronBuilderRequire.resolve('app-builder-lib'));
  const plist = appBuilderRequire('plist');
  const value = { CFBundleName: 'Agent Teams', enabled: true, items: ['a', 'b'] };
  assert.deepEqual(plist.parse(plist.build(value)), value);
});

test('HTML rendering handles consecutive low surrogates and keeps markup', async () => {
  const input = { type: 'root', children: [{ type: 'raw', value: '<div>\uDC00\uDC00 <strong>text</strong></div>' }] };
  const tree = await unified().use(rehypeRaw).run(input);
  assert.equal(tree.children[0].tagName, 'div');
  assert.equal(tree.children[0].children[1].tagName, 'strong');
  assert.equal(tree.children[0].children[1].children[0].value, 'text');
});
