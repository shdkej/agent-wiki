import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { generate, move, verify } from './mandalart_navigation.mjs';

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
  write('wiki/content/docs/outputs/Fundamental/Data_Structure.mdx', '---\ntags: [fundamental]\n---\n- 원본 분류: `Fundamental / Data`\n');
  write('wiki/content/docs/outputs/deep-knowledge/data.mdx', '---\ntags: [fundamental, data]\n---\n- 원본 분류: `Fundamental / Data`\n');
  write('wiki/content/docs/outputs/Meta/Developer.mdx', '---\ntags: [legacy, developer]\n---\n- 원본 분류: 이전 원본 보관\n');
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
  const deepHub = fs.readFileSync(path.join(f.repoRoot, 'content/docs/outputs/axes/deep-knowledge.mdx'), 'utf8');
  assert.doesNotMatch(deepHub, /Relationship|미컴파일/);
});

test('missing raw source blocks verification even when the old Wiki page survives', (t) => {
  const f = fixture(t);
  generate(f);
  fs.unlinkSync(path.join(f.sourceRoot, 'Fundamental/Data.md'));
  assert.throws(() => verify(f), /source inventory/);
});

test('a source moved to another axis still fails closed and names the move', (t) => {
  const f = fixture(t);
  generate(f);
  fs.renameSync(path.join(f.sourceRoot, 'Deep Knowledge/Relationship.md'), path.join(f.sourceRoot, 'Fundamental/Relationship.md'));
  assert.throws(() => verify(f), /source inventory mismatch: .*moved=\[Deep Knowledge\/Relationship -> Fundamental\/Relationship\]/);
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

test('category and tag follow the source map, not the retained Wiki directory', (t) => {
  const f = fixture(t);
  generate(f);
  f.write('wiki/content/docs/outputs/deep-knowledge/data.mdx', '---\ntags: [deep-knowledge, data]\n---\n- 원본 분류: `Deep Knowledge / Data`\n');
  assert.throws(() => verify(f), /category.*deep-knowledge\/data/s);
});

test('a missing category label or an additional retired category tag fails', (t) => {
  const f = fixture(t);
  generate(f);
  f.write('wiki/content/docs/outputs/deep-knowledge/data.mdx', '---\ntags: [fundamental, meta]\n---\n- 원본 분류: `Fundamental / Data`\n');
  assert.throws(() => verify(f), /category/);
  f.write('wiki/content/docs/outputs/deep-knowledge/data.mdx', '---\ntags: [fundamental]\n---\n');
  assert.throws(() => verify(f), /category/);
});

test('stale body taxonomy is rejected, including outside the core note folders', (t) => {
  const f = fixture(t);
  generate(f);
  f.write('wiki/content/docs/outputs/blog/note.mdx', '이 노드는 8x8 만다라트 안의 칸이다.\n');
  assert.throws(() => verify(f), /taxonomy.*blog\/note/s);
  f.write('wiki/content/docs/outputs/blog/note.mdx', '- 역할: 원본 노드와 1:1 대응하는 관리 노트\n');
  assert.throws(() => verify(f), /taxonomy/);
  f.write('wiki/content/docs/outputs/blog/note.mdx', '이 페이지는 `Meta` 폴더 안에 놓여 있다.\n');
  assert.throws(() => verify(f), /taxonomy/);
});

test('historical context and ordinary one-to-one conversation are not taxonomy errors', (t) => {
  const f = fixture(t);
  generate(f);
  f.write('wiki/content/docs/outputs/blog/note.mdx', '과거에는 8x8 만다라트로 정리했다.\n과거에는 8개 축을 썼고 현재는 7개다.\n2.0에서 Meta 축은 다른 주제로 통합되었다.\n원본의 대화 기록은 1:1 채팅에서 남겼다.\n함수의 입력과 출력이 1:1 대응한다.\n원본 환경의 포트포워딩: ssh -N -L 18789:127.0.0.1:18789 host\n');
  verify(f);
});

test('a historical introduction cannot hide an explicit obsolete current claim', (t) => {
  const f = fixture(t);
  generate(f);
  f.write('wiki/content/docs/outputs/blog/note.mdx', '과거에는 원본을 바꿨다. 현재는 8개 축을 쓴다.\n');
  assert.throws(() => verify(f), /taxonomy/);
});

test('dated history, image correspondence and a correction of old taxonomy remain valid', (t) => {
  const f = fixture(t);
  generate(f);
  for (const sentence of [
    '2026년 9월에는 8개 축을 사용했다.',
    '원본 이미지의 픽셀과 출력 픽셀이 1:1 대응한다.',
    '현재는 8개 축이 아니라 7개 축을 사용한다.',
  ]) {
    f.write('wiki/content/docs/outputs/blog/note.mdx', sentence + '\n');
    assert.doesNotThrow(() => verify(f), sentence);
  }
});

test('only a receipted pending source with the exact ingest blob can wait for mapping', (t) => {
  const f = fixture(t);
  const priorRoot = f.sourceRoot;
  const klRoot = path.join(path.dirname(priorRoot), 'kl');
  f.sourceRoot = path.join(klRoot, 'source/shdkej-content');
  fs.mkdirSync(path.dirname(f.sourceRoot), { recursive: true });
  fs.renameSync(priorRoot, f.sourceRoot);
  generate(f);
  const note = 'Fundamental/New.md';
  const data = 'draft';
  const oid = createHash('sha1').update('blob 5\0' + data).digest('hex');
  f.write('kl/source/shdkej-content/' + note, data);
  f.write('kl/schema/shdkej-content-sync.json', JSON.stringify({ pending_wiki_mapping: [note] }));
  const row = { path: 'source/shdkej-content/' + note, source_oid: oid, status: 'queued' };
  const ledger = r => f.write('kl/ingest/manifest.jsonl', JSON.stringify(r) + '\n');
  ledger(row);
  assert.deepEqual(verify(f).pending, ['Fundamental/New']);
  for (const status of ['published', 'integrated', 'rejected']) {
    ledger({ ...row, status });
    assert.deepEqual(verify(f).pending, ['Fundamental/New'], status);
  }
  ledger({ ...row, status: 'selected' });
  assert.throws(() => verify(f), /source inventory/);
  ledger(row);
  f.write('kl/source/shdkej-content/' + note, 'changed');
  assert.throws(() => verify(f), /source inventory/);
});

test('move follows a note to its new folder, keeps the URL and pins the old source', (t) => {
  const f = fixture(t);
  f.manifest.axes[0].nodes.push({ source: 'Other', targets: [] });
  f.save();
  f.write('source/Fundamental/Other.md');
  const page = 'wiki/content/docs/outputs/deep-knowledge/data.mdx';
  f.write(page, '---\ntags: [fundamental, data]\nsource_file: "[[source/shdkej-content/Fundamental/Data.md]]"\n---\n- 원본: `source/shdkej-content/Fundamental/Data.md`\n- 원본 분류: `Fundamental / Data`\n\n본문 `source/shdkej-content/Fundamental/Data.md`는 그대로다.\n');
  generate(f);
  assert.deepEqual(move({ ...f, revisionOf: () => 'a'.repeat(40) }), []);
  fs.renameSync(path.join(f.sourceRoot, 'Fundamental/Data.md'), path.join(f.sourceRoot, 'Deep Knowledge/Data.md'));
  assert.deepEqual(move({ ...f, revisionOf: () => 'a'.repeat(40) }), ['Fundamental/Data -> Deep Knowledge/Data']);
  verify(f);
  const url = `https://github.com/shdkej/knowledge-lab/blob/${'a'.repeat(40)}/source/shdkej-content/Fundamental/Data.md`;
  const text = fs.readFileSync(path.join(f.repoRoot, 'content/docs/outputs/deep-knowledge/data.mdx'), 'utf8');
  assert.ok(text.includes('tags: [deep-knowledge, data]'));
  assert.ok(text.includes(`source_file: "${url}"`));
  assert.ok(text.includes(`- 원본: [이동 전 원문](${url})`));
  assert.ok(text.includes('본문 `source/shdkej-content/Fundamental/Data.md`는 그대로다.'));
});

test('move leaves a deletion and an ambiguous destination for a person', (t) => {
  const f = fixture(t);
  f.manifest.axes[0].nodes.push({ source: 'Other', targets: [] });
  f.manifest.axes.push({ label: 'Idea', sourceDir: 'Idea', hub: 'idea', nodes: [{ source: 'Note', targets: [] }] });
  f.save();
  f.write('source/Fundamental/Other.md');
  f.write('source/Idea/Note.md');
  generate(f);
  const options = { ...f, revisionOf: () => 'a'.repeat(40) };
  fs.unlinkSync(path.join(f.sourceRoot, 'Fundamental/Data.md'));
  assert.deepEqual(move(options), []);
  f.write('source/Deep Knowledge/Data.md');
  f.write('source/Idea/Data.md');
  assert.deepEqual(move(options), []);
  assert.throws(() => verify(f), /source inventory mismatch/);
});
