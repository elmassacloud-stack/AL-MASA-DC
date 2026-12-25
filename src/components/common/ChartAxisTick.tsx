import React, { useEffect, useState } from 'react';

export function useIsCompactChart(breakpoint = 640): boolean {
  const [isCompact, setIsCompact] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < breakpoint : false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia(`(max-width: ${breakpoint - 1}px)`);
    const update = () => setIsCompact(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [breakpoint]);

  return isCompact;
}

export interface ChartAxisTickProps {
  x?: number;
  y?: number;
  payload?: { value?: string | number };
  angled?: boolean;
  isCompact?: boolean;
  maxLen?: number;
  fill?: string;
  fontWeight?: number;
}

export const ChartAxisTick: React.FC<ChartAxisTickProps> = ({
  x = 0,
  y = 0,
  payload,
  angled = false,
  isCompact = false,
  maxLen,
  fill = 'var(--chart-tick)',
  fontWeight = 600
}) => {
  const raw = String(payload?.value ?? '').trim();
  const limit = maxLen ?? (isCompact ? 11 : angled ? 14 : 16);
  const label =
    raw.length > limit
      ? `${raw.replace(/…+$/, '').slice(0, Math.max(1, limit - 1)).trimEnd()}…`
      : raw;

  const fontSize = isCompact ? 9.5 : 11;

  if (angled) {
    return (
      <g transform={`translate(${x},${y + 6})`}>
        <text
          x={0}
          y={0}
          dy={4}
          textAnchor="end"
          transform="rotate(-35)"
          fill={fill}
          fontSize={fontSize}
          fontWeight={fontWeight}
          fontFamily="'Inter', 'Alexandria', sans-serif"
        >
          {label}
        </text>
      </g>
    );
  }

  return (
    <g transform={`translate(${x},${y + 12})`}>
      <text
        x={0}
        y={0}
        textAnchor="middle"
        fill={fill}
        fontSize={fontSize}
        fontWeight={fontWeight}
        fontFamily="'Inter', 'Alexandria', sans-serif"
      >
        {label}
      </text>
    </g>
  );
};
