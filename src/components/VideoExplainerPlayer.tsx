import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Download,
  Maximize2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { VideoBeat, VideoDiagram, VideoStoryboard } from '../../shared/types.ts';

interface VideoExplainerPlayerProps {
  storyboard: VideoStoryboard;
  className?: string;
}

type PlaybackSpeed = 1 | 1.25 | 1.5;

const SPEEDS: PlaybackSpeed[] = [1, 1.25, 1.5];

function wrapLinesByIndex(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
      continue;
    }
    if (lines.length === maxLines - 1) {
      const rest = (current ? `${current} ` : '') + words.slice(i).join(' ');
      lines.push(
        rest.length > maxCharsPerLine
          ? `${rest.slice(0, Math.max(1, maxCharsPerLine - 1)).trim()}…`
          : rest,
      );
      return lines;
    }
    if (current) {
      lines.push(current);
      current = word;
    } else {
      lines.push(
        word.length > maxCharsPerLine
          ? `${word.slice(0, Math.max(1, maxCharsPerLine - 1))}…`
          : word,
      );
      current = '';
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

function formatSeconds(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function safeDownloadFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${slug || 'understandme'}-storyboard.json`;
}

function useSpeechSupport(): boolean {
  return useMemo(() => {
    return typeof window !== 'undefined' && 'speechSynthesis' in window;
  }, []);
}

interface DiagramSvgProps {
  diagram: VideoDiagram;
  beatKey: string;
  reducedMotion: boolean;
  markerId: string;
}

function DiagramSvg({ diagram, beatKey, reducedMotion, markerId }: DiagramSvgProps) {
  const enterDuration = reducedMotion ? 0.01 : 0.42;

  return (
    <svg
      key={beatKey}
      viewBox="0 0 640 320"
      role="img"
      aria-label={`Diagram: ${diagram.kind}`}
      className="h-auto w-full select-none overflow-visible"
    >
      <defs>
        <marker
          id={markerId}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="var(--reader-ink)" />
        </marker>
        <marker
          id={`${markerId}-accent`}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="var(--brand-accent)" />
        </marker>
      </defs>

      {diagram.kind === 'flow' && (
        <FlowDiagram diagram={diagram} enterDuration={enterDuration} reducedMotion={reducedMotion} markerId={markerId} />
      )}
      {diagram.kind === 'cycle' && (
        <CycleDiagram diagram={diagram} enterDuration={enterDuration} reducedMotion={reducedMotion} markerId={markerId} />
      )}
      {diagram.kind === 'comparison' && (
        <ComparisonDiagram diagram={diagram} enterDuration={enterDuration} reducedMotion={reducedMotion} />
      )}
      {diagram.kind === 'timeline' && (
        <TimelineDiagram diagram={diagram} enterDuration={enterDuration} reducedMotion={reducedMotion} />
      )}
      {diagram.kind === 'curve' && (
        <CurveDiagram diagram={diagram} enterDuration={enterDuration} reducedMotion={reducedMotion} />
      )}
    </svg>
  );
}

function FlowDiagram({
  diagram,
  enterDuration,
  reducedMotion,
  markerId,
}: {
  diagram: Extract<VideoDiagram, { kind: 'flow' }>;
  enterDuration: number;
  reducedMotion: boolean;
  markerId: string;
}) {
  const count = diagram.steps.length;
  const padX = 24;
  const gap = count >= 5 ? 20 : 28;
  const totalW = 640 - padX * 2;
  const nodeW = (totalW - gap * (count - 1)) / count;
  const nodeH = 124;
  const nodeY = 98;
  const charsPerLine = count >= 5 ? 13 : count === 4 ? 15 : 18;

  return (
    <g>
      {diagram.steps.map((step, i) => {
        const x = padX + i * (nodeW + gap);
        const cx = x + nodeW / 2;
        const isHi = Boolean(step.highlight);
        const labelLines = wrapLinesByIndex(step.label, charsPerLine, 3);
        const detailLines = step.detail ? wrapLinesByIndex(step.detail, charsPerLine + 2, 2) : [];
        const delay = reducedMotion ? 0 : i * 0.1;

        return (
          <g key={`${step.label}-${i}`}>
            {i > 0 && (
              <motion.line
                x1={x - gap + 3}
                y1={nodeY + nodeH / 2}
                x2={x - 5}
                y2={nodeY + nodeH / 2}
                stroke="var(--reader-ink)"
                strokeWidth="2"
                strokeOpacity="0.55"
                markerEnd={`url(#${markerId})`}
                initial={{ pathLength: reducedMotion ? 1 : 0, opacity: reducedMotion ? 1 : 0 }}
                animate={{ pathLength: 1, opacity: 1 }}
                transition={{ duration: enterDuration, delay: Math.max(0, delay - 0.04) }}
              />
            )}

            <motion.g
              initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: enterDuration, delay, ease: [0.22, 1, 0.36, 1] }}
            >
              <rect
                x={x}
                y={nodeY}
                width={nodeW}
                height={nodeH}
                rx="14"
                fill={isHi ? 'var(--brand-accent)' : 'var(--reader-surface)'}
                stroke={isHi ? 'var(--brand-accent-ink)' : 'var(--reader-border)'}
                strokeWidth={isHi ? '1.75' : '1.25'}
              />
              <circle
                cx={x + 18}
                cy={nodeY + 18}
                r="10"
                fill={isHi ? 'var(--brand-accent-ink)' : 'var(--reader-subtle)'}
              />
              <text
                x={x + 18}
                y={nodeY + 21.5}
                textAnchor="middle"
                fontSize="10"
                fontWeight="700"
                fontFamily="var(--font-mono)"
                fill={isHi ? 'var(--brand-accent)' : 'var(--reader-muted)'}
              >
                {i + 1}
              </text>

              <text
                x={cx}
                y={nodeY + (detailLines.length > 0 ? 54 : 64)}
                textAnchor="middle"
                fontSize={count >= 5 ? '12' : '13'}
                fontWeight="700"
                fontFamily="var(--font-sans)"
                fill={isHi ? 'var(--brand-accent-ink)' : 'var(--reader-ink)'}
              >
                {labelLines.map((line, li) => (
                  <tspan key={li} x={cx} dy={li === 0 ? 0 : 15}>
                    {line}
                  </tspan>
                ))}
              </text>

              {detailLines.length > 0 && (
                <text
                  x={cx}
                  y={nodeY + 95}
                  textAnchor="middle"
                  fontSize="10.2"
                  fontFamily="var(--font-sans)"
                  fill={isHi ? 'var(--brand-accent-ink)' : 'var(--reader-muted)'}
                  opacity={isHi ? 0.82 : 0.95}
                >
                  {detailLines.map((line, li) => (
                    <tspan key={li} x={cx} dy={li === 0 ? 0 : 12.5}>
                      {line}
                    </tspan>
                  ))}
                </text>
              )}
            </motion.g>
          </g>
        );
      })}
    </g>
  );
}

function CycleDiagram({
  diagram,
  enterDuration,
  reducedMotion,
  markerId,
}: {
  diagram: Extract<VideoDiagram, { kind: 'cycle' }>;
  enterDuration: number;
  reducedMotion: boolean;
  markerId: string;
}) {
  const cx = 320;
  const cy = 160;
  const rx = 200;
  const ry = 104;
  const count = diagram.steps.length;
  const nodeW = 138;
  const nodeH = 54;

  const positions = diagram.steps.map((_, i) => {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / count;
    return {
      angle,
      x: cx + rx * Math.cos(angle),
      y: cy + ry * Math.sin(angle),
    };
  });

  return (
    <g>
      {/* Subtle dashed orbit guide */}
      <ellipse
        cx={cx}
        cy={cy}
        rx={rx}
        ry={ry}
        fill="none"
        stroke="var(--reader-border)"
        strokeWidth="1.25"
        strokeDasharray="5 5"
      />

      {/* Directional arcs */}
      {positions.map((pos, i) => {
        const next = positions[(i + 1) % count];
        const midAngle = pos.angle + Math.PI / count;
        const arcRx = rx * 1.03;
        const arcRy = ry * 1.03;
        const ctrlX = cx + arcRx * Math.cos(midAngle);
        const ctrlY = cy + arcRy * Math.sin(midAngle);
        const startX = pos.x + (next.x - pos.x) * 0.24;
        const startY = pos.y + (next.y - pos.y) * 0.24;
        const endX = next.x - (next.x - pos.x) * 0.24;
        const endY = next.y - (next.y - pos.y) * 0.24;
        const d = `M ${startX.toFixed(1)} ${startY.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${endX.toFixed(1)} ${endY.toFixed(1)}`;
        return (
          <motion.path
            key={`arc-${i}`}
            d={d}
            fill="none"
            stroke="var(--reader-ink)"
            strokeOpacity="0.52"
            strokeWidth="1.75"
            markerEnd={`url(#${markerId})`}
            initial={{ pathLength: reducedMotion ? 1 : 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: enterDuration, delay: reducedMotion ? 0 : i * 0.08 }}
          />
        );
      })}

      {/* Center hub label */}
      {diagram.centerLabel && (
        <motion.g
          initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.92 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: enterDuration }}
        >
          <rect
            x={cx - 66}
            y={cy - 26}
            width="132"
            height="52"
            rx="26"
            fill="var(--reader-subtle)"
            stroke="var(--reader-border)"
            strokeWidth="1"
          />
          <text
            x={cx}
            y={cy - 2}
            textAnchor="middle"
            fontSize="11.5"
            fontWeight="600"
            fontFamily="var(--font-serif)"
            fill="var(--reader-ink)"
          >
            {wrapLinesByIndex(diagram.centerLabel, 17, 2).map((line, li, arr) => (
              <tspan
                key={li}
                x={cx}
                dy={li === 0 ? (arr.length === 1 ? 5 : -1) : 14}
              >
                {line}
              </tspan>
            ))}
          </text>
        </motion.g>
      )}

      {/* Cycle nodes */}
      {diagram.steps.map((step, i) => {
        const pos = positions[i];
        const isHi = Boolean(step.highlight);
        const lines = wrapLinesByIndex(step.label, 18, 2);
        return (
          <motion.g
            key={`${step.label}-${i}`}
            initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: enterDuration, delay: reducedMotion ? 0 : i * 0.09 }}
          >
            <rect
              x={pos.x - nodeW / 2}
              y={pos.y - nodeH / 2}
              width={nodeW}
              height={nodeH}
              rx="12"
              fill={isHi ? 'var(--brand-accent)' : 'var(--reader-surface)'}
              stroke={isHi ? 'var(--brand-accent-ink)' : 'var(--reader-border)'}
              strokeWidth={isHi ? '1.75' : '1.25'}
            />
            <text
              x={pos.x}
              y={pos.y}
              textAnchor="middle"
              fontSize="12"
              fontWeight="700"
              fontFamily="var(--font-sans)"
              fill={isHi ? 'var(--brand-accent-ink)' : 'var(--reader-ink)'}
            >
              {lines.map((line, li) => (
                <tspan key={li} x={pos.x} dy={li === 0 ? (lines.length === 1 ? 4 : -3) : 14}>
                  {line}
                </tspan>
              ))}
            </text>
          </motion.g>
        );
      })}
    </g>
  );
}

function ComparisonDiagram({
  diagram,
  enterDuration,
  reducedMotion,
}: {
  diagram: Extract<VideoDiagram, { kind: 'comparison' }>;
  enterDuration: number;
  reducedMotion: boolean;
}) {
  const renderCard = (
    title: string,
    points: string[],
    x: number,
    isAccent: boolean,
    delayOffset: number,
  ) => {
    const w = 276;
    const h = 256;
    const y = 32;
    return (
      <motion.g
        initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: enterDuration, delay: reducedMotion ? 0 : delayOffset }}
      >
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          rx="14"
          fill="var(--reader-surface)"
          stroke={isAccent ? 'var(--brand-accent)' : 'var(--reader-border)'}
          strokeWidth={isAccent ? '2' : '1.25'}
        />
        <rect
          x={x}
          y={y}
          width={w}
          height="46"
          rx="14"
          fill={isAccent ? 'var(--brand-accent)' : 'var(--reader-subtle)'}
        />
        <rect
          x={x}
          y={y + 30}
          width={w}
          height="16"
          fill={isAccent ? 'var(--brand-accent)' : 'var(--reader-subtle)'}
        />
        <text
          x={x + 18}
          y={y + 28}
          fontSize="13.5"
          fontWeight="700"
          fontFamily="var(--font-serif)"
          fill={isAccent ? 'var(--brand-accent-ink)' : 'var(--reader-ink)'}
        >
          {wrapLinesByIndex(title, 26, 1)[0] || title}
        </text>

        {points.map((pt, idx) => {
          const py = y + 74 + idx * 44;
          const lines = wrapLinesByIndex(pt, 32, 2);
          return (
            <motion.g
              key={`${pt}-${idx}`}
              initial={reducedMotion ? { opacity: 1 } : { opacity: 0, x: isAccent ? 6 : -6 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{
                duration: enterDuration * 0.85,
                delay: reducedMotion ? 0 : delayOffset + 0.08 + idx * 0.08,
              }}
            >
              <circle
                cx={x + 22}
                cy={py}
                r="4"
                fill={isAccent ? 'var(--brand-accent)' : 'var(--reader-muted)'}
              />
              <text
                x={x + 36}
                y={py + 4}
                fontSize="11.5"
                fontFamily="var(--font-sans)"
                fill="var(--reader-ink)"
              >
                {lines.map((line, li) => (
                  <tspan key={li} x={x + 36} dy={li === 0 ? 0 : 14}>
                    {line}
                  </tspan>
                ))}
              </text>
            </motion.g>
          );
        })}
      </motion.g>
    );
  };

  return (
    <g>
      {renderCard(diagram.leftTitle, diagram.leftPoints, 26, false, 0)}
      {renderCard(diagram.rightTitle, diagram.rightPoints, 338, true, 0.12)}
      <circle
        cx="320"
        cy="160"
        r="16"
        fill="var(--reader-ink)"
        stroke="var(--reader-bg)"
        strokeWidth="3"
      />
      <text
        x="320"
        y="164"
        textAnchor="middle"
        fontSize="9.5"
        fontWeight="700"
        fontFamily="var(--font-mono)"
        fill="var(--reader-bg)"
      >
        VS
      </text>
    </g>
  );
}

function TimelineDiagram({
  diagram,
  enterDuration,
  reducedMotion,
}: {
  diagram: Extract<VideoDiagram, { kind: 'timeline' }>;
  enterDuration: number;
  reducedMotion: boolean;
}) {
  const count = diagram.events.length;
  const startX = 68;
  const endX = 572;
  const spineY = 158;
  const stepX = count > 1 ? (endX - startX) / (count - 1) : 0;

  return (
    <g>
      <motion.line
        x1={startX}
        y1={spineY}
        x2={endX}
        y2={spineY}
        stroke="var(--reader-border)"
        strokeWidth="3"
        strokeLinecap="round"
        initial={{ pathLength: reducedMotion ? 1 : 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: enterDuration }}
      />

      {diagram.events.map((evt, i) => {
        const cx = startX + i * stepX;
        const isAbove = i % 2 === 0;
        const isActive = Boolean(evt.active);
        const cardW = 122;
        const cardH = evt.note ? 68 : 44;
        const cardY = isAbove ? spineY - 34 - cardH : spineY + 34;
        const labelLines = wrapLinesByIndex(evt.label, 15, 2);
        const noteLines = evt.note ? wrapLinesByIndex(evt.note, 17, 2) : [];

        return (
          <motion.g
            key={`${evt.label}-${i}`}
            initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: isAbove ? -8 : 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: enterDuration, delay: reducedMotion ? 0 : i * 0.1 }}
          >
            <line
              x1={cx}
              y1={spineY + (isAbove ? -10 : 10)}
              x2={cx}
              y2={isAbove ? cardY + cardH : cardY}
              stroke={isActive ? 'var(--brand-accent)' : 'var(--reader-border)'}
              strokeWidth="2"
            />
            {isActive && (
              <circle cx={cx} cy={spineY} r="14" fill="var(--brand-accent)" opacity="0.32" />
            )}
            <circle
              cx={cx}
              cy={spineY}
              r={isActive ? '8' : '6'}
              fill={isActive ? 'var(--brand-accent)' : 'var(--reader-surface)'}
              stroke={isActive ? 'var(--brand-accent-ink)' : 'var(--reader-ink)'}
              strokeWidth="2"
            />
            <rect
              x={cx - cardW / 2}
              y={cardY}
              width={cardW}
              height={cardH}
              rx="10"
              fill={isActive ? 'var(--brand-accent)' : 'var(--reader-surface)'}
              stroke={isActive ? 'var(--brand-accent-ink)' : 'var(--reader-border)'}
              strokeWidth={isActive ? '1.6' : '1.15'}
            />
            <text
              x={cx}
              y={cardY + (noteLines.length > 0 ? 20 : cardH / 2 + 4)}
              textAnchor="middle"
              fontSize="11.2"
              fontWeight="700"
              fontFamily="var(--font-sans)"
              fill={isActive ? 'var(--brand-accent-ink)' : 'var(--reader-ink)'}
            >
              {labelLines.map((line, li) => (
                <tspan key={li} x={cx} dy={li === 0 ? 0 : 13}>
                  {line}
                </tspan>
              ))}
            </text>
            {noteLines.length > 0 && (
              <text
                x={cx}
                y={cardY + 46}
                textAnchor="middle"
                fontSize="9.6"
                fontFamily="var(--font-sans)"
                fill={isActive ? 'var(--brand-accent-ink)' : 'var(--reader-muted)'}
                opacity="0.88"
              >
                {noteLines.map((line, li) => (
                  <tspan key={li} x={cx} dy={li === 0 ? 0 : 11.5}>
                    {line}
                  </tspan>
                ))}
              </text>
            )}
          </motion.g>
        );
      })}
    </g>
  );
}

function CurveDiagram({
  diagram,
  enterDuration,
  reducedMotion,
}: {
  diagram: Extract<VideoDiagram, { kind: 'curve' }>;
  enterDuration: number;
  reducedMotion: boolean;
}) {
  const plotLeft = 68;
  const plotTop = 52;
  const plotW = 532;
  const plotH = 204;
  const plotBottom = plotTop + plotH;

  const toX = (v: number) => plotLeft + (Math.max(0, Math.min(100, v)) / 100) * plotW;
  const toY = (v: number) => plotBottom - (Math.max(0, Math.min(100, v)) / 100) * plotH;

  const gridTicks = [0, 25, 50, 75, 100];

  return (
    <g>
      {/* Title */}
      <text
        x={plotLeft}
        y="28"
        fontSize="13.5"
        fontWeight="700"
        fontFamily="var(--font-serif)"
        fill="var(--reader-ink)"
      >
        {wrapLinesByIndex(diagram.title, 44, 1)[0] || diagram.title}
      </text>

      {/* Legend */}
      <g>
        {diagram.series.map((s, idx) => {
          const lx = plotLeft + idx * 148;
          const isAccent = s.accent ?? idx === 0;
          return (
            <g key={`legend-${idx}`} transform={`translate(${lx}, 35)`}>
              <line
                x1="0"
                y1="7"
                x2="16"
                y2="7"
                stroke={isAccent ? 'var(--brand-accent)' : 'var(--reader-muted)'}
                strokeWidth={isAccent ? '3.5' : '2'}
                strokeLinecap="round"
                strokeDasharray={isAccent ? undefined : '4 3'}
              />
              <text
                x="22"
                y="10.5"
                fontSize="10"
                fontWeight="600"
                fontFamily="var(--font-sans)"
                fill="var(--reader-muted)"
              >
                {wrapLinesByIndex(s.label, 18, 1)[0] || s.label}
              </text>
            </g>
          );
        })}
      </g>

      {/* Horizontal grid */}
      {gridTicks.map((t) => (
        <line
          key={`hy-${t}`}
          x1={plotLeft}
          y1={toY(t)}
          x2={plotLeft + plotW}
          y2={toY(t)}
          stroke="var(--reader-border)"
          strokeOpacity={t === 0 ? '0.95' : '0.45'}
          strokeWidth={t === 0 ? '1.5' : '1'}
          strokeDasharray={t === 0 ? undefined : '4 4'}
        />
      ))}

      {/* Y axis */}
      <line
        x1={plotLeft}
        y1={plotTop}
        x2={plotLeft}
        y2={plotBottom}
        stroke="var(--reader-border)"
        strokeWidth="1.5"
      />

      {/* Y label */}
      <text
        x={22}
        y={plotTop + plotH / 2}
        textAnchor="middle"
        fontSize="11"
        fontWeight="600"
        fontFamily="var(--font-mono)"
        fill="var(--reader-muted)"
        transform={`rotate(-90, 22, ${plotTop + plotH / 2})`}
      >
        {diagram.yLabel}
      </text>

      {/* X label */}
      <text
        x={plotLeft + plotW / 2}
        y={plotBottom + 36}
        textAnchor="middle"
        fontSize="11"
        fontWeight="600"
        fontFamily="var(--font-mono)"
        fill="var(--reader-muted)"
      >
        {diagram.xLabel}
      </text>

      {/* Series paths */}
      {diagram.series.map((series, sIdx) => {
        const isAccent = series.accent ?? sIdx === 0;
        const pathData = series.points
          .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${toX(pt.x).toFixed(1)} ${toY(pt.y).toFixed(1)}`)
          .join(' ');
        const lastPt = series.points[series.points.length - 1];

        return (
          <g key={`series-${sIdx}`}>
            {/* Contrast halo behind yellow accent stroke for legibility on Paper/Sepia */}
            {isAccent && (
              <motion.path
                d={pathData}
                fill="none"
                stroke="var(--reader-ink)"
                strokeOpacity="0.45"
                strokeWidth="5.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                initial={{ pathLength: reducedMotion ? 1 : 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: enterDuration * 1.65, ease: 'easeOut' }}
              />
            )}
            <motion.path
              d={pathData}
              fill="none"
              stroke={isAccent ? 'var(--brand-accent)' : 'var(--reader-muted)'}
              strokeWidth={isAccent ? '3' : '2'}
              strokeDasharray={isAccent ? undefined : '5 4'}
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={{ pathLength: reducedMotion ? 1 : 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: enterDuration * 1.65, delay: sIdx * 0.1, ease: 'easeOut' }}
            />
            {lastPt && (
              <motion.circle
                cx={toX(lastPt.x)}
                cy={toY(lastPt.y)}
                r={isAccent ? '5' : '3.5'}
                fill={isAccent ? 'var(--brand-accent)' : 'var(--reader-muted)'}
                stroke={isAccent ? 'var(--brand-accent-ink)' : 'var(--reader-surface)'}
                strokeWidth="1.5"
                initial={{ scale: reducedMotion ? 1 : 0, opacity: reducedMotion ? 1 : 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: 0.25, delay: reducedMotion ? 0 : enterDuration * 1.4 }}
              />
            )}
          </g>
        );
      })}
    </g>
  );
}

export function VideoExplainerPlayer({ storyboard, className = '' }: VideoExplainerPlayerProps) {
  const reducedMotion = Boolean(useReducedMotion());
  const markerId = useId().replace(/:/g, '');
  const speechSupported = useSpeechSupport();

  const [beatIndex, setBeatIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [elapsedInBeat, setElapsedInBeat] = useState(0);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const lastTickRef = useRef<number | null>(null);
  const activeBeat: VideoBeat | undefined = storyboard.beats[beatIndex] ?? storyboard.beats[0];
  const totalBeats = storyboard.beats.length;

  const stopSpeech = useCallback(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore synthesis errors
    }
  }, []);

  const speakBeat = useCallback(
    (beat: VideoBeat | undefined, rate: PlaybackSpeed) => {
      if (!voiceEnabled || !speechSupported || !beat) return;
      stopSpeech();
      try {
        const utter = new SpeechSynthesisUtterance(beat.narration);
        utter.rate = rate;
        window.speechSynthesis.speak(utter);
      } catch {
        // ignore synthesis errors
      }
    },
    [voiceEnabled, speechSupported, stopSpeech],
  );

  // Reset playback if storyboard changes
  useEffect(() => {
    stopSpeech();
    setBeatIndex(0);
    setElapsedInBeat(0);
    setIsPlaying(false);
    return () => {
      stopSpeech();
    };
  }, [storyboard, stopSpeech]);

  // Cancel speech on unmount
  useEffect(() => {
    return () => stopSpeech();
  }, [stopSpeech]);

  // Trigger speech whenever playing and beat changes
  useEffect(() => {
    if (isPlaying && voiceEnabled && activeBeat) {
      speakBeat(activeBeat, speed);
    } else if (!isPlaying || !voiceEnabled) {
      stopSpeech();
    }
  }, [isPlaying, voiceEnabled, beatIndex, activeBeat, speed, speakBeat, stopSpeech]);

  // Playback timer loop
  useEffect(() => {
    if (!isPlaying || !activeBeat) {
      lastTickRef.current = null;
      return;
    }

    let rafId = 0;
    const step = (now: number) => {
      if (lastTickRef.current === null) {
        lastTickRef.current = now;
      }
      const deltaSec = ((now - lastTickRef.current) / 1000) * speed;
      lastTickRef.current = now;

      setElapsedInBeat((prev) => {
        const next = prev + deltaSec;
        if (next >= activeBeat.durationSec) {
          if (beatIndex < totalBeats - 1) {
            setBeatIndex((b) => b + 1);
            return 0;
          }
          setIsPlaying(false);
          return activeBeat.durationSec;
        }
        return next;
      });

      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
      lastTickRef.current = null;
    };
  }, [isPlaying, activeBeat, beatIndex, totalBeats, speed]);

  // Close lightbox on Escape
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setExpanded(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  const jumpToBeat = (index: number) => {
    const clamped = Math.max(0, Math.min(totalBeats - 1, index));
    setBeatIndex(clamped);
    setElapsedInBeat(0);
    lastTickRef.current = null;
  };

  const handlePlayPause = () => {
    if (!activeBeat) return;
    if (!isPlaying && beatIndex === totalBeats - 1 && elapsedInBeat >= activeBeat.durationSec) {
      setBeatIndex(0);
      setElapsedInBeat(0);
      setIsPlaying(true);
      return;
    }
    setIsPlaying((prev) => !prev);
  };

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify(storyboard, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safeDownloadFilename(storyboard.title);
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const cumulativeElapsed = useMemo(() => {
    let total = 0;
    for (let i = 0; i < beatIndex; i += 1) {
      total += storyboard.beats[i]?.durationSec ?? 0;
    }
    return total + elapsedInBeat;
  }, [storyboard.beats, beatIndex, elapsedInBeat]);

  if (!activeBeat) return null;

  const renderPlayerBody = (isLightbox: boolean) => (
    <div className={isLightbox ? 'flex flex-col gap-4' : 'space-y-3'}>
      {/* Stage header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className={`font-serif font-semibold leading-snug text-[var(--reader-ink)] ${isLightbox ? 'text-xl' : 'text-[15px]'}`}>
            {storyboard.title}
          </h3>
          <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--reader-muted)]">
            {storyboard.summary}
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-[var(--reader-subtle)] px-2 py-0.5 font-mono text-[10px] font-medium text-[var(--reader-muted)]">
          {formatSeconds(cumulativeElapsed)} / {formatSeconds(storyboard.totalDurationSec)}
        </span>
      </div>

      {/* Animated SVG stage */}
      <div className="overflow-hidden rounded-xl border border-[var(--reader-border)] bg-[var(--reader-bg)]">
        <div className="flex items-center justify-between border-b border-[var(--reader-border)]/70 bg-[var(--reader-surface)]/70 px-3 py-1.5">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--reader-muted)]">
            Beat {beatIndex + 1} / {totalBeats} · {activeBeat.title}
          </span>
          <span className="rounded bg-[var(--brand-accent)] px-2 py-0.5 font-mono text-[9.5px] font-bold text-[var(--brand-accent-ink)]">
            {activeBeat.callout}
          </span>
        </div>

        <div className={`px-2 py-3 sm:px-3 ${isLightbox ? 'py-5' : ''}`}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={`${beatIndex}-${activeBeat.id}`}
              initial={reducedMotion ? { opacity: 1 } : { opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, x: -10 }}
              transition={{ duration: reducedMotion ? 0.01 : 0.22 }}
            >
              <DiagramSvg
                diagram={activeBeat.diagram}
                beatKey={`${isLightbox ? 'lb' : 'inline'}-${beatIndex}-${activeBeat.id}`}
                reducedMotion={reducedMotion}
                markerId={`${markerId}-${isLightbox ? 'lb' : 'inline'}-${beatIndex}`}
              />
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* Interactive beat scrubber */}
      <div
        role="group"
        aria-label="Storyboard scrubber"
        className="flex items-center gap-1"
      >
        {storyboard.beats.map((beat, idx) => {
          const fillPct =
            idx < beatIndex
              ? 100
              : idx === beatIndex
                ? Math.min(100, (elapsedInBeat / Math.max(1, beat.durationSec)) * 100)
                : 0;
          return (
            <button
              key={beat.id}
              type="button"
              onClick={() => jumpToBeat(idx)}
              title={`Beat ${idx + 1}: ${beat.title} (${beat.durationSec}s)`}
              aria-label={`Jump to beat ${idx + 1}: ${beat.title}`}
              aria-current={idx === beatIndex ? 'step' : undefined}
              style={{ flexGrow: beat.durationSec }}
              className="group relative h-2 min-w-0 overflow-hidden rounded-full bg-[var(--reader-subtle)] hover:opacity-90"
            >
              <span
                className="block h-full rounded-full bg-[var(--brand-accent)] transition-[width] duration-100"
                style={{ width: `${fillPct}%` }}
              />
            </button>
          );
        })}
      </div>

      {/* Controls bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => jumpToBeat(beatIndex - 1)}
            disabled={beatIndex === 0}
            aria-label="Previous beat"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--reader-border)] text-[var(--reader-ink)] hover:bg-[var(--reader-code-bg)] disabled:opacity-35"
          >
            <SkipBack className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={handlePlayPause}
            aria-label={isPlaying ? 'Pause explainer' : 'Play explainer'}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--reader-ink)] px-3 text-xs font-semibold text-[var(--reader-bg)] hover:opacity-90"
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            <span>{isPlaying ? 'Pause' : 'Play'}</span>
          </button>

          <button
            type="button"
            onClick={() => jumpToBeat(beatIndex + 1)}
            disabled={beatIndex === totalBeats - 1}
            aria-label="Next beat"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--reader-border)] text-[var(--reader-ink)] hover:bg-[var(--reader-code-bg)] disabled:opacity-35"
          >
            <SkipForward className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1">
          {/* Speed selector */}
          <div
            role="group"
            aria-label="Playback speed"
            className="inline-flex items-center rounded-lg bg-[var(--reader-subtle)] p-0.5 font-mono text-[10px]"
          >
            {SPEEDS.map((opt) => (
              <button
                key={opt}
                type="button"
                aria-pressed={speed === opt}
                onClick={() => setSpeed(opt)}
                className={`rounded-md px-1.5 py-1 font-semibold ${
                  speed === opt
                    ? 'bg-[var(--reader-surface)] text-[var(--reader-ink)] shadow-2xs'
                    : 'text-[var(--reader-muted)] hover:text-[var(--reader-ink)]'
                }`}
              >
                {opt}x
              </button>
            ))}
          </div>

          {speechSupported && (
            <button
              type="button"
              onClick={() => setVoiceEnabled((prev) => !prev)}
              aria-pressed={voiceEnabled}
              aria-label={voiceEnabled ? 'Mute voiceover' : 'Enable voiceover'}
              title={voiceEnabled ? 'Voiceover on' : 'Voiceover off'}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border ${
                voiceEnabled
                  ? 'border-[var(--brand-accent-ink)]/30 bg-[var(--brand-accent)] text-[var(--brand-accent-ink)]'
                  : 'border-[var(--reader-border)] text-[var(--reader-muted)] hover:bg-[var(--reader-code-bg)] hover:text-[var(--reader-ink)]'
              }`}
            >
              {voiceEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            </button>
          )}

          <button
            type="button"
            onClick={handleDownloadJson}
            aria-label="Download storyboard JSON"
            title="Download JSON"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--reader-border)] text-[var(--reader-muted)] hover:bg-[var(--reader-code-bg)] hover:text-[var(--reader-ink)]"
          >
            <Download className="h-3.5 w-3.5" />
          </button>

          {!isLightbox && (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              aria-label="Expand video player"
              title="Expand"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--reader-border)] text-[var(--reader-muted)] hover:bg-[var(--reader-code-bg)] hover:text-[var(--reader-ink)]"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Synced beat transcript */}
      <div className={`space-y-1.5 ${isLightbox ? 'grid gap-2 sm:grid-cols-2 sm:space-y-0' : ''}`}>
        {storyboard.beats.map((beat, idx) => {
          const isCurrent = idx === beatIndex;
          return (
            <button
              key={beat.id}
              type="button"
              onClick={() => jumpToBeat(idx)}
              className={`block w-full rounded-lg border px-3 py-2 text-left transition-colors ${
                isCurrent
                  ? 'border-[var(--brand-accent)] bg-[var(--brand-accent)]/16 text-[var(--reader-ink)]'
                  : 'border-[var(--reader-border)]/70 bg-[var(--reader-surface)]/55 text-[var(--reader-muted)] hover:border-[var(--reader-border)] hover:text-[var(--reader-ink)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold">
                  {idx + 1}. {beat.title}
                </span>
                <span className="font-mono text-[9.5px] opacity-75">{beat.durationSec}s</span>
              </div>
              <p className="mt-1 text-[11.5px] leading-relaxed">{beat.narration}</p>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className={className}>
      {renderPlayerBody(false)}

      {/* Expand Lightbox (portaled to body so it escapes drawer stacking contexts) */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {expanded && (
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-label="Expanded animated video explainer"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setExpanded(false)}
                className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
              >
                <motion.div
                  initial={reducedMotion ? { opacity: 1 } : { scale: 0.96, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={reducedMotion ? { opacity: 0 } : { scale: 0.96, opacity: 0 }}
                  onClick={(e) => e.stopPropagation()}
                  className="relative max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-[var(--reader-border)] bg-[var(--reader-surface)] p-5 text-[var(--reader-ink)] shadow-2xl sm:p-6"
                >
                  <button
                    type="button"
                    onClick={() => setExpanded(false)}
                    aria-label="Close expanded video player"
                    className="absolute right-4 top-4 inline-flex h-8 w-8 items-center justify-center rounded-full border border-[var(--reader-border)] bg-[var(--reader-bg)] text-[var(--reader-ink)] hover:bg-[var(--reader-code-bg)]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                  <div className="pr-10">{renderPlayerBody(true)}</div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </div>
  );
}
