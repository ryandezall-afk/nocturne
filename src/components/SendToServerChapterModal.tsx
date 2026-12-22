import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  CheckSquare,
  Hash,
  ListChecks,
  Loader2,
  Minus,
  Plus,
  Server,
  Square,
  X,
} from 'lucide-react';
import type { CoverTheme, MediaKind } from '../types/nocturne';
import {
  getRemainingChapters,
  isChapterAlreadySent,
  selectNextUnsentChapters,
  type ServerChapterEntry,
} from '../services/serverChapterRequests';
import { BookCover } from './BookCover';

export interface SendToServerChapterModalProps {
  open: boolean;
  title: string;
  author?: string;
  kind: MediaKind;
  coverImageUrl?: string;
  coverTheme?: CoverTheme;
  backendName: string;
  chapters: ServerChapterEntry[];
  loadingChapters?: boolean;
  alreadySentIds: string[];
  defaultPickStyle: 'count' | 'individual';
  defaultCount: number;
  onSavePreference?: (patch: { pickStyle: 'count' | 'individual'; defaultCount: number }) => void;
  onConfirm: (selectedChapters: ServerChapterEntry[]) => void;
  onClose: () => void;
}

const PRESET_COUNTS = [5, 10, 25, 50];

export const SendToServerChapterModal: React.FC<SendToServerChapterModalProps> = ({
  open,
  title,
  author,
  kind,
  coverImageUrl,
  coverTheme = 'neuromancer',
  backendName,
  chapters,
  loadingChapters = false,
  alreadySentIds,
  defaultPickStyle,
  defaultCount,
  onSavePreference,
  onConfirm,
  onClose,
}) => {
  const [pickStyle, setPickStyle] = useState<'count' | 'individual'>(defaultPickStyle);
  const [countValue, setCountValue] = useState<number>(Math.max(1, defaultCount || 10));
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [rememberAsDefault, setRememberAsDefault] = useState<boolean>(true);

  const sentSet = useMemo(() => new Set(alreadySentIds), [alreadySentIds]);

  const remainingChapters = useMemo(
    () => getRemainingChapters(chapters, sentSet),
    [chapters, sentSet]
  );

  const sentCount = useMemo(
    () => chapters.filter((ch) => isChapterAlreadySent(ch, sentSet)).length,
    [chapters, sentSet]
  );

  const unitSingular =
    kind === 'audiobook' ? 'chapter' : kind === 'series' ? 'volume' : 'chapter';
  const unitPlural =
    kind === 'audiobook' ? 'chapters' : kind === 'series' ? 'volumes' : 'chapters';

  useEffect(() => {
    if (!open) return;
    setPickStyle(defaultPickStyle);
    const maxAvail = Math.max(1, remainingChapters.length || chapters.length || 1);
    const initialCount = Math.min(Math.max(1, defaultCount || 10), maxAvail);
    setCountValue(initialCount);

    // Pre-populate individual selection with the next N unsent chapters
    const initialSlice = selectNextUnsentChapters(chapters, sentSet, initialCount);
    setSelectedIds(new Set(initialSlice.map((c) => c.id)));
  }, [open, defaultPickStyle, defaultCount, chapters, remainingChapters.length, sentSet]);

  const effectiveSelected = useMemo(() => {
    if (chapters.length <= 1) {
      return chapters;
    }
    if (pickStyle === 'count') {
      if (remainingChapters.length > 0) {
        return selectNextUnsentChapters(chapters, sentSet, countValue);
      }
      return chapters.slice(0, Math.min(countValue, chapters.length));
    }
    return chapters.filter((c) => selectedIds.has(c.id));
  }, [chapters, pickStyle, remainingChapters.length, sentSet, countValue, selectedIds]);

  if (!open) return null;

  const maxCount = Math.max(
    1,
    remainingChapters.length > 0 ? remainingChapters.length : chapters.length
  );
  const clampedCount = Math.min(Math.max(1, countValue), maxCount);
  const isSingleItem = !loadingChapters && chapters.length <= 1;

  const toggleChapter = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleConfirm = () => {
    if (effectiveSelected.length === 0) return;
    if (rememberAsDefault && onSavePreference && chapters.length > 1) {
      onSavePreference({ pickStyle, defaultCount: clampedCount });
    }
    onConfirm(effectiveSelected);
  };

  const previewRangeLabel = (() => {
    if (effectiveSelected.length === 0) return 'No chapters selected';
    if (effectiveSelected.length === 1) return effectiveSelected[0].title;
    const first = effectiveSelected[0];
    const last = effectiveSelected[effectiveSelected.length - 1];
    return `${first.numberLabel || first.title} → ${last.numberLabel || last.title}`;
  })();

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg glass-panel-elevated rounded-t-3xl sm:rounded-3xl border border-violet-500/35 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-200/80 dark:border-[#22263F] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BookCover
              theme={coverTheme}
              title={title}
              author={author || ''}
              imageUrl={coverImageUrl}
              className="w-10 h-14 rounded-lg shrink-0 border border-violet-400/35"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-500/35 text-[10px] font-mono-tech font-bold text-violet-700 dark:text-[#D8B4FE]">
                  <Server className="w-2.5 h-2.5" />
                  <span>{backendName}</span>
                </span>
                {sentCount > 0 && chapters.length > 1 && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-mono-tech font-bold text-emerald-700 dark:text-[#00E676]">
                    <CheckCircle2 className="w-2.5 h-2.5" />
                    <span>
                      {sentCount}/{chapters.length} sent
                    </span>
                  </span>
                )}
              </div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate mt-1">
                {title}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {loadingChapters
                  ? `Loading ${unitPlural} from ${backendName}...`
                  : isSingleItem
                    ? `Ready to queue on ${backendName}`
                    : remainingChapters.length > 0
                      ? `${remainingChapters.length} unsent ${remainingChapters.length === 1 ? unitSingular : unitPlural} available`
                      : `All ${chapters.length} ${unitPlural} already sent — select any to re-send`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-[#1C2242] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4 overflow-y-auto flex-1">
          {loadingChapters ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="w-6 h-6 animate-spin text-violet-500" />
              <span>Fetching chapter list from {backendName}...</span>
            </div>
          ) : isSingleItem ? (
            <div className="rounded-2xl border border-violet-500/30 bg-violet-500/8 p-3.5 space-y-1.5">
              <p className="text-xs font-semibold text-slate-900 dark:text-white">
                {chapters[0]?.title || title}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                This release is a single full {kind === 'audiobook' ? 'audiobook' : 'book'} file. Press below to send it to {backendName}.
              </p>
            </div>
          ) : (
            <>
              {/* Mode Switcher: How Many vs Pick Individual */}
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-[#0B0F24] border border-slate-200 dark:border-[#22263F]">
                <button
                  type="button"
                  onClick={() => setPickStyle('count')}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    pickStyle === 'count'
                      ? 'grad-violet text-white shadow'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Hash className="w-3.5 h-3.5" />
                  <span>How Many</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPickStyle('individual')}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    pickStyle === 'individual'
                      ? 'grad-violet text-white shadow'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <ListChecks className="w-3.5 h-3.5" />
                  <span>Pick Individual</span>
                </button>
              </div>

              {pickStyle === 'count' ? (
                <div className="space-y-3">
                  {/* Quick Presets */}
                  <div className="flex flex-wrap gap-1.5">
                    {PRESET_COUNTS.filter((n) => n < maxCount).map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setCountValue(n)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-mono-tech font-bold border transition-colors cursor-pointer ${
                          clampedCount === n
                            ? 'bg-violet-500/20 border-violet-500 text-violet-700 dark:text-[#D8B4FE]'
                            : 'bg-white/60 dark:bg-[#111630] border-slate-200 dark:border-[#252B4D] text-slate-700 dark:text-slate-300 hover:border-violet-500/50'
                        }`}
                      >
                        {sentCount > 0 ? `Next ${n}` : `First ${n}`}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setCountValue(maxCount)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-mono-tech font-bold border transition-colors cursor-pointer ${
                        clampedCount === maxCount
                          ? 'bg-emerald-500/20 border-emerald-500 text-emerald-700 dark:text-[#00E676]'
                          : 'bg-white/60 dark:bg-[#111630] border-slate-200 dark:border-[#252B4D] text-slate-700 dark:text-slate-300 hover:border-emerald-500/50'
                      }`}
                    >
                      {sentCount > 0 ? `All Remaining (${maxCount})` : `All (${maxCount})`}
                    </button>
                  </div>

                  {/* Stepper Input */}
                  <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-[#22263F] bg-slate-50/70 dark:bg-[#0B0F24]/90 p-3">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      {sentCount > 0 ? `Next unsent ${unitPlural}:` : `Number of ${unitPlural}:`}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setCountValue((c) => Math.max(1, c - 1))}
                        aria-label="Decrease count"
                        className="w-8 h-8 rounded-lg border border-slate-200 dark:border-[#2A3158] bg-white dark:bg-[#141A36] flex items-center justify-center text-slate-700 dark:text-slate-200 hover:border-violet-500/50 cursor-pointer"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="number"
                        min={1}
                        max={maxCount}
                        value={clampedCount}
                        onChange={(e) => {
                          const parsed = parseInt(e.target.value, 10);
                          if (Number.isFinite(parsed)) {
                            setCountValue(Math.min(Math.max(1, parsed), maxCount));
                          }
                        }}
                        className="w-16 h-8 text-center rounded-lg border border-slate-200 dark:border-[#2A3158] bg-white dark:bg-[#141A36] text-xs font-mono-tech font-bold text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
                      />
                      <button
                        type="button"
                        onClick={() => setCountValue((c) => Math.min(maxCount, c + 1))}
                        aria-label="Increase count"
                        className="w-8 h-8 rounded-lg border border-slate-200 dark:border-[#2A3158] bg-white dark:bg-[#141A36] flex items-center justify-center text-slate-700 dark:text-slate-200 hover:border-violet-500/50 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Preview */}
                  <div className="rounded-xl border border-violet-500/30 bg-violet-500/8 px-3 py-2 text-[11px] font-mono-tech text-violet-800 dark:text-[#D8B4FE]">
                    Will send <span className="font-bold">{effectiveSelected.length}</span>{' '}
                    {effectiveSelected.length === 1 ? unitSingular : unitPlural}:{' '}
                    <span className="opacity-90">{previewRangeLabel}</span>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  {/* Individual Quick Actions */}
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const next10 = selectNextUnsentChapters(chapters, sentSet, 10);
                          setSelectedIds(new Set(next10.map((c) => c.id)));
                        }}
                        className="px-2.5 py-1 rounded-lg text-[10px] font-mono-tech font-bold border border-violet-500/40 bg-violet-500/12 text-violet-700 dark:text-[#D8B4FE] cursor-pointer"
                      >
                        Next 10 Unsent
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const target =
                            remainingChapters.length > 0 ? remainingChapters : chapters;
                          setSelectedIds(new Set(target.map((c) => c.id)));
                        }}
                        className="px-2.5 py-1 rounded-lg text-[10px] font-mono-tech font-bold border border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-[#00E676] cursor-pointer"
                      >
                        {remainingChapters.length > 0 ? 'All Remaining' : 'Select All'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedIds(new Set())}
                        className="px-2.5 py-1 rounded-lg text-[10px] font-mono-tech font-semibold border border-slate-200 dark:border-[#262C4E] text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                    <span className="text-[10px] font-mono-tech text-slate-500 dark:text-slate-400">
                      {selectedIds.size} selected
                    </span>
                  </div>

                  {/* Checklist */}
                  <div className="rounded-xl border border-slate-200 dark:border-[#22263F] bg-slate-50/70 dark:bg-[#080B19]/85 divide-y divide-slate-200/60 dark:divide-[#1B203A] max-h-60 overflow-y-auto">
                    {chapters.map((ch) => {
                      const checked = selectedIds.has(ch.id);
                      const sent = isChapterAlreadySent(ch, sentSet);
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => toggleChapter(ch.id)}
                          className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                            checked
                              ? 'bg-violet-500/12 dark:bg-[#1A1538]'
                              : 'hover:bg-slate-100 dark:hover:bg-[#111630]'
                          }`}
                        >
                          <div className="min-w-0 flex-1 flex items-center gap-2">
                            <span className="shrink-0 text-violet-600 dark:text-[#D8B4FE]">
                              {checked ? (
                                <CheckSquare className="w-4 h-4" />
                              ) : (
                                <Square className="w-4 h-4 text-slate-400" />
                              )}
                            </span>
                            {ch.numberLabel && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-[#192040] text-[10px] font-mono-tech font-bold text-slate-700 dark:text-cyan-300 shrink-0">
                                {ch.numberLabel}
                              </span>
                            )}
                            <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                              {ch.title}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {ch.durationLabel && (
                              <span className="text-[10px] font-mono-tech text-slate-400">
                                {ch.durationLabel}
                              </span>
                            )}
                            {sent && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-700 dark:text-[#00E676] text-[9px] font-mono-tech font-semibold">
                                <Check className="w-2.5 h-2.5" />
                                <span>Sent</span>
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Remember Setting */}
              <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberAsDefault}
                  onChange={(e) => setRememberAsDefault(e.target.checked)}
                  className="rounded border-slate-300 dark:border-[#2E3660] text-violet-600 focus:ring-violet-500"
                />
                <span>
                  Save this preference as my default ({pickStyle === 'count' ? `${clampedCount} ${unitPlural}` : 'pick individual'})
                </span>
              </label>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-slate-200/80 dark:border-[#22263F] flex items-center justify-end gap-2 bg-white/50 dark:bg-[#0A0E22]/90">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-[#2D3359] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#161C3B] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={loadingChapters || effectiveSelected.length === 0}
            onClick={handleConfirm}
            className="min-h-[40px] px-4 py-2 rounded-xl grad-violet text-white text-xs font-bold flex items-center gap-1.5 shadow-[0_6px_20px_rgba(127,0,255,0.3)] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
          >
            <Server className="w-3.5 h-3.5" />
            <span>
              {isSingleItem
                ? `Send to ${backendName}`
                : `Send ${effectiveSelected.length} ${effectiveSelected.length === 1 ? unitSingular : unitPlural} to ${backendName}`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
