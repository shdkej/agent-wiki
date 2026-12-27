import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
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

// Newly collected originals await an explicit mapping. A local receipt alone
// cannot exempt an unregistered file: the ingest ledger must attest its bytes.
function pendingMappings(root, candidates) {
  if (!candidates.length || path.basename(root) !== 'shdkej-content') return [];
  const kl = path.resolve(root, '../..');
  const receipt = path.join(kl, 'schema/shdkej-content-sync.json');
  const ledger = path.join(kl, 'ingest/manifest.jsonl');
  if (!fs.existsSync(receipt) || !fs.existsSync(ledger)) return [];
  const pending = new Set(JSON.parse(fs.readFileSync(receipt, 'utf8')).pending_wiki_mapping ?? []);
  const records = new Map(fs.readFileSync(ledger, 'utf8').split(/\r?\n/).filter(Boolean)
    .map(line => { const row = JSON.parse(line); return [row.path, row]; }));
  return candidates.filter(name => {
    const file = name + '.md';
    const row = records.get('source/shdkej-content/' + file);
    if (!pending.has(file) || !row || !['queued', 'published', 'integrated', 'rejected'].includes(row.status)) return false;
    const bytes = fs.readFileSync(path.join(root, file));
    const oid = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
    return oid === row.source_oid;
  });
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
  let pending = [];
  if (loc.sourceRoot && fs.existsSync(loc.sourceRoot)) {
    const actual = new Set(coreFiles(loc.sourceRoot, '.md'));
    const missing = [...sources].filter((name) => !actual.has(name));
    const extra = [...actual].filter((name) => !sources.has(name));
    pending = pendingMappings(loc.sourceRoot, extra);
    const unknown = extra.filter(name => !pending.includes(name));
    if (missing.length || unknown.length) {
      const base = (name) => name.split('/').pop();
      const moved = missing.flatMap((from) => {
        const to = unknown.filter((name) => base(name) === base(from));
        return to.length === 1 ? [`${from} -> ${to[0]}`] : [];
      });
      const hint = moved.length ? `; moved=[${moved}] (move the inventory node to the new axis, then run generate:source-nav)` : '';
      throw new Error(`source inventory mismatch: missing=[${missing}], unregistered=[${unknown}]${hint}`);
    }
  }
  return { ...loc, ...manifest, pending, sourceCount: sources.size, targetCount: targets.size };
}

function mapDocument(data) {
  return [
    '---', 'title: "원본 주제 지도"', '---', '',
    '문서체계 2.0의 현재 원본 주제와 연결된 위키 노트입니다. 원본에서 합쳐지거나 이동한 주제도 기존 위키 주소로 읽을 수 있습니다.', '',
    '- 원본: `source/README.md`', '',
    `현재 원본: **${data.axes.length}개 축 · ${data.sourceCount}개 노트**. 연결된 기존 위키는 ${data.targetCount}개입니다.`, '',
    ...data.axes.flatMap((axis) => [
      `## [[axes/${axis.hub}|${axis.label}]]`, '',
      `원본 ${axis.nodes.length}개. [[axes/${axis.hub}|${axis.label} 주제 열기]]`, '',
    ]),
    '## 이전 원본', '',
    '[[axes/meta|이전 Meta 주제와 보존된 위키 경로]]', '',
  ].join('\n');
}

function hubDocument(axis) {
  const mapped = axis.nodes.filter((node) => node.targets.length);
  const lines = ['---', `title: "${axis.label} 원본 주제"`, '---', '',
    `문서체계 2.0의 ${mapped.length}개 원본 노트와 기존 위키의 연결입니다.`, '',
    '[[../source-category-map|원본 주제 지도로 돌아가기]]', ''];
  for (const node of mapped) {
    const links = node.targets.map((target) => `[[../${target}|${target.split('/').at(-1)}]]`);
    lines.push(`- **${node.source}** — ${links.join(' · ')}`);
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

function verifyCategories(data) {
  const categories = new Set([...data.axes.map((axis) => axis.hub), 'meta', 'legacy']);
  const expected = data.axes.flatMap((axis) => axis.nodes.flatMap((node) =>
    node.targets.map((target) => ({ target, tag: axis.hub, label: `\`${axis.label} / ${node.source}\`` }))));
  expected.push(...data.legacy.map(({ target }) => ({ target, tag: 'legacy', label: '이전 원본 보관' })));
  const tagsIn = (text) => {
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
    return (/^tags:\s*\[([^\]]*)\]/m.exec(frontmatter)?.[1] ?? '')
      .split(',').map((tag) => tag.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
  };
  const errors = [];
  for (const { target, tag, label } of expected) {
    const text = fs.readFileSync(path.join(data.mappedRoot, `${target}.mdx`), 'utf8');
    const labels = [...text.matchAll(/^- 원본 분류:\s*(.+)$/gm)].map((match) => match[1].trim());
    const categoryTags = tagsIn(text).filter((value) => categories.has(value));
    if (labels.length !== 1 || labels[0] !== label || categoryTags.length !== 1 || categoryTags[0] !== tag) {
      errors.push(`category ${target}: expected ${label}, tag=${tag}`);
    }
  }
  const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? files(full) : entry.name.endsWith('.mdx') ? [full] : [];
  });
  for (const file of files(data.mappedRoot)) {
    const text = fs.readFileSync(file, 'utf8');
    const name = path.relative(data.mappedRoot, file);
    if (tagsIn(text).includes('meta')) errors.push(`category ${name}: retired meta tag`);
    text.split('\n').forEach((raw, index) => {
      const line = raw.replaceAll('`', '');
      const oneToOne = /(?<!\d)1:1(?!\d)\s*(?:로\s*)?(?:대응|매핑|확인)/.test(line);
      // Check managed source-mapping boilerplate and explicit present-tense claims.
      // Ordinary prose may discuss dated history, image correspondence or a correction.
      const managedMapping = /^- (?:역할|성격|상태|1:1 확인):/.test(line)
        && /원본|만다라트|카테고리/.test(line) && oneToOne;
      const claims = line.matchAll(/(?:현재(?:는|의|도)?|이 (?:노드|페이지|문서)(?:는|의|가))\s*([^.!?]{0,24}?)(8\s*[x×]\s*8\s*만다라트|8개(?:의)?\s*축|Meta\s*(?:축|폴더|아래))([^.!?]*)/gi);
      const currentObsolete = [...claims].some(([, before, , after]) => {
        const past = /과거|당시|이전|\d{4}년/.test(before)
          || /^(?:은|는|이|가|을|를)?\s*(?:이었|였)/.test(after);
        const correction = /^(?:은|는|이|가)?\s*(?:아니|아닌)/.test(after);
        return !past && !correction;
      });
      if (managedMapping || currentObsolete) errors.push(`taxonomy ${name}:${index + 1}: outdated source classification`);
    });
  }
  if (errors.length) throw new Error(`Note category verification failed:\n${errors.join('\n')}`);
}

// The KL commit just before `file` was removed, so existing citations keep the text they were written from.
function revisionBeforeRemoval(kl, file) {
  const git = (...args) => execFileSync('git', ['-C', kl, ...args], { encoding: 'utf8' }).trim();
  const removed = git('log', '-1', '--format=%H', '--diff-filter=D', 'HEAD', '--', file);
  if (!removed) throw new Error(`No removal commit for ${file}`);
  return git('rev-parse', '--verify', `${removed}^`);
}

function mdxFiles(dir) {
  return fs.readdirSync(dir, { recursive: true }).map(String)
    .filter((name) => name.endsWith('.mdx')).map((name) => path.join(dir, name));
}

// Follow notes that changed folder but kept their file name. Wiki URLs stay as they are.
// Anything ambiguous is left alone, so verify still reports it.
export function move(options = {}) {
  const loc = locations(options);
  if (!loc.sourceRoot || !fs.existsSync(loc.sourceRoot)) throw new Error('Cannot move without source inventory');
  const revisionOf = options.revisionOf
    ?? ((file) => revisionBeforeRemoval(path.resolve(loc.sourceRoot, '../..'), file));
  const manifest = JSON.parse(fs.readFileSync(loc.manifestPath, 'utf8'));
  const axes = new Map(manifest.axes.map((axis) => [axis.sourceDir, axis]));
  const mapped = manifest.axes.flatMap((axis) => axis.nodes.map((node) => `${axis.sourceDir}/${node.source}`));
  const actual = coreFiles(loc.sourceRoot, '.md');
  const base = (name) => name.split('/').pop();
  const missing = mapped.filter((name) => !actual.includes(name));
  const extra = actual.filter((name) => !mapped.includes(name));
  const moves = [];
  for (const from of missing) {
    const to = extra.filter((name) => base(name) === base(from));
    const rivals = missing.filter((name) => base(name) === base(from));
    const oldAxis = axes.get(from.split('/')[0]);
    const newAxis = to.length === 1 ? axes.get(to[0].split('/')[0]) : undefined;
    if (rivals.length !== 1 || !newAxis || oldAxis.nodes.length === 1) continue;
    const node = oldAxis.nodes.find((entry) => entry.source === base(from));
    oldAxis.nodes.splice(oldAxis.nodes.indexOf(node), 1);
    const next = newAxis.nodes.findIndex((entry) => entry.source > node.source);
    newAxis.nodes.splice(next < 0 ? newAxis.nodes.length : next, 0, node);
    moves.push({ from, to: to[0], node, oldAxis, newAxis });
  }
  if (!moves.length) return [];
  const edits = new Map();
  const edit = (file, change) => edits.set(file, change(edits.get(file) ?? fs.readFileSync(file, 'utf8')));
  for (const { from, node, oldAxis, newAxis } of moves) {
    const file = `source/shdkej-content/${from}.md`;
    const url = `https://github.com/shdkej/knowledge-lab/blob/${revisionOf(file)}/${encodeURI(file)}`;
    for (const page of mdxFiles(loc.docsRoot)) {
      edit(page, (text) => text.split('\n').map((line) => {
        const field = /^(\s*source_file:|- 원본:)\s*["'`]?(?:\[\[)?(source\/[^\]"'`|]+)(?:\]\])?["'`]?\s*$/.exec(line);
        if (!field || field[2] !== file) return line;
        return field[1] === '- 원본:' ? `- 원본: [이동 전 원문](${url})` : `${field[1]} "${url}"`;
      }).join('\n'));
    }
    for (const target of node.targets) {
      edit(path.join(loc.mappedRoot, `${target}.mdx`), (text) => text
        .replace(/^- 원본 분류:.*$/m, () => `- 원본 분류: \`${newAxis.label} / ${node.source}\``)
        .replace(/^tags:\s*\[([^\]]*)\]/m, (_, list) => {
          const tags = list.split(',').map((tag) => tag.trim()).filter(Boolean)
            .map((tag) => (tag.replace(/^["']|["']$/g, '') === oldAxis.hub ? newAxis.hub : tag));
          return `tags: [${[...new Set(tags)].join(', ')}]`;
        }));
    }
  }
  for (const [file, text] of edits) fs.writeFileSync(file, text);
  fs.writeFileSync(loc.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  generate(options);
  return moves.map(({ from, to }) => `${from} -> ${to}`);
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
  verifyCategories(data);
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
    if (command === 'move') {
      for (const line of move()) console.log(`moved ${line}`);
      process.exit(0);
    }
    const data = command === 'generate' ? generate() : command === 'verify' ? verify() : null;
    if (!data) throw new Error('Usage: node scripts/mandalart_navigation.mjs <generate|verify|move>');
    const sourceStatus = data.sourceRoot && fs.existsSync(data.sourceRoot) ? 'raw sources verified' : 'standalone: raw sources unavailable';
    console.log(`Note 2.0 navigation ${command} passed: ${data.axes.length} axes, ${data.sourceCount} source nodes, ${data.targetCount} existing pages, ${data.pending.length} pending mappings; ${sourceStatus}.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
