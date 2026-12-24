/** Limits on calorie and weight goals. Shared by the profile, the adaptive engine and the web forms. */
export const minimumDailyCalorieGoal = 1200;
/** The lowest daily need the USDA lists for ages 13 to 17 (a sedentary 13-year-old girl). */
export const minimumTeenCalorieGoal = 1600;
/** Below this body mass index an adult counts as underweight (CDC). */
const underweightBmi = 18.5;

export function isTeenAge(age: number | null | undefined) {
  return typeof age === 'number' && age < 18;
}

export function minimumCalorieGoalFor(age: number | null | undefined) {
  return isTeenAge(age) ? minimumTeenCalorieGoal : minimumDailyCalorieGoal;
}

/** Nobody under 18 gets a weight-loss goal, whichever app or old build sent it. */
export function goalForAge<T extends string>(goal: T, age: number | null | undefined): T | 'MAINTAIN' {
  return goal === 'LOSE_WEIGHT' && isTeenAge(age) ? 'MAINTAIN' : goal;
}

/** True when an adult has no healthy weight left to lose. False when the height is unknown. */
export function isAtLowestHealthyWeight(weightLbs: number, heightCm: number | null | undefined) {
  if (!heightCm || heightCm <= 0) return false;
  return (weightLbs * 0.45359237) / (heightCm / 100) ** 2 <= underweightBmi;
}

export const teenGoalNote = 'For ages 13–17, MacroMesh doesn’t plan weight loss. A health professional can help you choose targets for your needs.';

export function calorieMinimumNote(age: number | null | undefined) {
  return `MacroMesh uses a minimum goal of ${minimumCalorieGoalFor(age).toLocaleString('en-US')} calories${isTeenAge(age) ? ' for ages 13–17' : ''}.`;
}
