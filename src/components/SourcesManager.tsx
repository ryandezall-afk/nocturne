import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Check,
  Edit3,
  Globe,
  Loader2,
  Lock,
  Plus,
  Search,
  Server,
  Shield,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  ConnectionMode,
  SearchSource,
  SmartRoutingRules,
  SourceMediaType,
  SourcePreset,
} from '../types/nocturne';
import { CreateSourceInput } from '../services/api';

interface SourcesManagerProps {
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

type ModalMode = 'torznab' | 'direct' | 'opds' | 'presets';

const MEDIA_TYPE_OPTIONS: { id: SourceMediaType; label: string }[] = [
  { id: 'books', label: 'Books' },
  { id: 'light-novels', label: 'Light Novels' },
  { id: 'manga', label: 'Manga' },
  { id: 'audiobooks', label: 'Audiobooks' },
];

const CATALOG_CATEGORIES: { id: 'all' | SourceMediaType; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'books', label: 'Books' },
  { id: 'light-novels', label: 'Light Novels' },
  { id: 'manga', label: 'Manga' },
  { id: 'audiobooks', label: 'Audiobooks' },
];

export const SourcesManager: React.FC<SourcesManagerProps> = ({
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
  const isConnected = connectionMode === 'connected';

  const [modalOpen, setModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<ModalMode>('torznab');
  const [editingSource, setEditingSource] = useState<SearchSource | null>(null);

  // Shared form fields for Add / Edit modal
  const [formName, setFormName] = useState('');
  const [formUrl, setFormUrl] = useState('');
  const [formSearchTemplate, setFormSearchTemplate] = useState('');
  const [formApiKey, setFormApiKey] = useState('');
  const [formMediaTypes, setFormMediaTypes] = useState<SourceMediaType[]>(['books']);
  const [formVpn, setFormVpn] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [addingPresetId, setAddingPresetId] = useState<string | null>(null);
  const [catalogCategory, setCatalogCategory] = useState<'all' | SourceMediaType>('all');
  const [catalogSearch, setCatalogSearch] = useState('');

  const directSources = useMemo(
    () =>
      sources
        .filter((s) => s.tier === 'direct')
        .sort((a, b) => a.priority - b.priority),
    [sources]
  );

  const serverSources = useMemo(
    () =>
      sources
        .filter((s) => s.tier === 'server')
        .sort((a, b) => a.priority - b.priority),
    [sources]
  );

  const standalonePresets = useMemo(
    () => presets.filter((p) => p.tier === 'direct'),
    [presets]
  );

  // Browse Catalog only shows un-added standalone presets (never duplicating Active Sources)
  const unaddedCatalogPresets = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return standalonePresets.filter((preset) => {
      if (preset.isCustomTemplate) return false;
      const alreadyAdded = sources.some(
        (s) =>
          (preset.sourceId && s.id === preset.sourceId) ||
          s.name.toLowerCase() === preset.name.toLowerCase()
      );
      if (alreadyAdded) return false;
      if (catalogCategory !== 'all' && !preset.mediaTypes.includes(catalogCategory)) {
        return false;
      }
      if (!q) return true;
      return (
        preset.name.toLowerCase().includes(q) ||
        preset.subtitle.toLowerCase().includes(q) ||
        preset.protocol.toLowerCase().includes(q)
      );
    });
  }, [standalonePresets, sources, catalogCategory, catalogSearch]);

  const openAddModal = (defaultTab?: ModalMode) => {
    setEditingSource(null);
    setModalTab(defaultTab ?? (isConnected ? 'torznab' : 'presets'));
    setFormName('');
    setFormUrl('');
    setFormSearchTemplate('');
    setFormApiKey('');
    setFormMediaTypes(defaultTab === 'opds' ? ['books', 'manga'] : ['books']);
    setFormVpn(true);
    setModalOpen(true);
  };

  const openEditModal = (src: SearchSource) => {
    setEditingSource(src);
    setModalTab(
      src.tier === 'server' ? 'torznab' : src.protocol === 'OPDS' ? 'opds' : 'direct'
    );
    setFormName(src.name);
    setFormUrl(src.url);
    setFormSearchTemplate(src.searchUrlTemplate ?? '');
    setFormApiKey(src.apiKey ?? '');
    setFormMediaTypes(src.mediaTypes.length > 0 ? src.mediaTypes : ['books']);
    setFormVpn(src.vpnProtected ?? src.tier === 'server');
    setModalOpen(true);
  };

  const toggleFormMediaType = (type: SourceMediaType) => {
    setFormMediaTypes((prev) => {
      if (prev.includes(type)) {
        return prev.length > 1 ? prev.filter((t) => t !== type) : prev;
      }
      return [...prev, type];
    });
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim() || !formUrl.trim()) return;
    setSaving(true);
    try {
      const isServer = modalTab === 'torznab';
      const isOpds = modalTab === 'opds';
      if (editingSource) {
        await onUpdateSource({
          ...editingSource,
          name: formName.trim(),
          url: formUrl.trim(),
          searchUrlTemplate: formSearchTemplate.trim() || undefined,
          tier: isServer ? 'server' : 'direct',
          protocol: isServer
            ? editingSource.protocol === 'Usenet'
              ? 'Usenet'
              : 'Torznab'
            : isOpds
            ? 'OPDS'
            : 'HTTP',
          mediaTypes: formMediaTypes,
          vpnProtected: isServer ? formVpn : false,
          apiKey: isServer ? formApiKey.trim() || undefined : undefined,
        });
      } else {
        await onAddSource({
          name: formName.trim(),
          url: formUrl.trim(),
          searchUrlTemplate: formSearchTemplate.trim() || undefined,
          tier: isServer ? 'server' : 'direct',
          protocol: isServer ? 'Torznab' : isOpds ? 'OPDS' : 'HTTP',
          mediaTypes: formMediaTypes,
          vpnProtected: isServer ? formVpn : false,
          apiKey: isServer ? formApiKey.trim() || undefined : undefined,
        });
      }
      setModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (src: SearchSource) => {
    setTestingId(src.id);
    try {
      await onTestSource(src);
    } finally {
      setTestingId(null);
    }
  };

  const handlePresetClick = async (preset: SourcePreset) => {
    if (preset.isCustomTemplate === 'opds') {
      openAddModal('opds');
      return;
    }
    if (preset.isCustomTemplate === 'direct') {
      openAddModal('direct');
      return;
    }
    if (preset.tier === 'server' && !isConnected) {
      setModalOpen(false);
      onOpenConnectModal();
      return;
    }
    setAddingPresetId(preset.id);
    try {
      await onAddPreset(preset);
    } finally {
      setAddingPresetId(null);
    }
  };

  const findInstalledPresetSource = (preset: SourcePreset): SearchSource | undefined => {
    if (preset.isCustomTemplate) return undefined;
    return sources.find(
      (s) =>
        (preset.sourceId && s.id === preset.sourceId) ||
        s.name.toLowerCase() === preset.name.toLowerCase()
    );
  };

  const isPresetActive = (preset: SourcePreset): boolean => {
    if (preset.isProwlarrBundle) {
      return (
        sources.some((s) => s.name === 'AudioBookBay' && s.enabled) &&
        sources.some((s) => s.name === 'NZBgeek (Usenet)' && s.enabled)
      );
    }
    const found = findInstalledPresetSource(preset);
    return Boolean(found?.enabled);
  };

  const renderSourceRow = (
    src: SearchSource,
    index: number,
    totalInGroup: number,
    locked: boolean
  ) => {
    const isTesting = testingId === src.id || src.status === 'testing';
    const isError = src.status === 'error';

    return (
      <div
        key={src.id}
        className={`p-3.5 rounded-xl border transition-colors space-y-3 ${
          locked
            ? 'opacity-65 bg-slate-100/60 dark:bg-[#0D1123]/80 border-violet-500/25'
            : src.enabled
            ? 'bg-white/70 dark:bg-[#11162E]/90 border-slate-200 dark:border-[#2A3158]'
            : 'bg-white/40 dark:bg-[#0C1022]/70 border-slate-200/70 dark:border-[#1E2340] opacity-75'
        }`}
      >
        {/* Top Row: Priority + Name/URL + Enable Switch */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <span
              className={`mt-0.5 w-6 h-6 rounded-lg font-mono-tech text-[11px] font-bold flex items-center justify-center shrink-0 ${
                src.tier === 'server'
                  ? 'bg-violet-500/15 text-violet-700 dark:text-[#D8B4FE]'
                  : 'bg-cyan-500/15 text-cyan-700 dark:text-[#00F2FE]'
              }`}
              title={`Smart Pick priority #${index + 1}`}
            >
              #{index + 1}
            </span>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  {src.name}
                </p>
                {src.vpnProtected && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-mono-tech font-semibold text-emerald-600 dark:text-[#00E676]">
                    <Shield className="w-3 h-3" />
                    VPN
                  </span>
                )}
              </div>
              <p className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {src.url}
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={locked ? false : src.enabled}
            aria-label={`Toggle ${src.name}`}
            onClick={() => (locked ? onOpenConnectModal() : onToggleSource(src.id))}
            className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 cursor-pointer ${
              locked
                ? 'bg-slate-300 dark:bg-[#222744]'
                : src.enabled
                ? src.tier === 'server'
                  ? 'bg-violet-500 dark:bg-[#A855F7]'
                  : 'bg-cyan-500 dark:bg-[#00F2FE]'
                : 'bg-slate-300 dark:bg-[#2A3158]'
            }`}
          >
            <span
              className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                !locked && src.enabled ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {/* Middle Row: Media Types + Live Status */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tech">
          <div className="flex flex-wrap items-center gap-1.5 text-slate-600 dark:text-slate-300">
            {src.mediaTypes.map((mt, idx) => (
              <React.Fragment key={mt}>
                {idx > 0 && <span className="text-slate-400 dark:text-slate-600">·</span>}
                <span className="capitalize">{mt}</span>
              </React.Fragment>
            ))}
            <span className="text-slate-400 dark:text-slate-600">/</span>
            <span className="text-slate-500 dark:text-slate-400">{src.protocol}</span>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 font-semibold whitespace-nowrap ${
              isTesting
                ? 'text-cyan-600 dark:text-[#00F2FE]'
                : isError
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-emerald-600 dark:text-[#00E676]'
            }`}
          >
            {isTesting ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>Testing...</span>
              </>
            ) : isError ? (
              <span>Error · Unreachable</span>
            ) : (
              <span>Online · {src.latencyMs}ms</span>
            )}
          </span>
        </div>

        {/* Action Controls Row: Priority Up/Down + Test / Edit / Delete */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-[#22263F]">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={locked || index === 0}
              onClick={() => onMovePriority(src.id, 'up')}
              aria-label={`Move ${src.name} priority up`}
              className="min-h-[34px] min-w-[34px] px-2 rounded-lg border border-slate-200 dark:border-[#282E54] bg-white/70 dark:bg-[#0D1124] text-slate-700 dark:text-slate-200 disabled:opacity-35 disabled:cursor-not-allowed hover:border-cyan-500/60 flex items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={locked || index === totalInGroup - 1}
              onClick={() => onMovePriority(src.id, 'down')}
              aria-label={`Move ${src.name} priority down`}
              className="min-h-[34px] min-w-[34px] px-2 rounded-lg border border-slate-200 dark:border-[#282E54] bg-white/70 dark:bg-[#0D1124] text-slate-700 dark:text-slate-200 disabled:opacity-35 disabled:cursor-not-allowed hover:border-cyan-500/60 flex items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer"
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
            <span className="text-[10px] font-mono-tech text-slate-400 dark:text-slate-500 pl-1">
              Priority
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={locked || isTesting}
              onClick={() => handleTest(src)}
              className="min-h-[34px] px-2.5 rounded-lg border border-emerald-500/45 bg-emerald-500/10 text-emerald-700 dark:text-[#00E676] text-[11px] font-semibold flex items-center gap-1 disabled:opacity-40 cursor-pointer hover:bg-emerald-500/20 transition-colors"
            >
              <Activity className="w-3.5 h-3.5" />
              <span>Test</span>
            </button>
            <button
              type="button"
              disabled={locked}
              onClick={() => openEditModal(src)}
              className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-[#2D3359] bg-white/70 dark:bg-[#141935] text-slate-700 dark:text-slate-200 text-[11px] font-semibold flex items-center gap-1 disabled:opacity-40 cursor-pointer hover:border-cyan-500/60 transition-colors"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>Edit</span>
            </button>
            <button
              type="button"
              disabled={locked}
              onClick={() => onDeleteSource(src.id)}
              aria-label={`Delete ${src.name}`}
              className="min-h-[34px] px-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400 text-[11px] font-semibold flex items-center gap-1 disabled:opacity-40 cursor-pointer hover:bg-rose-500/20 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Delete</span>
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* SMART ROUTING RULES CARD */}
      <section className="glass-panel-elevated rounded-2xl p-4 sm:p-5 space-y-4 border border-cyan-500/35">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-cyan-500/15 text-cyan-600 dark:text-[#00F2FE] flex items-center justify-center shrink-0">
              <Zap className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                Smart Routing Rules
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Controls how Smart Pick ranks direct mirrors and torrent indexers on Discover
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => openAddModal()}
            className="min-h-[40px] px-3.5 py-2 rounded-xl grad-cyan text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 shadow-[0_6px_20px_rgba(0,242,254,0.22)]"
          >
            <Plus className="w-4 h-4" />
            <span>Add Source / Indexer</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          {/* Preferred Book Format */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Preferred Book Format
            </label>
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-slate-100/80 dark:bg-[#0D1124] border border-slate-200 dark:border-[#22263F]">
              {(
                [
                  { id: 'EPUB', label: 'EPUB' },
                  { id: 'PDF', label: 'PDF' },
                  { id: 'ANY', label: 'Any' },
                ] as const
              ).map((opt) => {
                const active = smartRouting.preferredBookFormat === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      onUpdateSmartRouting({ preferredBookFormat: opt.id })
                    }
                    className={`min-h-[38px] px-2 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-cyan-500/20 text-cyan-700 dark:text-[#00F2FE] border border-cyan-500/60'
                        : 'text-slate-600 dark:text-slate-400 border border-transparent hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Preferred Audio Format */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Preferred Audio Format
            </label>
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100/80 dark:bg-[#0D1124] border border-slate-200 dark:border-[#22263F]">
              {(
                [
                  { id: 'M4B', label: 'M4B (Chapters)' },
                  { id: 'MP3', label: 'MP3' },
                ] as const
              ).map((opt) => {
                const active = smartRouting.preferredAudioFormat === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      onUpdateSmartRouting({ preferredAudioFormat: opt.id })
                    }
                    className={`min-h-[38px] px-2 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-emerald-500/18 text-emerald-700 dark:text-[#00E676] border border-emerald-500/60'
                        : 'text-slate-600 dark:text-slate-400 border border-transparent hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* When Connected to Server */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              When Connected to Server
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100/80 dark:bg-[#0D1124] border border-slate-200 dark:border-[#22263F]">
              {(
                [
                  { id: 'server-torrents', label: 'Prefer Server Torrents (VPN)' },
                  { id: 'fast-direct', label: 'Prefer Fast Direct Downloads' },
                ] as const
              ).map((opt) => {
                const active = smartRouting.connectedPreference === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      onUpdateSmartRouting({ connectedPreference: opt.id })
                    }
                    className={`min-h-[38px] px-2.5 rounded-lg text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap truncate ${
                      active
                        ? 'bg-violet-500/20 text-violet-700 dark:text-[#D8B4FE] border border-violet-500/60'
                        : 'text-slate-600 dark:text-slate-400 border border-transparent hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Minimum Torrent Seeds */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="min-torrent-seeds"
                className="text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Minimum Torrent Seeds
              </label>
              <span className="text-xs font-mono-tech font-bold text-cyan-600 dark:text-[#00F2FE]">
                Min {smartRouting.minTorrentSeeds} seeds
              </span>
            </div>
            <div className="min-h-[46px] px-3 rounded-xl bg-slate-100/80 dark:bg-[#0D1124] border border-slate-200 dark:border-[#22263F] flex items-center gap-3">
              <input
                id="min-torrent-seeds"
                type="range"
                min={0}
                max={50}
                step={1}
                value={smartRouting.minTorrentSeeds}
                onChange={(e) =>
                  onUpdateSmartRouting({
                    minTorrentSeeds: Number(e.target.value),
                  })
                }
                className="nocturne-range flex-1"
              />
              <input
                type="number"
                min={0}
                max={500}
                aria-label="Minimum torrent seeds number"
                value={smartRouting.minTorrentSeeds}
                onChange={(e) =>
                  onUpdateSmartRouting({
                    minTorrentSeeds: Math.max(0, Number(e.target.value) || 0),
                  })
                }
                className="w-14 h-8 px-2 rounded-lg bg-white dark:bg-[#161B36] border border-slate-300 dark:border-[#2D3359] text-center text-xs font-mono-tech text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
              />
            </div>
          </div>
        </div>
      </section>

      {/* ACTIVE SOURCES: ON-DEVICE DIRECT SITES + SERVER TORRENT & USENET INDEXERS */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        {/* SECTION 1: ACTIVE ON-DEVICE DIRECT SITES */}
        <section className="glass-panel rounded-2xl p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-cyan-600 dark:text-[#00F2FE]" />
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Active Sources · On-Device
                </h3>
                <p className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
                  1-tap toggle · {directSources.filter((s) => s.enabled).length}/
                  {directSources.length} enabled
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => openAddModal('opds')}
                className="min-h-[34px] px-2.5 rounded-lg border border-cyan-500/50 bg-cyan-500/10 text-cyan-700 dark:text-[#00F2FE] text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Custom OPDS</span>
              </button>
              <button
                type="button"
                onClick={() => openAddModal('direct')}
                className="min-h-[34px] px-2.5 rounded-lg border border-cyan-500/50 bg-cyan-500/10 text-cyan-700 dark:text-[#00F2FE] text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Direct Site</span>
              </button>
            </div>
          </div>

          {directSources.length === 0 ? (
            <div className="p-6 rounded-xl border border-dashed border-slate-300 dark:border-[#2D3359] text-center space-y-2">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No active direct sources yet. Enable any source from Browse Catalog below.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {directSources.map((src, idx) =>
                renderSourceRow(src, idx, directSources.length, false)
              )}
            </div>
          )}
        </section>

        {/* SECTION 2: SERVER TORRENT & USENET INDEXERS */}
        <section className="glass-panel rounded-2xl p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Server className="w-4 h-4 text-violet-600 dark:text-[#C084FC]" />
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Server Torrent &amp; Usenet Indexers
                </h3>
                <p className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
                  {isConnected
                    ? `ProtonVPN Routed · ${serverSources.filter((s) => s.enabled).length}/${serverSources.length} enabled`
                    : `${serverSources.length} configured · Server Required`}
                </p>
              </div>
            </div>
            {isConnected && (
              <button
                type="button"
                onClick={() => openAddModal('torznab')}
                className="min-h-[34px] px-2.5 rounded-lg border border-violet-500/50 bg-violet-500/12 text-violet-700 dark:text-[#D8B4FE] text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Indexer</span>
              </button>
            )}
          </div>

          {!isConnected && (
            <div className="p-4 rounded-xl bg-violet-500/10 dark:bg-[#191233]/90 border border-violet-500/45 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Lock className="w-4 h-4 text-violet-600 dark:text-[#C084FC] shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                    Connect Power of Simple to manage server indexers
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                    Unlock Prowlarr Sync, MyAnonaMouse, 1337x, Nyaa.si, and TorrentLeech behind your Home Server ProtonVPN killswitch.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenConnectModal}
                className="min-h-[40px] px-3.5 rounded-xl grad-violet text-white text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Connect Server
              </button>
            </div>
          )}

          {serverSources.length === 0 ? (
            <div className="p-6 rounded-xl border border-dashed border-slate-300 dark:border-[#2D3359] text-center space-y-2">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No server indexers configured.
              </p>
              {isConnected && (
                <button
                  type="button"
                  onClick={() => openAddModal('presets')}
                  className="min-h-[36px] px-3 rounded-lg grad-violet text-white text-xs font-bold cursor-pointer"
                >
                  Sync from Prowlarr
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {serverSources.map((src, idx) =>
                renderSourceRow(src, idx, serverSources.length, !isConnected)
              )}
            </div>
          )}
        </section>
      </div>

      {/* BROWSE CATALOG: 50+ CURATED 1-TAP STANDALONE SOURCES (NEVER DUPLICATES ACTIVE SOURCES) */}
      <section className="glass-panel-elevated rounded-2xl p-4 sm:p-5 space-y-4 border border-emerald-500/35">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-[#00E676] flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                Browse Catalog · 1-Tap Standalone Sources
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Tap to enable &amp; add directly to Active Sources — zero server or API keys required
              </p>
            </div>
          </div>
          <span className="text-[11px] font-mono-tech font-semibold text-emerald-600 dark:text-[#00E676] whitespace-nowrap">
            {unaddedCatalogPresets.length} available
          </span>
        </div>

        {/* Category Pills + Search Filter */}
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {CATALOG_CATEGORIES.map((cat) => {
              const active = catalogCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCatalogCategory(cat.id)}
                  className={`min-h-[36px] px-3 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                    active
                      ? 'bg-emerald-500/15 border-emerald-500/60 text-emerald-700 dark:text-[#00E676]'
                      : 'bg-white/50 dark:bg-[#0D1124] border-slate-200 dark:border-[#242B4F] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>

          <div className="relative flex-1 sm:max-w-xs sm:ml-auto">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={catalogSearch}
              onChange={(e) => setCatalogSearch(e.target.value)}
              placeholder="Filter catalog..."
              aria-label="Filter source catalog"
              className="w-full min-h-[36px] pl-8 pr-8 rounded-xl bg-white/70 dark:bg-[#0D1124] border border-slate-200 dark:border-[#242B4F] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#00F2FE]"
            />
            {catalogSearch && (
              <button
                type="button"
                onClick={() => setCatalogSearch('')}
                aria-label="Clear catalog filter"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {unaddedCatalogPresets.length === 0 ? (
          <div className="p-6 rounded-xl border border-dashed border-slate-300 dark:border-[#2D3359] text-center text-xs text-slate-500 dark:text-slate-400">
            {catalogSearch
              ? `No catalog sources match "${catalogSearch}".`
              : 'All sources in this category are already in Active Sources above!'}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {unaddedCatalogPresets.map((preset) => {
              const isBusy = addingPresetId === preset.id;
              return (
                <div
                  key={preset.id}
                  className="p-3.5 rounded-xl border bg-white/65 dark:bg-[#0E1328]/85 border-slate-200 dark:border-[#242B4F] flex flex-col justify-between gap-3 transition-colors hover:border-cyan-500/45"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Globe className="w-3.5 h-3.5 shrink-0 text-cyan-600 dark:text-[#00F2FE]" />
                        <p className="text-xs sm:text-[13px] font-bold text-slate-900 dark:text-white truncate">
                          {preset.name}
                        </p>
                      </div>
                      {preset.badge && (
                        <span className="text-[10px] font-mono-tech px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-[#1B2246] text-slate-600 dark:text-slate-300 shrink-0">
                          {preset.badge}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug line-clamp-2">
                      {preset.subtitle}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70 dark:border-[#22263F]">
                    <span className="text-[10px] font-mono-tech text-slate-500 dark:text-slate-400 truncate">
                      {preset.mediaTypes
                        .map((m) => m.replace('-', ' '))
                        .join(' · ')}{' '}
                      / {preset.protocol}
                    </span>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handlePresetClick(preset)}
                      className="min-h-[34px] px-3 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 flex items-center gap-1 cursor-pointer transition-all grad-cyan text-slate-950 shadow-[0_4px_14px_rgba(0,242,254,0.2)] disabled:opacity-60"
                    >
                      {isBusy ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Adding...</span>
                        </>
                      ) : (
                        <>
                          <Plus className="w-3.5 h-3.5" />
                          <span>Enable / Add</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* "+ ADD SOURCE / INDEXER" (AND EDIT) MODAL */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 pt-safe bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={editingSource ? 'Edit Source or Indexer' : 'Add Source or Indexer'}
        >
          <div className="w-full sm:max-w-lg max-h-[90dvh] overflow-y-auto glass-panel-elevated rounded-t-3xl sm:rounded-3xl p-5 pb-safe-lg sm:pb-5 space-y-4 border border-cyan-500/40 shadow-[0_24px_70px_rgba(0,0,0,0.65)]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-cyan-600 dark:text-[#00F2FE]" />
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {editingSource ? `Edit ${editingSource.name}` : 'Add Source / Indexer'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Segmented Type Selector */}
            {!editingSource && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0D1124] border border-slate-200 dark:border-[#22263F]">
                {(
                  [
                    { id: 'presets', label: 'Quick Presets' },
                    { id: 'opds', label: 'OPDS Feed' },
                    { id: 'direct', label: 'Direct Site' },
                    { id: 'torznab', label: 'Torznab' },
                  ] as const
                ).map((t) => {
                  const active = modalTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setModalTab(t.id)}
                      className={`min-h-[38px] px-2 rounded-lg text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap truncate ${
                        active
                          ? 'bg-cyan-500/20 text-cyan-700 dark:text-[#00F2FE] border border-cyan-500/60'
                          : 'text-slate-600 dark:text-slate-400 border border-transparent hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* TAB 1 & 2: TORRENT/TORZNAB OR DIRECT WEBSITE FORM */}
            {modalTab !== 'presets' ? (
              <form onSubmit={handleSubmitForm} className="space-y-3.5">
                {modalTab === 'torznab' && !isConnected && (
                  <div className="p-3 rounded-xl bg-violet-500/12 border border-violet-500/40 text-xs text-violet-700 dark:text-[#D8B4FE] flex items-center justify-between gap-2">
                    <span>Connect Power of Simple to activate server indexers.</span>
                    <button
                      type="button"
                      onClick={() => {
                        setModalOpen(false);
                        onOpenConnectModal();
                      }}
                      className="font-bold underline whitespace-nowrap cursor-pointer"
                    >
                      Connect
                    </button>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {modalTab === 'torznab'
                      ? 'Indexer Name'
                      : modalTab === 'opds'
                      ? 'OPDS Feed Name'
                      : 'Site Name'}
                  </label>
                  <input
                    type="text"
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder={
                      modalTab === 'torznab'
                        ? 'e.g., AudioBookBay (Prowlarr)'
                        : modalTab === 'opds'
                        ? 'e.g., Calibre-Web / Public OPDS'
                        : 'e.g., Direct Ebook Catalog'
                    }
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {modalTab === 'torznab'
                      ? 'Indexer URL / Torznab Feed URL'
                      : modalTab === 'opds'
                      ? 'OPDS Atom Feed URL'
                      : 'Base URL (supports {query})'}
                  </label>
                  <input
                    type="url"
                    required
                    value={formUrl}
                    onChange={(e) => setFormUrl(e.target.value)}
                    placeholder={
                      modalTab === 'torznab'
                        ? 'https://prowlarr.home.arpa:9696/12/api'
                        : modalTab === 'opds'
                        ? 'https://example.org/opds/feed.atom'
                        : 'https://example-library.org/search?q={query}'
                    }
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-xs font-mono-tech text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                  />
                </div>

                {modalTab === 'opds' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Search Endpoint Template{' '}
                      <span className="font-normal text-slate-400">(optional · use {'{query}'})</span>
                    </label>
                    <input
                      type="url"
                      value={formSearchTemplate}
                      onChange={(e) => setFormSearchTemplate(e.target.value)}
                      placeholder="https://example.org/opds/search.atom?query={query}"
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-xs font-mono-tech text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                    />
                  </div>
                )}

                {modalTab === 'torznab' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      API Key / Cookie{' '}
                      <span className="font-normal text-slate-400">(optional)</span>
                    </label>
                    <input
                      type="password"
                      value={formApiKey}
                      onChange={(e) => setFormApiKey(e.target.value)}
                      placeholder="Leave blank to inherit Power of Simple Prowlarr token"
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-xs font-mono-tech text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                    />
                  </div>
                )}

                {/* Media Types Checkboxes */}
                <div className="space-y-1.5">
                  <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Media Types
                  </span>
                  <div className="grid grid-cols-3 gap-2">
                    {MEDIA_TYPE_OPTIONS.map((mt) => {
                      const checked = formMediaTypes.includes(mt.id);
                      return (
                        <button
                          key={mt.id}
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          onClick={() => toggleFormMediaType(mt.id)}
                          className={`min-h-[42px] px-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                            checked
                              ? 'bg-cyan-500/15 border-cyan-500/70 text-cyan-700 dark:text-[#00F2FE]'
                              : 'bg-white/60 dark:bg-[#0D1122] border-slate-200 dark:border-[#22263F] text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          <span
                            className={`w-4 h-4 rounded flex items-center justify-center ${
                              checked
                                ? 'bg-cyan-500 dark:bg-[#00F2FE] text-slate-950'
                                : 'border border-slate-400 dark:border-slate-600'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3 stroke-[3]" />}
                          </span>
                          <span>{mt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Route through ProtonVPN toggle (for Torrent/Torznab) */}
                {modalTab === 'torznab' && (
                  <div className="p-3 rounded-xl bg-white/60 dark:bg-[#0D1122] border border-slate-200 dark:border-[#22263F] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Shield className="w-4 h-4 text-emerald-600 dark:text-[#00E676] shrink-0" />
                      <div>
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          Route through ProtonVPN
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Bind tracker queries and downloads to Home Server VPN killswitch
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={formVpn}
                      onClick={() => setFormVpn((prev) => !prev)}
                      className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 cursor-pointer ${
                        formVpn
                          ? 'bg-emerald-500 dark:bg-[#00E676]'
                          : 'bg-slate-300 dark:bg-[#2A3158]'
                      }`}
                    >
                      <span
                        className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                          formVpn ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-[#2D3359] text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="flex-1 min-h-[44px] rounded-xl grad-cyan text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {saving ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Check className="w-4 h-4" />
                    )}
                    <span>{editingSource ? 'Save Changes' : 'Add Source'}</span>
                  </button>
                </div>
              </form>
            ) : (
              /* TAB 3: QUICK PRESETS */
              <div className="space-y-2.5">
                {presets.map((preset) => {
                  const active = isPresetActive(preset);
                  const locked = preset.tier === 'server' && !isConnected;
                  const isBusy = addingPresetId === preset.id;
                  const isCustomBtn = Boolean(preset.isCustomTemplate);

                  return (
                    <div
                      key={preset.id}
                      className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 ${
                        preset.isProwlarrBundle
                          ? 'bg-violet-500/12 border-violet-500/50'
                          : 'bg-white/60 dark:bg-[#0E1226] border-slate-200 dark:border-[#22263F]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          {preset.isProwlarrBundle ? (
                            <Sparkles className="w-4 h-4 text-violet-600 dark:text-[#C084FC] shrink-0" />
                          ) : preset.tier === 'server' ? (
                            <Server className="w-4 h-4 text-violet-600 dark:text-[#C084FC] shrink-0" />
                          ) : (
                            <Globe className="w-4 h-4 text-cyan-600 dark:text-[#00F2FE] shrink-0" />
                          )}
                          <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                            {preset.name}
                          </p>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {preset.subtitle}
                        </p>
                        <p className="text-[10px] font-mono-tech text-slate-500 dark:text-slate-400 mt-1">
                          {preset.mediaTypes.map((m) => m.charAt(0).toUpperCase() + m.slice(1)).join(' · ')}{' '}
                          / {preset.protocol}
                        </p>
                      </div>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handlePresetClick(preset)}
                        className={`min-h-[38px] px-3 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 flex items-center gap-1 cursor-pointer transition-colors ${
                          isCustomBtn
                            ? 'border border-cyan-500/55 bg-cyan-500/12 text-cyan-700 dark:text-[#00F2FE]'
                            : active
                            ? 'border border-emerald-500/50 bg-emerald-500/12 text-emerald-700 dark:text-[#00E676]'
                            : locked
                            ? 'border border-violet-500/55 bg-violet-500/12 text-violet-700 dark:text-[#D8B4FE]'
                            : preset.isProwlarrBundle
                            ? 'grad-violet text-white'
                            : 'grad-cyan text-slate-950'
                        }`}
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : isCustomBtn ? (
                          <>
                            <Plus className="w-3.5 h-3.5" />
                            <span>Configure</span>
                          </>
                        ) : active ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>Enabled</span>
                          </>
                        ) : locked ? (
                          <>
                            <Lock className="w-3.5 h-3.5" />
                            <span>Connect</span>
                          </>
                        ) : (
                          <>
                            <Plus className="w-3.5 h-3.5" />
                            <span>{preset.isProwlarrBundle ? 'Sync All' : 'Enable / Add'}</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
