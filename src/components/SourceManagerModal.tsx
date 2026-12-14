import React from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import {
  ConnectionMode,
  SearchSource,
  SmartRoutingRules,
  SourcePreset,
} from '../types/nocturne';
import { CreateSourceInput } from '../services/api';
import { SourcesManager } from './SourcesManager';

interface SourceManagerModalProps {
  open: boolean;
  onClose: () => void;
  connectionMode: ConnectionMode;
  sources: SearchSource[];
  presets: SourcePreset[];
  smartRouting: SmartRoutingRules;
  onUpdateSmartRouting: (patch: Partial<SmartRoutingRules>) => void;
  onToggleSource: (sourceId: string) => void;
  onMovePriority: (sourceId: string, direction: 'up' | 'down') => void;
  onTestSource: (source: SearchSource) => Promise<void>;
  onAddSource: (input: CreateSourceInput) => Promise<void>;
  onUpdateSource: (source: SearchSource) => Promise<void>;
  onDeleteSource: (sourceId: string) => Promise<void>;
  onAddPreset: (preset: SourcePreset) => Promise<void>;
  onOpenConnectModal: () => void;
}

export const SourceManagerModal: React.FC<SourceManagerModalProps> = ({
  open,
  onClose,
  connectionMode,
  sources,
  presets,
  smartRouting,
  onUpdateSmartRouting,
  onToggleSource,
  onMovePriority,
  onTestSource,
  onAddSource,
  onUpdateSource,
  onDeleteSource,
  onAddPreset,
  onOpenConnectModal,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 pt-safe flex items-end md:items-center justify-center bg-black/75 backdrop-blur-md p-0 md:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Manage Search Sources"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl max-h-[92dvh] flex flex-col glass-panel-elevated rounded-t-3xl md:rounded-3xl border-t md:border border-cyan-500/40 shadow-[0_24px_80px_rgba(0,0,0,0.65)] overflow-hidden"
      >
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-slate-200/80 dark:border-[#22263F] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-cyan-500/15 text-cyan-600 dark:text-[#00F2FE] flex items-center justify-center shrink-0">
              <SlidersHorizontal className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                Manage Sources &amp; Catalog
              </h2>
              <p className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400 truncate">
                Changes apply immediately to Discover search
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close source manager"
            className="min-w-[40px] min-h-[40px] rounded-xl glass-panel flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable SourcesManager Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 pb-safe-lg">
          <SourcesManager
            connectionMode={connectionMode}
            sources={sources}
            presets={presets}
            smartRouting={smartRouting}
            onUpdateSmartRouting={onUpdateSmartRouting}
            onToggleSource={onToggleSource}
            onMovePriority={onMovePriority}
            onTestSource={onTestSource}
            onAddSource={onAddSource}
            onUpdateSource={onUpdateSource}
            onDeleteSource={onDeleteSource}
            onAddPreset={onAddPreset}
            onOpenConnectModal={() => {
              onClose();
              onOpenConnectModal();
            }}
          />
        </div>
      </div>
    </div>
  );
};
