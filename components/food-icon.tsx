import type { CSSProperties } from 'react';

import { foodIconFor, foodIcons, type FoodIconShape } from '@/lib/food-icons/match';

/** With `outline`, every shape is drawn as a white border that many units wide instead of in its own color. */
function FoodShapes({ shapes, outline }: { shapes: FoodIconShape[]; outline?: number }) {
  const paint = (fill: string) => (outline ? { fill: '#fff', stroke: '#fff', strokeWidth: outline * 2, strokeLinejoin: 'round' as const } : { fill });

  return shapes.map((shape, index) => {
    switch (shape[0]) {
      case 'path':
        return <path key={index} d={shape[1]} {...paint(shape[2])} />;
      case 'line':
        return <path key={index} d={shape[1]} fill="none" stroke={outline ? '#fff' : shape[2]} strokeWidth={shape[3] + (outline ?? 0) * 2} strokeLinecap="round" strokeLinejoin="round" />;
      case 'ellipse':
        return <ellipse key={index} cx={shape[1]} cy={shape[2]} rx={shape[3]} ry={shape[4]} {...paint(shape[5])} />;
      case 'rect':
        return <rect key={index} x={shape[1]} y={shape[2]} width={shape[3]} height={shape[4]} rx={shape[5]} {...paint(shape[6])} />;
    }
  });
}

/** A drawing of the main food in `name`. Decorative: the name is always written beside it. */
export function FoodIcon({ name, size = 48 }: { name: string; size?: number }) {
  const icon = foodIcons[foodIconFor(name)];

  return (
    <span className="food-icon" style={{ '--tile': icon.tile, width: size, height: size } as CSSProperties} aria-hidden="true">
      <svg viewBox="0 0 40 40" width={size * 0.8} height={size * 0.8}>
        <FoodShapes shapes={icon.shapes} />
      </svg>
    </span>
  );
}

const stickerBorder = 1.7;

/** The same drawing cut out like a sticker, with its lowest point on the bottom edge so it can stand on a shelf. */
export function FoodSticker({ icon, size = 48 }: { icon: string; size?: number }) {
  const { shapes, base } = foodIcons[icon];

  return (
    <svg viewBox="0 0 40 40" width={size} height={size} style={{ overflow: 'visible', marginBottom: ((base + stickerBorder - 40) * size) / 40 }} aria-hidden="true">
      <FoodShapes shapes={shapes} outline={stickerBorder} />
      <FoodShapes shapes={shapes} />
    </svg>
  );
}
