import { describe, expect, it } from "vitest";

import cases from "../lib/food-icons/cases.json";
import { foodIcons, foodIconFor } from "../lib/food-icons/match";

describe("food icons", () => {
  it.each(Object.entries(cases))("draws %j as %s", (name, icon) => {
    expect(foodIconFor(name)).toBe(icon);
  });

  it("has a drawing for every icon and no word claimed twice", () => {
    const words = Object.values(foodIcons).flatMap((icon) => icon.words);
    expect(new Set(words).size).toBe(words.length);
    for (const icon of Object.values(foodIcons)) expect(icon.shapes.length).toBeGreaterThan(0);
    expect(foodIcons).toHaveProperty("plate");
  });
});
