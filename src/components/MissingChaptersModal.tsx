import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Loader2,
  Search,
  X,
  Zap,
} from 'lucide-react';
import type {
  ResolvedSourceEntry,
  SeriesChapterEntry,
  SmartPickResult,
} from '../types/nocturne';
import {
  findManualMissingChapterOptions,
  type MissingChaptersReport,
} from '../services/seriesCompletion';

interface MissingChaptersModalProps {
  open: boolean;
  seriesTitle: string;
  primarySourceId?: string;
  primarySourceName?: string;
  missingReport: MissingChaptersReport;
  secondarySources: ResolvedSourceEntry[];
  smartPickResult?: SmartPickResult | null;
  isLoadingSources?: boolean;
  onSmartImportMissing: () => void | Promise<void>;
  onManualImportChapters: (chapters: SeriesChapterEntry[]) => void;
  onKeepAsIs: () => void;
  onClose: () => void;
}

export const MissingChaptersModal: React.FC<MissingChaptersModalProps> = ({
  open,
  seriesTitle,
  primarySourceId,
  primarySourceName,
  missingReport,
  secondarySources,
  smartPickResult,
  isLoadingSources = false,
  onSmartImportMissing,
  onManualImportChapters,
  onKeepAsIs,
  onClose,
}) => {
  const [mode, setMode] = useState<'prompt' | 'manual'>('prompt');
  const [isSmartFilling, setIsSmartFilling] = useState(false);
  const [chosenByChapter, setChosenByChapter] = useState<
    Record<number, { sourceId: string; chapter: SeriesChapterEntry }>
  >({});

  useEffect(() => {
    if (!open) {
      setMode('prompt');
      setIsSmartFilling(false);
      setChosenByChapter({});
    }
  }, [open]);

  const manualOptions = useMemo(
    () =>
      findManualMissingChapterOptions(
        missingReport.missingNumbers,
        secondarySources,
        smartPickResult,
        primarySourceId,
        seriesTitle
      ),
    [
      missingReport.missingNumbers,
      secondarySources,
      smartPickResult,
      primarySourceId,
      seriesTitle,
    ]
  );

  // Pre-select the top candidate for each missing chapter when entering manual mode
  useEffect(() => {
    if (mode !== 'manual') return;
    setChosenByChapter((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      const next: Record<number, { sourceId: string; chapter: SeriesChapterEntry }> = {};
      for (const opt of manualOptions) {
        if (opt.candidates[0]) {
          next[opt.chapterNumber] = {
            sourceId: opt.candidates[0].sourceId,
            chapter: opt.candidates[0].chapter,
          };
        }
      }
      return next;
    });
  }, [mode, manualOptions]);

  const availableSecondarySources = useMemo(() => {
    const map = new Map<string, { sourceId: string; sourceName: string; coverCount: number }>();
    for (const opt of manualOptions) {
      for (const cand of opt.candidates) {
        const prev = map.get(cand.sourceId);
        if (prev) prev.coverCount += 1;
        else
          map.set(cand.sourceId, {
            sourceId: cand.sourceId,
            sourceName: cand.sourceName,
            coverCount: 1,
          });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.coverCount - a.coverCount);
  }, [manualOptions]);

  if (!open) return null;

  const selectedChapters = Object.values(chosenByChapter).map((v) => v.chapter);

  const handleApplySourceToAll = (sourceId: string) => {
    setChosenByChapter((prev) => {
      const next = { ...prev };
      for (const opt of manualOptions) {
        const match = opt.candidates.find((c) => c.sourceId === sourceId);
        if (match) {
          next[opt.chapterNumber] = { sourceId: match.sourceId, chapter: match.chapter };
        }
      }
      return next;
    });
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Missing Chapters"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-lg max-h-[88vh] flex flex-col glass-panel-elevated rounded-t-3xl sm:rounded-3xl border border-slate-300/60 dark:border-[#2D3359] overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-200/70 dark:border-[#22263F] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-500 dark:text-amber-300 shrink-0" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
              {mode === 'prompt'
                ? `Missing ${missingReport.missingCount} ${
                    missingReport.missingCount === 1 ? 'Chapter' : 'Chapters'
                  }`
                : 'Select Sources for Missing Chapters'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close missing chapters dialog"
            className="min-w-[32px] min-h-[32px] rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-[#1E2447] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
          {mode === 'prompt' ? (
            <>
              <div className="rounded-xl p-3 bg-amber-500/10 border border-amber-500/35 space-y-1">
                <p className="text-xs font-semibold text-slate-900 dark:text-white leading-relaxed">
                  You&apos;re missing{' '}
                  <span className="font-mono-tech text-amber-700 dark:text-amber-300 font-bold">
                    {missingReport.missingCount}{' '}
                    {missingReport.missingCount === 1 ? 'chapter' : 'chapters'}
                  </span>
                  {missingReport.rangeSummary ? (
                    <>
                      {' '}
                      (
                      <span className="font-mono-tech text-amber-700 dark:text-amber-300">
                        {missingReport.rangeSummary}
                      </span>
                      )
                    </>
                  ) : null}
                  {primarySourceName ? ` on ${primarySourceName}` : ''}.
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                  Would you like to search other sources manually or use Smart Import to complete{' '}
                  <span className="font-semibold text-slate-900 dark:text-white">{seriesTitle}</span>{' '}
                  in your library?
                </p>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  disabled={isSmartFilling || isLoadingSources}
                  onClick={async () => {
                    setIsSmartFilling(true);
                    try {
                      await onSmartImportMissing();
                    } finally {
                      setIsSmartFilling(false);
                    }
                  }}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl grad-cyan text-slate-950 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 shadow-[0_6px_18px_rgba(0,242,254,0.25)]"
                >
                  {isSmartFilling || isLoadingSources ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Zap className="w-4 h-4 fill-current" />
                  )}
                  <span>
                    {isLoadingSources
                      ? 'Checking secondary sources...'
                      : 'Smart Import Missing'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={isLoadingSources}
                  onClick={() => setMode('manual')}
                  className="w-full min-h-[40px] px-3.5 py-2 rounded-xl border border-violet-500/45 bg-violet-500/12 text-violet-700 dark:text-[#D8B4FE] hover:bg-violet-500/20 font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>Search Manually</span>
                </button>

                <button
                  type="button"
                  onClick={onKeepAsIs}
                  className="w-full min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-[#2D3359] bg-white/60 dark:bg-[#141933] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A2142] font-semibold text-xs cursor-pointer"
                >
                  Keep As Is
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
                    Missing: {missingReport.rangeSummary || `${missingReport.missingCount} chapters`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setMode('prompt')}
                    className="text-[11px] font-semibold text-cyan-600 dark:text-[#00F2FE] hover:underline cursor-pointer"
                  >
                    Back
                  </button>
                </div>

                {availableSecondarySources.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-mono-tech text-slate-500 dark:text-slate-400">
                      Quick fill from:
                    </span>
                    {availableSecondarySources.map((src) => (
                      <button
                        key={src.sourceId}
                        type="button"
                        onClick={() => handleApplySourceToAll(src.sourceId)}
                        className="px-2 py-0.5 rounded-lg text-[10px] font-mono-tech font-semibold border border-cyan-500/40 bg-cyan-500/10 text-cyan-700 dark:text-[#00F2FE] hover:bg-cyan-500/20 cursor-pointer"
                      >
                        {src.sourceName} ({src.coverCount})
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {isLoadingSources ? (
                <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-cyan-500" />
                  <span>Resolving secondary sources...</span>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200/80 dark:border-[#22263F] bg-slate-50/70 dark:bg-[#080B19]/80 divide-y divide-slate-200/60 dark:divide-[#1B203A] max-h-64 overflow-y-auto">
                  {manualOptions.map((opt) => {
                    const selected = chosenByChapter[opt.chapterNumber];
                    return (
                      <div
                        key={opt.chapterNumber}
                        className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-[#192040] text-[10px] font-mono-tech font-bold text-slate-700 dark:text-cyan-300 shrink-0">
                          Ch. {opt.chapterNumber}
                        </span>

                        {opt.candidates.length === 0 ? (
                          <span className="text-[10px] font-mono-tech text-slate-400">
                            Not found on enabled sources
                          </span>
                        ) : (
                          <div className="flex flex-wrap items-center justify-end gap-1">
                            {opt.candidates.map((cand) => {
                              const isPicked = selected?.sourceId === cand.sourceId;
                              return (
                                <button
                                  key={cand.sourceId}
                                  type="button"
                                  onClick={() =>
                                    setChosenByChapter((prev) => {
                                      const next = { ...prev };
                                      if (isPicked) {
                                        delete next[opt.chapterNumber];
                                      } else {
                                        next[opt.chapterNumber] = {
                                          sourceId: cand.sourceId,
                                          chapter: cand.chapter,
                                        };
                                      }
                                      return next;
                                    })
                                  }
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-mono-tech font-semibold border cursor-pointer transition-colors ${
                                    isPicked
                                      ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-700 dark:text-[#00E676]'
                                      : 'bg-white/60 dark:bg-[#12162B] border-slate-200 dark:border-[#22263F] text-slate-600 dark:text-slate-300 hover:border-cyan-500/40'
                                  }`}
                                >
                                  {isPicked && <Check className="w-2.5 h-2.5" />}
                                  <span>{cand.sourceName}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={selectedChapters.length === 0}
                  onClick={() => onManualImportChapters(selectedChapters)}
                  className="flex-1 min-h-[40px] px-3 py-2 rounded-xl grad-cyan text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Import Selected ({selectedChapters.length})</span>
                </button>
                <button
                  type="button"
                  onClick={onKeepAsIs}
                  className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-[#2D3359] text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
