import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const repoRoot = process.cwd();
const docsRoot = path.join(repoRoot, 'content/docs');
const maxCommits = 20;
const maxFiles = 30;
const maxDeletedFiles = 5;
const maxDiffLines = 200;

export type DiffLine = {
  type: 'added' | 'removed';
  /** Unchanged start, changed middle, unchanged end. */
  parts: [string, string, string];
};

export type DiffHunk = { line: number; lines: DiffLine[] };

export type FileDiff = {
  added: number;
  removed: number;
  hunks: DiffHunk[];
  hiddenLines: number;
};

export type RecentChange = {
  path: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  date: string;
  subject: string;
  url?: string;
  diff: FileDiff;
};

function git(args: string[]) {
  return execFileSync('git', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

function toStatus(code: string): RecentChange['status'] {
  if (code.startsWith('A')) return 'added';
  if (code.startsWith('D')) return 'deleted';
  if (code.startsWith('R')) return 'renamed';
  return 'modified';
}

function toDocumentUrl(filePath: string): string {
  const withoutExtension = filePath.replace(/\.mdx$/, '');
  const withoutIndex = withoutExtension.replace(/(?:^|\/)index$/, '');
  const segments = withoutIndex.split('/').filter(Boolean).map(encodeURIComponent);
  return `/docs/${segments.join('/')}`;
}

/** Replace link targets with their text; long pinned URLs drown the prose. */
function withoutLinkTargets(text: string) {
  return text.replace(/\[([^\]]*)\]\([^)\s]*\)/g, '$1');
}

function splitChanged(text: string, other: string): DiffLine['parts'] {
  const a = [...text];
  const b = [...other];
  const limit = Math.min(a.length, b.length);
  let start = 0;
  while (start < limit && a[start] === b[start]) start++;
  let end = 0;
  while (end < limit - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return [a.slice(0, start).join(''), a.slice(start, a.length - end).join(''), a.slice(a.length - end).join('')];
}

function toHunk(line: number, removed: string[], added: string[]): DiffHunk {
  const shortRemoved = removed.map(withoutLinkTargets);
  const shortAdded = added.map(withoutLinkTargets);
  // Keep the targets when they are the change itself.
  const onlyTargetsChanged = shortRemoved.some((text) => shortAdded.includes(text));
  const before = onlyTargetsChanged ? removed : shortRemoved;
  const after = onlyTargetsChanged ? added : shortAdded;
  const paired = before.length === after.length;
  const toLines = (type: DiffLine['type'], texts: string[], others: string[]) =>
    texts.map((text, index): DiffLine => ({
      type,
      parts: paired ? splitChanged(text, others[index]) : [text, '', ''],
    }));

  return {
    line,
    lines: [...toLines('removed', before, after), ...toLines('added', after, before)]
      .filter((entry) => entry.parts.join('').trim() !== ''),
  };
}

function getFileDiff(commit: string, filePath: string): FileDiff {
  const patch = git(['diff-tree', '--root', '--no-commit-id', '-r', '-p', '-U0', commit, '--', filePath]);
  const diff: FileDiff = { added: 0, removed: 0, hunks: [], hiddenLines: 0 };
  let shown = 0;

  // The text before the first hunk header is file metadata.
  for (const block of patch.split(/^(?=@@ )/m).slice(1)) {
    const [header, ...body] = block.split('\n');
    const line = Number(/\+(\d+)/.exec(header)?.[1] ?? 0);
    const removed = body.filter((text) => text.startsWith('-')).map((text) => text.slice(1));
    const added = body.filter((text) => text.startsWith('+')).map((text) => text.slice(1));
    diff.removed += removed.length;
    diff.added += added.length;

    const hunk = toHunk(line, removed, added);
    const lines = hunk.lines.slice(0, maxDiffLines - shown);
    diff.hiddenLines += hunk.lines.length - lines.length;
    shown += lines.length;
    if (lines.length > 0) diff.hunks.push({ line, lines });
  }

  return diff;
}

export function getRecentChanges(): RecentChange[] {
  try {
    const commits = git(['log', `-${maxCommits}`, '--format=%H', '--', 'content/docs'])
      .split('\n')
      .filter(Boolean);
    const changes = new Map<string, Omit<RecentChange, 'diff'> & { commit: string; file: string }>();

    for (const commit of commits) {
      const [date, subject] = git(['show', '-s', '--format=%cs%x1f%s', commit]).split('\x1f');
      const files = git(['diff-tree', '--no-commit-id', '--name-status', '-r', commit, '--', 'content/docs'])
        .split('\n')
        .filter(Boolean);

      for (const file of files) {
        const [code, firstPath, renamedPath] = file.split('\t');
        const relativePath = renamedPath ?? firstPath;
        if (!relativePath?.endsWith('.mdx') || changes.has(relativePath)) continue;

        const absolutePath = path.join(repoRoot, relativePath);
        changes.set(relativePath, {
          commit,
          file: relativePath,
          path: relativePath.replace(/^content\/docs\//, ''),
          status: toStatus(code),
          date,
          subject,
          url: fs.existsSync(absolutePath) ? toDocumentUrl(relativePath.replace(/^content\/docs\//, '')) : undefined,
        });
      }
    }

    const allChanges = [...changes.values()];
    const recentChanges = allChanges.slice(0, maxFiles);
    const recentDeleted = allChanges
      .filter((change) => change.status === 'deleted')
      .slice(0, maxDeletedFiles);

    return [...recentChanges, ...recentDeleted.filter((change) => !recentChanges.includes(change))]
      .map(({ commit, file, ...change }) => ({ ...change, diff: getFileDiff(commit, file) }));
  } catch {
    return [];
  }
}
