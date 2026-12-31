'use client';

import { useEffect, useRef } from 'react';
import { CheckCircle2, Eye, EyeOff } from 'lucide-react';
import type { ShadowSentence } from '@/lib/transcript';
import { formatTime } from '@/lib/transcript';
import type { SentenceResultRecord } from '@/lib/storage';

interface TranscriptRailProps {
  sentences: ShadowSentence[];
  currentIndex: number;
  results: Record<number, SentenceResultRecord>;
  blindMode: boolean;
  onToggleBlindMode: () => void;
  onSelectSentence: (index: number) => void;
}

export function TranscriptRail({
  sentences,
  currentIndex,
  results,
  blindMode,
  onToggleBlindMode,
  onSelectSentence,
}: TranscriptRailProps) {
  const activeItemRef = useRef<HTMLButtonElement | null>(null);
  const completedCount = Object.keys(results).length;

  useEffect(() => {
    activeItemRef.current?.scrollIntoView({
      block: 'nearest',
      behavior: 'smooth',
    });
  }, [currentIndex]);

  return (
    <aside className="sf-panel flex min-h-0 flex-col overflow-hidden rounded-2xl">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-900/10 px-4 py-3 dark:border-white/10">
        <div className="flex items-center gap-2.5">
          <h2 className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Danh sách câu
          </h2>
          <span className="font-mono-tabular rounded-full bg-slate-900/6 px-2 py-0.5 text-xs text-slate-600 dark:bg-white/10 dark:text-slate-300">
            {completedCount > 0 ? `${completedCount}/${sentences.length}` : `${sentences.length} câu`}
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleBlindMode}
          aria-pressed={blindMode}
          aria-label={blindMode ? 'Hiện văn bản phụ đề' : 'Ẩn văn bản để luyện nghe chay'}
          className="sf-press flex cursor-pointer items-center gap-1.5 rounded-full border border-slate-900/10 bg-slate-900/5 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-900/10 dark:border-white/10 dark:bg-white/6 dark:text-slate-200 dark:hover:bg-white/12"
        >
          {blindMode ? <Eye className="size-3.5" aria-hidden="true" /> : <EyeOff className="size-3.5" aria-hidden="true" />}
          <span>{blindMode ? 'Hiện chữ' : 'Ẩn chữ'}</span>
        </button>
      </div>

      <div className="sf-scroll min-h-0 flex-1 overflow-y-auto p-2">
        <ol className="flex flex-col gap-1">
          {sentences.map((sentence, idx) => {
            const isActive = idx === currentIndex;
            const res = results[sentence.id];

            return (
              <li key={sentence.id}>
                <button
                  ref={isActive ? activeItemRef : null}
                  type="button"
                  onClick={() => onSelectSentence(idx)}
                  aria-current={isActive ? 'step' : undefined}
                  className={[
                    'sf-press group flex w-full cursor-pointer items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors',
                    isActive
                      ? 'bg-sky-500/14 ring-1 ring-sky-500/35 dark:bg-sky-400/14 dark:ring-sky-400/35'
                      : 'hover:bg-slate-900/5 dark:hover:bg-white/6',
                  ].join(' ')}
                >
                  <span
                    className={[
                      'font-mono-tabular mt-0.5 shrink-0 text-xs font-medium',
                      isActive
                        ? 'text-sky-600 dark:text-sky-300'
                        : 'text-slate-500 dark:text-slate-400',
                    ].join(' ')}
                  >
                    {formatTime(sentence.startSec)}
                  </span>

                  <span
                    className={[
                      'min-w-0 flex-1 text-sm leading-relaxed',
                      isActive
                        ? 'font-medium text-slate-950 dark:text-white'
                        : 'text-slate-700 dark:text-slate-300',
                      blindMode && !res ? 'select-none blur-[5px] transition-[filter] duration-200 group-hover:blur-none' : '',
                    ].join(' ')}
                  >
                    {sentence.text}
                  </span>

                  {res && (
                    <span
                      className={[
                        'font-mono-tabular mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold',
                        res.score >= 80
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : res.score >= 55
                            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                            : 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
                      ].join(' ')}
                    >
                      <CheckCircle2 className="size-3" aria-hidden="true" />
                      {res.score}%
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </aside>
  );
}
