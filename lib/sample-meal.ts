/**
 * The worked example on /start. These are the values the meal-assistant route returns for this sentence,
 * and tests/start-page.test.tsx fails if the app stops returning them. Do not edit a number by hand.
 */
export const sampleMeal = {
  message: 'chick-fil-a sandwich, medium waffle fries and an apple',
  items: [
    { phrase: 'chick-fil-a sandwich', name: 'Chick-fil-A Chicken Sandwich', portion: '1 sandwich', calories: 420, label: 'Verified', source: 'Chick-fil-A official nutrition' },
    { phrase: 'medium waffle fries', name: 'Chick-fil-A Waffle Fries', portion: '1 medium order', calories: 420, label: 'Verified', source: 'Chick-fil-A official nutrition' },
    { phrase: 'an apple', name: 'Apple with skin', portion: '1 apple', calories: 95, label: 'Estimated', source: 'USDA FoodData Central' },
  ],
  totals: { calories: 935, protein: 35, carbs: 111, fat: 40 },
} as const;
