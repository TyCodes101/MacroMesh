import type { CSSProperties } from 'react';

import { FoodSticker } from '@/components/food-icon';
import { foodIconFor, shelfIcons } from '@/lib/food-icons/match';

const emptyShelf = ['coffee', 'bowl', 'apple'];

type PantryShelfProps = {
  /** Today's foods, newest first. */
  foods: string[];
  /** Foods from the meal that was just saved. They drop onto the shelf. */
  newFoods?: string[];
  /** How much of the day's calories are eaten, 0 to 100, and what it was before the meal just saved. */
  percent: number;
  percentBefore?: number;
};

/** Today's foods standing on a shelf. The board fills as the day's calories do. Decorative: the numbers are written above it. */
export function PantryShelf({ foods, newFoods = [], percent, percentBefore = 0 }: PantryShelfProps) {
  const icons = shelfIcons(foods);
  const dropping = new Set(newFoods.map(foodIconFor));

  return (
    <div className="shelf" aria-hidden="true">
      <div className={icons.length ? 'shelf-foods' : 'shelf-foods shelf-foods-empty'}>
        {(icons.length ? icons : emptyShelf).map((icon, index) => (
          <span key={icon} className={dropping.has(icon) ? 'shelf-food-new' : undefined} style={{ '--i': index } as CSSProperties}>
            <FoodSticker icon={icon} />
          </span>
        ))}
      </div>
      <div className="shelf-board">
        <div style={{ width: `${percent}%`, '--from': `${percentBefore}%` } as CSSProperties} />
      </div>
    </div>
  );
}
