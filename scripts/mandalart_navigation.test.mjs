import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { generate, verify } from './mandalart_navigation.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'note-map-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repoRoot = path.join(root, 'wiki');
  const sourceRoot = path.join(root, 'source');
  const write = (name, text = '') => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  write('source/Fundamental/Data.md');
  write('source/Deep Knowledge/Relationship.md');
  write('wiki/content/docs/outputs/Fundamental/Data_Structure.mdx');
  write('wiki/content/docs/outputs/deep-knowledge/data.mdx');
  write('wiki/content/docs/outputs/Meta/Developer.mdx');
  write('wiki/content/docs/index.mdx', '[[outputs/source-category-map]]');
  const manifest = {
    schemaVersion: 2,
    axes: [
      { label: 'Fundamental', sourceDir: 'Fundamental', hub: 'fundamental', nodes: [
        { source: 'Data', targets: ['Fundamental/Data_Structure', 'deep-knowledge/data'] },
      ] },
      { label: 'Deep Knowledge', sourceDir: 'Deep Knowledge', hub: 'deep-knowledge', nodes: [
        { source: 'Relationship', targets: [] },
      ] },
    ],
    legacy: [{ target: 'Meta/Developer', reason: '원본 삭제; 이전 검토 페이지 보존' }],
  };
  const save = () => write('wiki/content/docs/mandalart-core-inventory.json', JSON.stringify(manifest));
  save();
  return { repoRoot, sourceRoot, write, manifest, save };
}

test('renamed and merged sources reuse existing URLs; uncompiled sources create no page', (t) => {
  const f = fixture(t);
  generate(f);
  verify(f);
  const hub = fs.readFileSync(path.join(f.repoRoot, 'content/docs/outputs/axes/fundamental.mdx'), 'utf8');
  assert.match(hub, /Fundamental\/Data_Structure/);
  assert.match(hub, /deep-knowledge\/data/);
  assert.equal(fs.existsSync(path.join(f.repoRoot, 'content/docs/outputs/deep-knowledge/Relationship.mdx')), false);
});

test('missing raw source blocks verification even when the old Wiki page survives', (t) => {
  const f = fixture(t);
  generate(f);
  fs.unlinkSync(path.join(f.sourceRoot, 'Fundamental/Data.md'));
  assert.throws(() => verify(f), /source inventory/);
});

test('unregistered raw axis and unaccounted compiled page fail closed', (t) => {
  const f = fixture(t);
  f.write('source/New Topic/Note.md');
  assert.throws(() => generate(f), /source inventory/);
  fs.rmSync(path.join(f.sourceRoot, 'New Topic'), { recursive: true });
  f.write('wiki/content/docs/outputs/Meta/Unmapped.mdx');
  assert.throws(() => generate(f), /unaccounted/);
});

test('CI without raw checkout still rejects a missing compiled target', (t) => {
  const f = fixture(t);
  generate(f);
  fs.rmSync(f.sourceRoot, { recursive: true });
  verify({ repoRoot: f.repoRoot, sourceRoot: null });
  fs.unlinkSync(path.join(f.repoRoot, 'content/docs/outputs/deep-knowledge/data.mdx'));
  assert.throws(() => verify({ repoRoot: f.repoRoot, sourceRoot: null }), /target/);
});

test('duplicate source mapping and path traversal cannot be generated', (t) => {
  const f = fixture(t);
  f.manifest.axes[0].nodes.push(f.manifest.axes[0].nodes[0]);
  f.save();
  assert.throws(() => generate(f), /duplicate/);
  f.manifest.axes[0].nodes.pop();
  f.manifest.axes[0].nodes[0].targets = ['../outside'];
  f.save();
  assert.throws(() => generate(f), /Invalid/);
});
