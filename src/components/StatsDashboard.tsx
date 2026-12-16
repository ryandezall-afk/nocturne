import React, { useMemo } from 'react';
import {
  Award,
  BookOpen,
  CheckCircle2,
  Clock,
  Flame,
  Headphones,
  Layers,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type { LibraryBook } from '../types/nocturne';
import {
  computeStatsSnapshot,
  formatDurationShort,
  type StatsFormatCategory,
  type UsageStatsStore,
} from '../services/usageStats';
import { BookCover } from './BookCover';

interface StatsDashboardProps {
  stats: UsageStatsStore;
  books: LibraryBook[];
  onOpenBook?: (book: LibraryBook) => void;
}

const FORMAT_THEME: Record<
  StatsFormatCategory,
  {
    accentText: string;
    barClass: string;
    badgeClass: string;
    shortLabel: string;
  }
> = {
  book: {
    accentText: 'text-cyan-600 dark:text-[#00F2FE]',
    barClass: 'grad-cyan',
    badgeClass:
      'bg-cyan-500/12 border-cyan-500/40 text-cyan-700 dark:text-[#00F2FE]',
    shortLabel: 'Book',
  },
  manga: {
    accentText: 'text-violet-600 dark:text-[#C084FC]',
    barClass: 'grad-violet',
    badgeClass:
      'bg-violet-500/12 border-violet-500/40 text-violet-700 dark:text-[#D8B4FE]',
    shortLabel: 'Manga',
  },
  'light-novel': {
    accentText: 'text-pink-600 dark:text-[#FF5CA8]',
    barClass: 'bg-gradient-to-r from-[#FF007F] to-[#A855F7]',
    badgeClass:
      'bg-pink-500/12 border-pink-500/40 text-pink-700 dark:text-[#FF79B8]',
    shortLabel: 'Light Novel',
  },
  audiobook: {
    accentText: 'text-emerald-600 dark:text-[#00E676]',
    barClass: 'grad-emerald',
    badgeClass:
      'bg-emerald-500/12 border-emerald-500/40 text-emerald-700 dark:text-[#00E676]',
    shortLabel: 'Audiobook',
  },
};

function formatCompactDate(ts?: number): string {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '';
  }
}

export const StatsDashboard: React.FC<StatsDashboardProps> = ({
  stats,
  books,
  onOpenBook,
}) => {
  const snapshot = useMemo(
    () => computeStatsSnapshot(stats, books),
    [stats, books]
  );

  const booksById = useMemo(
    () => new Map(books.map((b) => [b.id, b])),
    [books]
  );

  const maxDayMinutes = useMemo(
    () => Math.max(10, ...snapshot.last7Days.map((d) => d.minutes)),
    [snapshot.last7Days]
  );

  const totalLibraryCount = books.length;
  const totalInProgress = snapshot.formatBreakdown.reduce(
    (sum, f) => sum + f.inProgressCount,
    0
  );

  return (
    <div className="space-y-5 pb-2">
      {/* Section Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Reading &amp; Listening Stats
          </h2>
          <p className="text-xs font-mono-tech text-slate-500 dark:text-slate-400 mt-0.5">
            {totalLibraryCount} in library · {totalInProgress} in progress ·{' '}
            {snapshot.totalChaptersFinished} chapters finished
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-mono-tech font-semibold bg-amber-500/12 border border-amber-500/40 text-amber-700 dark:text-amber-300">
          <Flame className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />
          <span>
            {snapshot.currentStreakDays}d Streak
            {snapshot.longestStreakDays > snapshot.currentStreakDays
              ? ` · Best ${snapshot.longestStreakDays}d`
              : ''}
          </span>
        </span>
      </div>

      {/* Summary KPI Cards */}
      <section
        aria-label="Usage summary"
        className="grid grid-cols-2 lg:grid-cols-5 gap-3"
      >
        {/* Total Listening Time */}
        <article className="glass-panel-elevated rounded-2xl p-4 border border-emerald-500/35 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Listening Time
            </span>
            <Headphones className="w-4 h-4 text-emerald-600 dark:text-[#00E676]" />
          </div>
          <p className="text-xl sm:text-2xl font-extrabold font-mono-tech text-slate-900 dark:text-white">
            {formatDurationShort(snapshot.totalListeningSeconds)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            Audio playback logged
          </p>
        </article>

        {/* Total Reading Time / Pages */}
        <article className="glass-panel-elevated rounded-2xl p-4 border border-cyan-500/35 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Reading Time
            </span>
            <BookOpen className="w-4 h-4 text-cyan-600 dark:text-[#00F2FE]" />
          </div>
          <p className="text-xl sm:text-2xl font-extrabold font-mono-tech text-slate-900 dark:text-white">
            {formatDurationShort(snapshot.totalReadingSeconds)}
          </p>
          <p className="text-[11px] font-mono-tech text-cyan-600 dark:text-[#00F2FE] truncate">
            {snapshot.totalPagesRead.toLocaleString()} pages turned
          </p>
        </article>

        {/* Books & Manga Completed */}
        <article className="glass-panel-elevated rounded-2xl p-4 border border-violet-500/35 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Books &amp; Manga
            </span>
            <CheckCircle2 className="w-4 h-4 text-violet-600 dark:text-[#C084FC]" />
          </div>
          <p className="text-xl sm:text-2xl font-extrabold font-mono-tech text-slate-900 dark:text-white">
            {snapshot.booksAndMangaCompleted}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            Completed titles
          </p>
        </article>

        {/* Audiobooks Completed */}
        <article className="glass-panel-elevated rounded-2xl p-4 border border-emerald-500/30 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Audiobooks
            </span>
            <Award className="w-4 h-4 text-emerald-500 dark:text-[#00E676]" />
          </div>
          <p className="text-xl sm:text-2xl font-extrabold font-mono-tech text-slate-900 dark:text-white">
            {snapshot.audiobooksCompleted}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            Finished listens
          </p>
        </article>

        {/* Current Daily Streak */}
        <article className="col-span-2 lg:col-span-1 glass-panel-elevated rounded-2xl p-4 border border-amber-500/35 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Daily Streak
            </span>
            <Flame className="w-4 h-4 text-amber-500 dark:text-amber-400" />
          </div>
          <p className="text-xl sm:text-2xl font-extrabold font-mono-tech text-slate-900 dark:text-white">
            {snapshot.currentStreakDays}{' '}
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {snapshot.currentStreakDays === 1 ? 'day' : 'days'}
            </span>
          </p>
          <p className="text-[11px] font-mono-tech text-amber-600 dark:text-amber-300 truncate">
            Best: {snapshot.longestStreakDays}d · {snapshot.activeDaysCount} active
          </p>
        </article>
      </section>

      {/* 7-Day Activity Strip + Format Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        {/* Format Breakdown */}
        <section className="glass-panel rounded-2xl p-4 sm:p-5 space-y-4 border border-slate-200/80 dark:border-[#22263F]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-cyan-600 dark:text-[#00F2FE]" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Format Breakdown
              </h3>
            </div>
            <span className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
              In Progress vs. Finished
            </span>
          </div>

          <div className="space-y-3">
            {snapshot.formatBreakdown.map((item) => {
              const style = FORMAT_THEME[item.category];
              const completionPct =
                item.totalTitles > 0
                  ? Math.round((item.completedCount / item.totalTitles) * 100)
                  : 0;
              return (
                <div
                  key={item.category}
                  className="rounded-xl p-3 bg-white/60 dark:bg-[#0D1122]/85 border border-slate-200/80 dark:border-[#22263F] space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`text-xs sm:text-sm font-bold ${style.accentText}`}>
                        {item.label}
                      </span>
                      <span className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
                        {item.completedCount} done · {item.inProgressCount} active
                      </span>
                    </div>
                    <span className="text-[11px] font-mono-tech font-semibold text-slate-700 dark:text-slate-200 shrink-0">
                      {item.avgDailyMinutes > 0
                        ? `${item.avgDailyMinutes}m/day`
                        : formatDurationShort(item.timeSeconds)}
                    </span>
                  </div>

                  <div className="h-1.5 rounded-full bg-slate-200 dark:bg-[#1B2040] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${style.barClass}`}
                      style={{
                        width: `${
                          item.totalTitles === 0
                            ? 0
                            : Math.max(
                                item.completedCount > 0 || item.inProgressCount > 0 ? 8 : 0,
                                completionPct
                              )
                        }%`,
                      }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
                    <span>{item.chaptersFinished} chapters finished</span>
                    <span>
                      {item.category === 'audiobook'
                        ? `${formatDurationShort(item.timeSeconds)} listened`
                        : `${formatDurationShort(item.timeSeconds)} · ${item.pagesRead.toLocaleString()}p`}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Right Column: 7-Day Activity & Recently Completed / Most Active */}
        <div className="space-y-5">
          {/* Last 7 Days Pulse */}
          <section className="glass-panel rounded-2xl p-4 sm:p-5 space-y-3.5 border border-slate-200/80 dark:border-[#22263F]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-[#00E676]" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Last 7 Days Activity
                </h3>
              </div>
              <span className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
                {snapshot.last7Days.filter((d) => d.active).length}/7 active days
              </span>
            </div>

            <div className="grid grid-cols-7 gap-2 items-end h-24 pt-2">
              {snapshot.last7Days.map((day) => {
                const heightPct = day.minutes > 0
                  ? Math.max(18, Math.round((day.minutes / maxDayMinutes) * 100))
                  : day.active
                  ? 22
                  : 10;
                return (
                  <div
                    key={day.dateKey}
                    className="flex flex-col items-center justify-end h-full gap-1.5"
                    title={`${day.dateKey}: ${day.minutes} min`}
                  >
                    <div className="w-full flex-1 flex items-end justify-center">
                      <div
                        className={`w-full max-w-[26px] rounded-t-lg transition-all ${
                          day.active
                            ? 'grad-cyan shadow-[0_0_12px_rgba(0,242,254,0.28)]'
                            : 'bg-slate-200/80 dark:bg-[#1A203D]'
                        }`}
                        style={{ height: `${heightPct}%` }}
                      />
                    </div>
                    <span className="text-[10px] font-mono-tech text-slate-500 dark:text-slate-400">
                      {day.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Recently Completed / Most Active Titles */}
          <section className="glass-panel rounded-2xl p-4 sm:p-5 space-y-3 border border-slate-200/80 dark:border-[#22263F]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-violet-600 dark:text-[#C084FC]" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Recently Completed &amp; Active
                </h3>
              </div>
              <span className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
                {snapshot.recentTitles.length} tracked
              </span>
            </div>

            {snapshot.recentTitles.length === 0 ? (
              <div className="rounded-xl p-5 bg-white/50 dark:bg-[#0D1122]/80 border border-slate-200/70 dark:border-[#22263F] text-center space-y-1.5">
                <Clock className="w-6 h-6 mx-auto text-slate-400" />
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  No reading or listening sessions yet
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Open any book, manga, or audiobook to start logging time, pages, and streaks automatically.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {snapshot.recentTitles.map((item) => {
                  const style = FORMAT_THEME[item.formatCategory];
                  const libBook = booksById.get(item.bookId);
                  const canOpen = Boolean(libBook && onOpenBook);
                  return (
                    <button
                      key={item.bookId}
                      type="button"
                      disabled={!canOpen}
                      onClick={() => {
                        if (libBook && onOpenBook) onOpenBook(libBook);
                      }}
                      className={`w-full text-left rounded-xl p-2.5 bg-white/60 dark:bg-[#0D1122]/85 border border-slate-200/80 dark:border-[#22263F] flex items-center gap-3 transition-colors ${
                        canOpen
                          ? 'hover:border-cyan-500/55 dark:hover:border-[#00F2FE]/55 cursor-pointer'
                          : 'cursor-default'
                      }`}
                    >
                      <BookCover
                        theme={item.coverTheme}
                        title={item.title}
                        author={item.author}
                        imageUrl={item.coverImageUrl}
                        compact
                        className="w-10 h-14 rounded-lg shrink-0 border border-white/15"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`px-1.5 py-0.5 rounded-md border text-[9px] font-mono-tech font-bold uppercase ${style.badgeClass}`}
                          >
                            {style.shortLabel}
                          </span>
                          {item.isCompleted && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-mono-tech font-semibold text-emerald-600 dark:text-[#00E676]">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>
                                {item.completedAt
                                  ? `Done ${formatCompactDate(item.completedAt)}`
                                  : 'Done'}
                              </span>
                            </span>
                          )}
                        </div>
                        <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                          {item.title}
                        </p>
                        <p className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400 truncate">
                          {item.timeSeconds > 0
                            ? `${formatDurationShort(item.timeSeconds)} spent`
                            : `${item.progress}% progress`}
                          {item.pagesRead > 0 ? ` · ${item.pagesRead}p` : ''}
                          {item.chaptersFinished > 0
                            ? ` · ${item.chaptersFinished} ch`
                            : ''}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
