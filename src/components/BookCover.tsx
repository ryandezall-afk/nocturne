import React, { useEffect, useState } from 'react';
import { CoverTheme, MediaKind } from '../types/nocturne';
import { fetchCoverAsBlobUrl, lookupFallbackCover } from '../services/coverFetcher';

interface BookCoverProps {
  theme: CoverTheme;
  title: string;
  author?: string;
  imageUrl?: string;
  kind?: MediaKind;
  enableFallbackLookup?: boolean;
  compact?: boolean;
  className?: string;
}

const COVER_PALETTES: Record<
  CoverTheme,
  { bg: string; accent: string; accent2: string; text: string }
> = {
  dune: {
    bg: 'from-[#D96B27] via-[#9E3C16] to-[#2B120C]',
    accent: '#FFD166',
    accent2: '#F97316',
    text: '#FFF4E0',
  },
  'hail-mary': {
    bg: 'from-[#0D1321] via-[#1B2234] to-[#090B12]',
    accent: '#F59E0B',
    accent2: '#38BDF8',
    text: '#F8FAFC',
  },
  neuromancer: {
    bg: 'from-[#2A0845] via-[#641E8A] to-[#0B0D24]',
    accent: '#00F2FE',
    accent2: '#FF007F',
    text: '#E0F7FF',
  },
  foundation: {
    bg: 'from-[#4A2511] via-[#2B182E] to-[#12162B]',
    accent: '#FBBF24',
    accent2: '#A855F7',
    text: '#FEF3C7',
  },
  'snow-crash': {
    bg: 'from-[#06283D] via-[#0B162C] to-[#1D0B3B]',
    accent: '#00F2FE',
    accent2: '#38BDF8',
    text: '#ECFEFF',
  },
  hobbit: {
    bg: 'from-[#1B4332] via-[#2D6A4F] to-[#14231D]',
    accent: '#FBBF24',
    accent2: '#74C69D',
    text: '#ECFDF5',
  },
  expanse: {
    bg: 'from-[#0F172A] via-[#1E2952] to-[#090C1A]',
    accent: '#00F2FE',
    accent2: '#7F00FF',
    text: '#F1F5F9',
  },
  hyperion: {
    bg: 'from-[#1E1B4B] via-[#4C1D95] to-[#0F0A1E]',
    accent: '#C084FC',
    accent2: '#38BDF8',
    text: '#F5F3FF',
  },
  akira: {
    bg: 'from-[#7F1D1D] via-[#1E0A16] to-[#09090B]',
    accent: '#FF2A5F',
    accent2: '#00F2FE',
    text: '#FFF1F2',
  },
  blame: {
    bg: 'from-[#18181B] via-[#27272A] to-[#09090B]',
    accent: '#E4E4E7',
    accent2: '#00F2FE',
    text: '#FAFAFA',
  },
  'three-body': {
    bg: 'from-[#0C192C] via-[#133B5C] to-[#060913]',
    accent: '#00E676',
    accent2: '#00F2FE',
    text: '#E0F2FE',
  },
  frankenstein: {
    bg: 'from-[#1F2937] via-[#111827] to-[#0B1120]',
    accent: '#93C5FD',
    accent2: '#34D399',
    text: '#F3F4F6',
  },
  'children-time': {
    bg: 'from-[#064E3B] via-[#0F172A] to-[#090D16]',
    accent: '#34D399',
    accent2: '#00F2FE',
    text: '#ECFDF5',
  },
  piranesi: {
    bg: 'from-[#334155] via-[#1E293B] to-[#0F172A]',
    accent: '#E2E8F0',
    accent2: '#38BDF8',
    text: '#F8FAFC',
  },
};

export const BookCover: React.FC<BookCoverProps> = ({
  theme,
  title,
  author,
  imageUrl,
  kind,
  enableFallbackLookup = false,
  compact = false,
  className = '',
}) => {
  const palette = COVER_PALETTES[theme] || COVER_PALETTES.expanse;
  const [resolvedUrl, setResolvedUrl] = useState<string | undefined>(imageUrl);
  const [triedBlobFallback, setTriedBlobFallback] = useState(false);
  const [triedMetadataFallback, setTriedMetadataFallback] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  // Sync whenever parent supplies a new or inherited cover URL
  useEffect(() => {
    setResolvedUrl(imageUrl);
    setTriedBlobFallback(false);
    setTriedMetadataFallback(false);
    setImgFailed(false);
  }, [imageUrl]);

  // Lazy background cover lookup when a merged card still has no cover URL
  useEffect(() => {
    if (imageUrl || !enableFallbackLookup || !title) return;
    let cancelled = false;
    void lookupFallbackCover(title, author, kind).then((found) => {
      if (!cancelled && found) {
        setResolvedUrl(found);
        setTriedBlobFallback(false);
        setImgFailed(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [imageUrl, enableFallbackLookup, title, author, kind]);

  const handleImgError = () => {
    if (!triedBlobFallback && resolvedUrl && /^https?:\/\//i.test(resolvedUrl)) {
      setTriedBlobFallback(true);
      void fetchCoverAsBlobUrl(resolvedUrl).then((blobUrl) => {
        if (blobUrl) {
          setResolvedUrl(blobUrl);
        } else if (enableFallbackLookup && !triedMetadataFallback && title) {
          setTriedMetadataFallback(true);
          void lookupFallbackCover(title, author, kind).then((found) => {
            if (found && found !== resolvedUrl) {
              setResolvedUrl(found);
              setImgFailed(false);
            } else {
              setImgFailed(true);
            }
          });
        } else {
          setImgFailed(true);
        }
      });
      return;
    }
    if (enableFallbackLookup && !triedMetadataFallback && title) {
      setTriedMetadataFallback(true);
      void lookupFallbackCover(title, author, kind).then((found) => {
        if (found && found !== resolvedUrl) {
          setResolvedUrl(found);
          setTriedBlobFallback(false);
          setImgFailed(false);
        } else {
          setImgFailed(true);
        }
      });
      return;
    }
    setImgFailed(true);
  };

  if (resolvedUrl && !imgFailed) {
    return (
      <div
        className={`relative overflow-hidden bg-gradient-to-br ${palette.bg} select-none ${className}`}
        aria-label={`${title} cover artwork`}
      >
        <img
          src={resolvedUrl}
          alt={title}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={handleImgError}
          className="w-full h-full object-cover transition-opacity duration-300"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-transparent pointer-events-none" />
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden bg-gradient-to-br ${palette.bg} select-none ${className}`}
      aria-label={`${title} cover artwork`}
    >
      {/* Bespoke geometric SVG motif per title */}
      <svg
        viewBox="0 0 160 220"
        className="absolute inset-0 w-full h-full opacity-90"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        {theme === 'dune' && (
          <>
            <circle cx="80" cy="78" r="46" fill={palette.accent} opacity="0.26" />
            <circle cx="80" cy="78" r="28" fill="#FFF2CC" opacity="0.82" />
            <path d="M0 154 Q45 124 95 148 T160 138 L160 220 L0 220 Z" fill="#3B1508" opacity="0.88" />
            <path d="M0 176 Q60 156 125 182 T160 170 L160 220 L0 220 Z" fill="#1A0904" opacity="0.92" />
          </>
        )}
        {theme === 'hail-mary' && (
          <>
            <circle cx="122" cy="46" r="18" fill={palette.accent} opacity="0.85" />
            <circle cx="122" cy="46" r="32" fill={palette.accent} opacity="0.18" />
            <ellipse cx="80" cy="138" rx="66" ry="18" fill="none" stroke={palette.accent2} strokeWidth="1.2" opacity="0.55" />
            <ellipse cx="80" cy="138" rx="44" ry="10" fill="none" stroke={palette.accent} strokeWidth="1" opacity="0.5" />
            <polygon points="80,82 94,132 80,124 66,132" fill="#E2E8F0" opacity="0.9" />
            <circle cx="28" cy="44" r="1.5" fill="#fff" opacity="0.8" />
            <circle cx="48" cy="74" r="1" fill="#fff" opacity="0.6" />
            <circle cx="136" cy="102" r="1.5" fill="#fff" opacity="0.7" />
          </>
        )}
        {theme === 'neuromancer' && (
          <>
            <g stroke={palette.accent} strokeWidth="0.7" opacity="0.32">
              <line x1="0" y1="140" x2="160" y2="140" />
              <line x1="0" y1="160" x2="160" y2="160" />
              <line x1="0" y1="185" x2="160" y2="185" />
              <line x1="80" y1="120" x2="10" y2="220" />
              <line x1="80" y1="120" x2="55" y2="220" />
              <line x1="80" y1="120" x2="105" y2="220" />
              <line x1="80" y1="120" x2="150" y2="220" />
            </g>
            <rect x="34" y="64" width="92" height="54" rx="4" fill="none" stroke={palette.accent2} strokeWidth="2" opacity="0.85" />
            <rect x="46" y="76" width="68" height="30" rx="2" fill={palette.accent} opacity="0.2" />
            <circle cx="80" cy="91" r="10" fill={palette.accent} opacity="0.85" />
          </>
        )}
        {theme === 'foundation' && (
          <>
            <circle cx="80" cy="94" r="48" fill="none" stroke={palette.accent} strokeWidth="1.2" opacity="0.45" />
            <circle cx="80" cy="94" r="32" fill="none" stroke={palette.accent} strokeWidth="1.5" opacity="0.75" />
            <circle cx="80" cy="94" r="16" fill={palette.accent} opacity="0.85" />
            <line x1="80" y1="26" x2="80" y2="162" stroke={palette.accent} strokeWidth="0.8" opacity="0.35" />
            <line x1="18" y1="94" x2="142" y2="94" stroke={palette.accent} strokeWidth="0.8" opacity="0.35" />
          </>
        )}
        {theme === 'snow-crash' && (
          <>
            <line x1="20" y1="196" x2="140" y2="44" stroke={palette.accent} strokeWidth="3" opacity="0.9" />
            <line x1="36" y1="202" x2="148" y2="62" stroke="#FF007F" strokeWidth="1.5" opacity="0.75" />
            <rect x="18" y="28" width="124" height="164" fill="none" stroke={palette.accent} strokeWidth="0.8" opacity="0.3" />
          </>
        )}
        {theme === 'hobbit' && (
          <>
            <circle cx="80" cy="74" r="32" fill={palette.accent} opacity="0.8" />
            <polygon points="0,180 48,108 98,180" fill="#123024" />
            <polygon points="56,180 112,92 164,180" fill="#0B2018" />
            <rect x="0" y="176" width="160" height="44" fill="#091913" />
          </>
        )}
        {theme === 'expanse' && (
          <>
            <circle cx="80" cy="96" r="52" fill="none" stroke={palette.accent} strokeWidth="3" opacity="0.8" />
            <circle cx="80" cy="96" r="44" fill="none" stroke={palette.accent2} strokeWidth="1.5" opacity="0.7" />
            <circle cx="80" cy="96" r="34" fill="#030712" opacity="0.75" />
            <circle cx="118" cy="58" r="4" fill="#00F2FE" />
            <path d="M12 184 Q80 146 148 184" fill="none" stroke={palette.accent} strokeWidth="1.2" opacity="0.45" />
          </>
        )}
        {(theme === 'akira' || theme === 'blame') && (
          <>
            <g stroke={palette.accent} strokeWidth="1.4" opacity="0.45">
              <line x1="0" y1="36" x2="160" y2="112" />
              <line x1="0" y1="68" x2="160" y2="144" />
              <line x1="0" y1="100" x2="160" y2="176" />
            </g>
            <rect x="26" y="42" width="108" height="136" fill="none" stroke={palette.accent} strokeWidth="2.2" opacity="0.85" />
            <circle cx="80" cy="108" r="24" fill={palette.accent} opacity="0.88" />
            <rect x="26" y="132" width="108" height="46" fill="#09090B" opacity="0.78" />
          </>
        )}
        {(theme === 'hyperion' ||
          theme === 'three-body' ||
          theme === 'frankenstein' ||
          theme === 'children-time' ||
          theme === 'piranesi') && (
          <>
            <circle cx="52" cy="78" r="22" fill={palette.accent} opacity="0.4" />
            <circle cx="106" cy="96" r="28" fill={palette.accent2} opacity="0.3" />
            <circle cx="80" cy="60" r="10" fill="#fff" opacity="0.75" />
            <path d="M18 166 L80 116 L142 166" fill="none" stroke={palette.accent} strokeWidth="1.4" opacity="0.6" />
          </>
        )}
      </svg>

      {/* Subtle spine sheen and contrast scrim */}
      <div className="absolute inset-y-0 left-0 w-2 bg-gradient-to-r from-black/45 to-transparent pointer-events-none" />
      <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-black/30 pointer-events-none" />

      {/* Crisp Editorial Cover Typography */}
      <div className="relative z-10 h-full flex flex-col justify-between p-2.5">
        {!compact && author && (
          <p
            className="text-[8px] sm:text-[9px] font-semibold tracking-wider uppercase opacity-90 truncate"
            style={{ color: palette.text }}
          >
            {author}
          </p>
        )}
        <div className="mt-auto">
          <p
            className={`font-extrabold leading-tight tracking-tight line-clamp-3 ${
              compact ? 'text-[10px]' : 'text-xs sm:text-[13px]'
            }`}
            style={{ color: palette.text }}
          >
            {title}
          </p>
        </div>
      </div>
    </div>
  );
};
