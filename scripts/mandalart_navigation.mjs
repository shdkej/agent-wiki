import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRepo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function locations(options = {}) {
  const repoRoot = options.repoRoot ?? defaultRepo;
  const sourceRoot = Object.hasOwn(options, 'sourceRoot') ? options.sourceRoot
    : process.env.MANDALART_SOURCE_ROOT ?? path.resolve(repoRoot, '../source/shdkej-content');
  // Only standalone CI may omit raw sources. An explicitly supplied bad path is an error.
  if (sourceRoot && !fs.existsSync(sourceRoot) && (options.sourceRoot || process.env.MANDALART_SOURCE_ROOT)) {
    throw new Error(`Missing source inventory: ${sourceRoot}`);
  }
  const docsRoot = path.join(repoRoot, 'content/docs');
  return { docsRoot, mappedRoot: path.join(docsRoot, 'outputs'), sourceRoot,
    manifestPath: path.join(docsRoot, 'mandalart-core-inventory.json') };
}

function namesIn(dir, extension) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(extension))
    .map((entry) => entry.name.slice(0, -extension.length)).sort();
}

function safe(value, slash = false) {
  if (typeof value !== 'string' || !value || /[\[\]|#\\\n\r]/.test(value)
      || value.split('/').some((part) => !part || part === '.' || part === '..')
      || (!slash && value.includes('/'))) throw new Error(`Invalid inventory path: ${value}`);
  return value;
}

function coreFiles(root, extension) {
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !['blog', 'axes', 'img', 'syntheses'].includes(entry.name))
    .flatMap((entry) => namesIn(path.join(root, entry.name), extension).map((name) => `${entry.name}/${name}`));
}

export function inventory(options = {}) {
  const loc = locations(options);
  const manifest = JSON.parse(fs.readFileSync(loc.manifestPath, 'utf8'));
  if (manifest.schemaVersion !== 2 || !Array.isArray(manifest.axes) || !manifest.axes.length
      || !Array.isArray(manifest.legacy)) throw new Error('Unsupported note inventory; expected schemaVersion 2');
  const sources = new Set();
  const targets = new Set();
  const hubs = new Set();
  const dirs = new Set();
  for (const axis of manifest.axes) {
    safe(axis.label); safe(axis.sourceDir); safe(axis.hub);
    if (hubs.has(axis.hub) || dirs.has(axis.sourceDir)) throw new Error('duplicate source axis or hub');
    hubs.add(axis.hub); dirs.add(axis.sourceDir);
    if (!Array.isArray(axis.nodes) || !axis.nodes.length) throw new Error('Empty source axis');
    for (const node of axis.nodes) {
      const source = `${axis.sourceDir}/${safe(node.source)}`;
      if (sources.has(source)) throw new Error(`duplicate source: ${source}`);
      sources.add(source);
      if (!Array.isArray(node.targets)) throw new Error(`Missing targets: ${source}`);
      for (const target of node.targets) {
        safe(target, true);
        if (targets.has(target)) throw new Error(`duplicate target: ${target}`);
        targets.add(target);
      }
    }
  }
  for (const entry of manifest.legacy) {
    safe(entry.target, true);
    if (!entry.reason || targets.has(entry.target)) throw new Error(`Invalid or duplicate legacy target: ${entry.target}`);
    targets.add(entry.target);
  }
  for (const target of targets) {
    if (!fs.existsSync(path.join(loc.mappedRoot, `${target}.mdx`))) throw new Error(`Missing compiled target: ${target}`);
  }
  const unaccounted = coreFiles(loc.mappedRoot, '.mdx').filter((name) => !targets.has(name));
  if (unaccounted.length) throw new Error(`unaccounted compiled pages: ${unaccounted.join(', ')}`);
  if (loc.sourceRoot && fs.existsSync(loc.sourceRoot)) {
    const actual = new Set(coreFiles(loc.sourceRoot, '.md'));
    const missing = [...sources].filter((name) => !actual.has(name));
    const extra = [...actual].filter((name) => !sources.has(name));
    if (missing.length || extra.length) throw new Error(`source inventory mismatch: missing=[${missing}], unregistered=[${extra}]`);
  }
  return { ...loc, ...manifest, sourceCount: sources.size, targetCount: targets.size };
}

function mapDocument(data) {
  return [
    '---', 'title: "원본 주제 지도"', '---', '',
    '문서체계 2.0의 현재 원본 주제와 연결된 위키 노트입니다. 원본에서 합쳐지거나 이동한 주제도 기존 위키 주소로 읽을 수 있습니다.', '',
    '- 원본: `source/README.md`', '',
    `현재 원본: **${data.axes.length}개 축 · ${data.sourceCount}개 노트**. 연결된 기존 위키는 ${data.targetCount}개이며, 미컴파일 원본은 별도로 표시합니다.`, '',
    ...data.axes.flatMap((axis) => [
      `## [[axes/${axis.hub}|${axis.label}]]`, '',
      `원본 ${axis.nodes.length}개. [[axes/${axis.hub}|${axis.label} 주제 열기]]`, '',
    ]),
    '## 이전 원본', '',
    '[[axes/meta|이전 Meta 주제와 보존된 위키 경로]]', '',
  ].join('\n');
}

function hubDocument(axis) {
  const lines = ['---', `title: "${axis.label} 원본 주제"`, '---', '',
    `문서체계 2.0의 ${axis.nodes.length}개 원본 노트와 기존 위키의 연결입니다.`, '',
    '[[../source-category-map|원본 주제 지도로 돌아가기]]', ''];
  for (const node of axis.nodes) {
    const links = node.targets.map((target) => `[[../${target}|${target.split('/').at(-1)}]]`);
    lines.push(`- **${node.source}** — ${links.length ? links.join(' · ') : '미컴파일: 검토 후 기존 페이지 안에서 반영'}`);
  }
  return `${lines.join('\n')}\n`;
}

function legacyDocument(data) {
  const lines = ['---', 'title: "이전 Meta 주제"', '---', '',
    '2.0에서 Meta 축은 다른 주제로 통합되었습니다. 기존 위키 주소는 아래에서 계속 찾을 수 있습니다.', '',
    '[[../source-category-map|현재 원본 주제로 돌아가기]]', ''];
  for (const axis of data.axes) {
    for (const node of axis.nodes) {
      for (const target of node.targets.filter((value) => value.startsWith('Meta/'))) {
        lines.push(`- [[../${target}|${target.split('/').at(-1)}]] → ${axis.label} / ${node.source}`);
      }
    }
  }
  for (const entry of data.legacy) lines.push(`- [[../${entry.target}|${entry.target.split('/').at(-1)}]] — ${entry.reason}`);
  return `${lines.join('\n')}\n`;
}

function documents(data) {
  return new Map([
    ['source-category-map.mdx', mapDocument(data)],
    ...data.axes.map((axis) => [`axes/${axis.hub}.mdx`, hubDocument(axis)]),
    ['axes/meta.mdx', legacyDocument(data)],
  ]);
}

export function generate(options = {}) {
  const data = inventory(options);
  if (!data.sourceRoot || !fs.existsSync(data.sourceRoot)) throw new Error('Cannot generate without source inventory');
  fs.mkdirSync(path.join(data.mappedRoot, 'axes'), { recursive: true });
  for (const [name, text] of documents(data)) fs.writeFileSync(path.join(data.mappedRoot, name), text);
  return data;
}

export function verify(options = {}) {
  const data = inventory(options);
  for (const [name, text] of documents(data)) {
    if (fs.readFileSync(path.join(data.mappedRoot, name), 'utf8') !== text) {
      throw new Error(`${name} is stale; run npm run generate:source-nav`);
    }
  }
  const index = fs.readFileSync(path.join(data.docsRoot, 'index.mdx'), 'utf8');
  if (!/\[\[outputs\/source-category-map(?:\||\]\])/.test(index)) throw new Error('index.mdx must link to outputs/source-category-map');
  return data;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const command = process.argv[2];
    const data = command === 'generate' ? generate() : command === 'verify' ? verify() : null;
    if (!data) throw new Error('Usage: node scripts/mandalart_navigation.mjs <generate|verify>');
    const sourceStatus = data.sourceRoot && fs.existsSync(data.sourceRoot) ? 'raw sources verified' : 'standalone: raw sources unavailable';
    console.log(`Note 2.0 navigation ${command} passed: ${data.axes.length} axes, ${data.sourceCount} source nodes, ${data.targetCount} existing pages; ${sourceStatus}.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
