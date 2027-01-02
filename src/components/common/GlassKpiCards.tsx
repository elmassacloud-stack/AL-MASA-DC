import React, { useRef, useState } from 'react';
import styles from './GlassKpiCards.module.css';

export type GlassKpiTint =
  | 'blue'
  | 'red'
  | 'amber'
  | 'pink'
  | 'teal'
  | 'emerald'
  | 'indigo'
  | 'slate';

const TINT_CLASS_MAP: Record<GlassKpiTint, string> = {
  blue: styles.tintBlue,
  red: styles.tintRed,
  amber: styles.tintAmber,
  pink: styles.tintPink,
  teal: styles.tintTeal,
  emerald: styles.tintEmerald,
  indigo: styles.tintIndigo,
  slate: styles.tintSlate
};

export type GlassKpiDarkValueColor =
  | 'cyan'
  | 'emerald'
  | 'amber'
  | 'red'
  | 'sky'
  | 'mint'
  | 'teal'
  | 'rose'
  | 'crimson'
  | 'lavender'
  | 'orange';

const DARK_VALUE_COLOR_CLASS_MAP: Record<GlassKpiDarkValueColor, string> = {
  cyan: styles.darkValueCyan,
  emerald: styles.darkValueEmerald,
  amber: styles.darkValueAmber,
  red: styles.darkValueRed,
  sky: styles.darkValueSky,
  mint: styles.darkValueMint,
  teal: styles.darkValueTeal,
  rose: styles.darkValueRose,
  crimson: styles.darkValueCrimson,
  lavender: styles.darkValueLavender,
  orange: styles.darkValueOrange
};

/**
 * Automatic dark-mode numeric palette mapped by card tint so every existing
 * and future GlassKpiCard inherits vivid dashboard number colors automatically
 * without needing per-card overrides (explicit `darkValueColor` still wins).
 */
const DEFAULT_DARK_VALUE_COLOR_BY_TINT: Record<GlassKpiTint, GlassKpiDarkValueColor> = {
  blue: 'cyan',
  emerald: 'mint',
  teal: 'teal',
  indigo: 'lavender',
  amber: 'amber',
  red: 'red',
  pink: 'rose',
  slate: 'sky'
};

const COLS_CLASS_MAP: Record<2 | 3 | 4 | 5, string> = {
  2: styles.gridCols2,
  3: styles.gridCols3,
  4: styles.gridCols4,
  5: styles.gridCols5
};

const MAX_TILT_DEG = 9;

export interface GlassKpiStageProps {
  columns?: 2 | 3 | 4 | 5;
  ariaLabel?: string;
  className?: string;
  children: React.ReactNode;
}

export const GlassKpiStage: React.FC<GlassKpiStageProps> = ({
  columns = 4,
  ariaLabel = 'ملخص المؤشرات',
  className = '',
  children
}) => {
  return (
    <section
      aria-label={ariaLabel}
      className={`glass-kpi-stage ${styles.stage} ${className}`.trim()}
    >
      <div aria-hidden="true" className={styles.blobs}>
        <div className={`${styles.blob} ${styles.blobBlue}`} />
        <div className={`${styles.blob} ${styles.blobPink}`} />
        <div className={`${styles.blob} ${styles.blobOrange}`} />
        <div className={`${styles.blob} ${styles.blobTeal}`} />
      </div>
      <div className={`${styles.grid} ${COLS_CLASS_MAP[columns]}`}>{children}</div>
    </section>
  );
};

export interface GlassKpiCardProps {
  title: React.ReactNode;
  value?: React.ReactNode;
  unit?: React.ReactNode;
  note?: React.ReactNode;
  icon: React.ReactNode;
  tint: GlassKpiTint;
  headerAction?: React.ReactNode;
  customBody?: React.ReactNode;
  tintedNumber?: boolean;
  darkValueColor?: GlassKpiDarkValueColor;
  darkColorUnit?: boolean;
  largeNumber?: boolean;
  codeValue?: boolean;
  codeTitle?: string;
  calmGrayNote?: boolean;
  spanTwoTablet?: boolean;
  isFraction?: boolean;
  isSelected?: boolean;
  onClick?: () => void;
}

export const GlassKpiCard: React.FC<GlassKpiCardProps> = ({
  title,
  value,
  unit,
  note,
  icon,
  tint,
  headerAction,
  customBody,
  tintedNumber = false,
  darkValueColor,
  darkColorUnit = false,
  largeNumber = false,
  codeValue = false,
  codeTitle,
  calmGrayNote = false,
  spanTwoTablet = false,
  isFraction = false,
  isSelected = false,
  onClick
}) => {
  const [isTilting, setIsTilting] = useState(false);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const resolvedDarkValueColor = darkValueColor ?? DEFAULT_DARK_VALUE_COLOR_BY_TINT[tint];
  const darkValueClass = DARK_VALUE_COLOR_CLASS_MAP[resolvedDarkValueColor];

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const wrapper = e.currentTarget;
    const rect = wrapper.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (surfaceRef.current) {
      surfaceRef.current.style.setProperty('--mx', `${x}px`);
      surfaceRef.current.style.setProperty('--my', `${y}px`);
    }

    const px = (x / rect.width) * 2 - 1;
    const py = (y / rect.height) * 2 - 1;
    const rotateY = Math.max(-MAX_TILT_DEG, Math.min(MAX_TILT_DEG, px * MAX_TILT_DEG));
    const rotateX = Math.max(-MAX_TILT_DEG, Math.min(MAX_TILT_DEG, -py * MAX_TILT_DEG));

    if (!isTilting) setIsTilting(true);
    wrapper.style.transform = `perspective(900px) rotateX(${rotateX.toFixed(2)}deg) rotateY(${rotateY.toFixed(2)}deg) translateY(-3px)`;
  };

  const handleMouseLeave = (e: React.MouseEvent<HTMLDivElement>) => {
    setIsTilting(false);
    e.currentTarget.style.transform =
      'perspective(900px) rotateX(0deg) rotateY(0deg) translateY(0px)';
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!onClick) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onClick();
    }
  };

  return (
    <div
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      aria-pressed={isSelected || undefined}
      onClick={onClick}
      onKeyDown={handleKeyDown}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={[
        styles.cardTiltWrap,
        onClick ? styles.cardTiltWrapInteractive : '',
        isTilting ? styles.cardTiltWrapActive : '',
        spanTwoTablet ? styles.spanTwoTablet : ''
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div
        ref={surfaceRef}
        className={[
          'glass-kpi',
          styles.card,
          TINT_CLASS_MAP[tint],
          isSelected ? styles.cardSelected : ''
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <div className={styles.cardContent}>
          <div className={styles.topRow}>
            <div className={styles.topRight}>
              <span className={styles.title}>{title}</span>
              {headerAction}
            </div>
            <div className={styles.iconBox}>{icon}</div>
          </div>

          {customBody ? (
            customBody
          ) : (
            <div className={styles.metricRow}>
              {isFraction ? (
                <span className={styles.metricFraction}>
                  <span
                    className={[
                      styles.number,
                      largeNumber ? styles.numberLg : '',
                      tintedNumber ? styles.numberTinted : '',
                      darkValueClass
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    {value}
                  </span>
                  {unit && (
                    <span
                      className={[
                        styles.unitMono,
                        darkColorUnit ? darkValueClass : ''
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      {unit}
                    </span>
                  )}
                </span>
              ) : codeValue ? (
                <span
                  className={[
                    styles.numberCode,
                    tintedNumber ? styles.numberTinted : '',
                    darkValueClass
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  title={codeTitle}
                >
                  {value}
                </span>
              ) : (
                <>
                  <span
                    className={[
                      styles.number,
                      largeNumber ? styles.numberLg : '',
                      tintedNumber ? styles.numberTinted : '',
                      darkValueClass
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    {value}
                  </span>
                  {unit && <span className={styles.unit}>{unit}</span>}
                </>
              )}
            </div>
          )}

          {note && (
            <div className={`${styles.noteRow} ${calmGrayNote ? styles.noteCalmGray : ''}`}>
              <span
                aria-hidden="true"
                className={`${styles.noteDot} ${calmGrayNote ? styles.noteDotCalmGray : ''}`}
              />
              <span className="truncate">{note}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
