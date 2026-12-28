interface ReadingProgressHairlineProps {
  /** Normalized reading progress from 0 to 1 */
  ratio: number;
}

export function ReadingProgressHairline({ ratio }: ReadingProgressHairlineProps) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  return (
    <div
      aria-hidden="true"
      className="reading-progress-track"
    >
      <div
        className="reading-progress-fill"
        style={{ transform: `scaleX(${clamped})` }}
      />
    </div>
  );
}
