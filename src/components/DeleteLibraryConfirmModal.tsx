import React from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import type { LibraryBook } from '../types/nocturne';
import { isBookOffline } from '../services/librarySync';

interface DeleteLibraryConfirmModalProps {
  book: LibraryBook | null;
  isSignedIn?: boolean;
  onCancel: () => void;
  onConfirm: (book: LibraryBook) => void;
}

export const DeleteLibraryConfirmModal: React.FC<DeleteLibraryConfirmModalProps> = ({
  book,
  isSignedIn = false,
  onCancel,
  onConfirm,
}) => {
  if (!book) return null;

  const isOffline = isBookOffline(book);

  return (
    <div
      className="fixed inset-0 z-[60] pt-safe pb-safe flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-library-modal-title"
      onClick={onCancel}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm glass-panel-elevated rounded-2xl p-5 space-y-4 border border-rose-500/45 shadow-[0_18px_48px_rgba(0,0,0,0.6)]"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-500 dark:text-rose-400 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div>
              <h2
                id="delete-library-modal-title"
                className="text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-tight"
              >
                Delete from Library?
              </h2>
              <p className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400 truncate max-w-[210px]">
                {book.title}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel delete"
            className="min-w-[34px] min-h-[34px] rounded-lg flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          {isOffline ? (
            <p>
              This will remove <span className="font-semibold text-slate-900 dark:text-white">{book.title}</span> from your Library and{' '}
              <span className="font-semibold text-rose-600 dark:text-rose-400">
                permanently delete its downloaded offline files
                {book.sizeLabel && book.sizeLabel !== 'Stream' ? ` (${book.sizeLabel})` : ''}
              </span>{' '}
              from device storage.
            </p>
          ) : (
            <p>
              This will remove <span className="font-semibold text-slate-900 dark:text-white">{book.title}</span> from your Library. No downloaded offline files are stored on this device.
            </p>
          )}
          {isSignedIn && (
            <p className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
              Also removes this title from your synced cloud library.
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-[#2D3359] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-white/40 dark:hover:bg-[#192040] transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onConfirm(book)}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-[0_6px_18px_rgba(225,29,72,0.35)] transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete</span>
          </button>
        </div>
      </div>
    </div>
  );
};
