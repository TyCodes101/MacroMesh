import type { CSSProperties } from 'react';

import { foodIconFor, foodIcons } from '@/lib/food-icons/match';

/** A drawing of the main food in `name`. Decorative: the name is always written beside it. */
export function FoodIcon({ name, size = 48 }: { name: string; size?: number }) {
  const icon = foodIcons[foodIconFor(name)];

  return (
    <span className="food-icon" style={{ '--tile': icon.tile, width: size, height: size } as CSSProperties} aria-hidden="true">
      <svg viewBox="0 0 40 40" width={size * 0.8} height={size * 0.8}>
        {icon.shapes.map((shape, index) => {
          switch (shape[0]) {
            case 'path':
              return <path key={index} d={shape[1]} fill={shape[2]} />;
            case 'line':
              return <path key={index} d={shape[1]} fill="none" stroke={shape[2]} strokeWidth={shape[3]} strokeLinecap="round" strokeLinejoin="round" />;
            case 'ellipse':
              return <ellipse key={index} cx={shape[1]} cy={shape[2]} rx={shape[3]} ry={shape[4]} fill={shape[5]} />;
            case 'rect':
              return <rect key={index} x={shape[1]} y={shape[2]} width={shape[3]} height={shape[4]} rx={shape[5]} fill={shape[6]} />;
          }
        })}
      </svg>
    </span>
  );
}
