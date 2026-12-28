import type { DocumentFormat } from '../../shared/types.ts';
import { getBookCoverPalette, getCoverMotifIndex } from '../lib/book-cover.ts';

interface BookCoverProps {
  id: string;
  title: string;
  author?: string | null;
  format: DocumentFormat;
  size?: 'hero' | 'shelf';
  className?: string;
}

export function BookCover({
  id,
  title,
  author,
  format,
  size = 'shelf',
  className = '',
}: BookCoverProps) {
  const palette = getBookCoverPalette(title, id);
  const motif = getCoverMotifIndex(title, id);
  const isHero = size === 'hero';

  return (
    <div
      style={{
        background: `linear-gradient(155deg, ${palette.bg} 0%, ${palette.bgDeep} 100%)`,
        color: palette.ink,
      }}
      className={`relative flex aspect-[3/4] flex-col justify-between overflow-hidden rounded-lg select-none shadow-[0_8px_20px_-8px_rgba(28,27,24,0.35),inset_0_1px_0_rgba(255,255,255,0.12)] ${
        isHero ? 'p-5 sm:p-6' : 'p-3.5'
      } ${className}`}
    >
      {/* Book spine crease */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 w-3"
        style={{
          background:
            'linear-gradient(90deg, rgba(0,0,0,0.28) 0%, rgba(255,255,255,0.08) 42%, rgba(0,0,0,0.1) 68%, transparent 100%)',
        }}
      />

      {/* Deterministic editorial geometric motif */}
      <svg
        aria-hidden="true"
        viewBox="0 0 120 160"
        preserveAspectRatio="xMidYMid slice"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.16]"
      >
        {motif === 0 && (
          <>
            <circle cx="96" cy="126" r="46" fill="none" stroke={palette.ink} strokeWidth="1" />
            <circle cx="96" cy="126" r="30" fill="none" stroke={palette.accent} strokeWidth="1" />
            <line x1="18" y1="36" x2="102" y2="36" stroke={palette.ink} strokeWidth="0.75" />
          </>
        )}
        {motif === 1 && (
          <>
            <rect x="20" y="20" width="80" height="120" fill="none" stroke={palette.ink} strokeWidth="0.8" />
            <rect x="26" y="26" width="68" height="108" fill="none" stroke={palette.accent} strokeWidth="0.7" />
          </>
        )}
        {motif === 2 && (
          <>
            <path d="M10 130 Q 60 72 118 118" fill="none" stroke={palette.ink} strokeWidth="1" />
            <path d="M10 142 Q 60 88 118 132" fill="none" stroke={palette.accent} strokeWidth="0.9" />
            <circle cx="88" cy="40" r="14" fill="none" stroke={palette.ink} strokeWidth="0.8" />
          </>
        )}
        {motif === 3 && (
          <>
            <line x1="0" y1="120" x2="120" y2="48" stroke={palette.ink} strokeWidth="0.8" />
            <line x1="0" y1="134" x2="120" y2="62" stroke={palette.accent} strokeWidth="0.8" />
            <line x1="0" y1="148" x2="120" y2="76" stroke={palette.ink} strokeWidth="0.6" />
          </>
        )}
      </svg>

      {/* Top format folio mark */}
      <div className="relative z-10 flex items-center justify-between pl-2">
        <span
          className="font-mono text-[9px] font-semibold uppercase tracking-[0.18em]"
          style={{ color: palette.muted }}
        >
          {format}
        </span>
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 rounded-full"
          style={{ backgroundColor: palette.accent }}
        />
      </div>

      {/* Center / bottom typographic title */}
      <div className="relative z-10 pl-2">
        <div
          aria-hidden="true"
          className={`mb-2.5 h-[2px] ${isHero ? 'w-10' : 'w-6'}`}
          style={{ backgroundColor: palette.accent }}
        />
        <p
          className={`font-serif font-medium leading-[1.16] tracking-[-0.015em] ${
            isHero ? 'line-clamp-4 text-xl sm:text-2xl' : 'line-clamp-3 text-[15px]'
          }`}
        >
          {title}
        </p>
        {author && (
          <p
            className={`mt-1.5 line-clamp-2 font-sans leading-snug ${isHero ? 'text-xs' : 'text-[10px]'}`}
            style={{ color: palette.muted }}
          >
            {author}
          </p>
        )}
      </div>

      {/* Subtle bottom rule */}
      <div
        aria-hidden="true"
        className="relative z-10 ml-2 border-t pt-2 font-serif text-[9px] italic tracking-wide"
        style={{ borderColor: palette.rule, color: palette.muted }}
      >
        Annotated Folio
      </div>
    </div>
  );
}
