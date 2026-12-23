import Link from 'next/link';
import { getRecentChanges, type FileDiff } from '@/lib/recent-changes';

const statusLabel = {
  added: '추가',
  modified: '수정',
  deleted: '삭제',
  renamed: '이동',
} as const;

function ChangedLines({ diff }: { diff: FileDiff }) {
  if (diff.hunks.length === 0) return null;

  return (
    <details className="group mt-3">
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm text-fd-muted-foreground hover:text-fd-foreground [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="transition-transform group-open:rotate-90 motion-reduce:transition-none">›</span>
        <span className="font-medium">변경된 부분</span>
        <span className="tabular-nums">
          <span className="sr-only">추가 </span>+{diff.added}
          <span className="sr-only">줄, 삭제 </span> −{diff.removed}
          <span className="sr-only">줄</span>
        </span>
      </summary>
      <div className="mt-2 overflow-hidden rounded-lg border border-fd-border text-sm leading-6">
        {diff.hunks.map((hunk, hunkIndex) => (
          <div key={hunkIndex} className="border-t border-fd-border first:border-t-0">
            <p className="bg-fd-muted px-3 py-1 text-xs tabular-nums text-fd-muted-foreground">{hunk.line}행</p>
            {hunk.lines.map(({ type, parts: [start, changed, end] }, lineIndex) => {
              const added = type === 'added';
              const Line = added ? 'ins' : 'del';
              return (
                <Line key={lineIndex} className={`flex gap-2 px-3 py-0.5 text-fd-foreground no-underline ${added ? 'bg-green-500/10' : 'bg-red-500/10'}`}>
                  <span aria-hidden="true" className="w-3 shrink-0 select-none text-fd-muted-foreground">{added ? '+' : '−'}</span>
                  <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {start}
                    {changed && <mark className={`rounded-sm text-inherit ${added ? 'bg-green-500/30' : 'bg-red-500/30'}`}>{changed}</mark>}
                    {end}
                  </span>
                </Line>
              );
            })}
          </div>
        ))}
        {diff.hiddenLines > 0 && (
          <p className="border-t border-fd-border px-3 py-2 text-fd-muted-foreground">변경이 많아 {diff.hiddenLines}줄은 생략했습니다.</p>
        )}
      </div>
    </details>
  );
}

export default function RecentChangesPage() {
  const changes = getRecentChanges();

  return (
    <main className="[grid-area:main] mx-auto w-full max-w-4xl px-6 py-16 sm:py-24">
      <p className="text-sm font-medium text-fd-muted-foreground">Git 변경 이력</p>
      <h1 className="mt-3 text-4xl font-semibold tracking-tight sm:text-5xl">최근 변경된 파일</h1>
      <p className="mt-5 max-w-2xl text-base leading-7 text-fd-muted-foreground">
        최근 커밋에서 바뀐 위키 문서를 파일 단위로 모았습니다. 같은 파일은 가장 최근 변경만 표시하며, ‘변경된 부분’을 누르면 바뀐 줄만 볼 수 있습니다.
      </p>

      {changes.length === 0 ? (
        <p className="mt-12 text-fd-muted-foreground">표시할 변경 파일이 없습니다.</p>
      ) : (
        <ol className="mt-12 divide-y divide-fd-border border-y border-fd-border">
          {changes.map((change) => (
            <li key={change.path} className="py-5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-fd-muted-foreground">
                <span className="font-medium text-fd-foreground">{statusLabel[change.status]}</span>
                <time dateTime={change.date}>{change.date}</time>
                <span className="truncate">{change.subject}</span>
              </div>
              {change.url ? (
                <Link href={change.url} className="mt-2 block break-all text-lg font-medium text-fd-foreground underline decoration-fd-muted-foreground/40 underline-offset-4 hover:decoration-fd-foreground">
                  {change.path}
                </Link>
              ) : (
                <p className="mt-2 break-all text-lg font-medium text-fd-muted-foreground line-through">{change.path}</p>
              )}
              <ChangedLines diff={change.diff} />
            </li>
          ))}
        </ol>
      )}
    </main>
  );
}
