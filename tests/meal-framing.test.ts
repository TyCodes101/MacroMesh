import { expect, it } from 'vitest';
import { cleanMealFrame, frameMealMessage } from '@/lib/ai/mealFraming';
import { alignAssistantTrustCopy, finalizeFoodItem } from '@/lib/nutrition/trust/finalize';
import type { MealAssistantResponse } from '@/lib/ai/mealAssistantSchema';
import { findCatalogFoodById, scaleCatalogFood } from '@/lib/nutrition/catalog';
import { parseNamedCountCorrection } from '@/lib/ai/followUpCorrections';

it('keeps the original amount while removing a destination for logging', () => {
  expect(frameMealMessage('Add 3 Eggo Homestyle waffles to my snack')).toBe('Add 3 Eggo Homestyle waffles');
  expect(frameMealMessage('Had 137g blueberries during my shift')).toBe('137g blueberries');
});

it('keeps both quantities in a measured side-first clause', () => {
  expect(cleanMealFrame('With 130g baked potato, we ordered 3 grande lattes'))
    .toBe('3 grande lattes and 130g baked potato');
  expect(cleanMealFrame('With no cheese, I had 2 burgers')).toBe('With no cheese, I had 2 burgers');
  expect(cleanMealFrame('Can I add 3 eggs to my snack?')).toBe('Can I add 3 eggs to my snack?');
  expect(cleanMealFrame('On the plate we ate 3 sliders and my side was 100g blueberries'))
    .toBe('3 sliders and 100g blueberries');
});

it('does not verify a weight borrowed by a count-only restaurant record', () => {
  const candidate = findCatalogFoodById('subway_meatball_marinara_6in')!;
  const row = { ...scaleCatalogFood(candidate, 1), unit:'g', quantity:54, normalizedGrams:54 };
  expect(finalizeFoodItem(row).confidence_label).toBe('Needs Review');
});

it('does not borrow a measured side weight for a named order count', () => {
  const candidate = findCatalogFoodById('subway_meatball_marinara_6in')!;
  const message = '7 six-inch Subway Meatball Marinara subs plus 52g guacamole';
  expect(finalizeFoodItem(scaleCatalogFood(candidate, 52, 'g'), message, message).confidence_label)
    .toBe('Needs Review');
});

it('updates trust copy after the rows have been demoted', () => {
  const response = {
    assistant_reply:'Ready to review. Restaurant verified.',
    next_state:{lastAssistantReply:'Ready to review. Restaurant verified.'},
    meal:{items:[{confidence_label:'Verified'},{confidence_label:'Needs Review'}]},
  } as MealAssistantResponse;
  const result = alignAssistantTrustCopy(response);
  expect(result.assistant_reply).toBe('Ready to review. Check the flagged items.');
  expect(result.next_state.lastAssistantReply).toBe(result.assistant_reply);
  expect(result.meal).toBe(response.meal);
});

it('removes the packaging phrase from a named edit and keeps the size', () => {
  expect(parseNamedCountCorrection('Keep the rice and change the orders of large fries to 2'))
    .toMatchObject({ target:'large fries',count:2 });
  expect(parseNamedCountCorrection('Make that 2')).toBeNull();
  expect(parseNamedCountCorrection('Make the lattes 1')).toMatchObject({target:'lattes',count:1});
});

it.each([
  ['Lunch order: 2 Burger King Whoppers', 'arbys_classic_roast_beef', 2],
  ['My order was 2 tall Starbucks Caffe Lattes', 'starbucks_latte_venti', 2],
  ['I finished all 2 White Castle original sliders', 'whitecastle_original_slider', 20],
])('demotes an injected mismatched record or amount for %s', (message, id, count) => {
  const candidate = findCatalogFoodById(id);
  expect(candidate).toBeDefined();
  const clean = cleanMealFrame(message, true);
  const row = { ...scaleCatalogFood(candidate!, count), original_user_text: clean, userTextSpan: clean };
  expect(['Matched', 'Verified']).not.toContain(finalizeFoodItem(row, clean, clean).confidence_label);
});
