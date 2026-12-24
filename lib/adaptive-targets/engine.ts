/**
 * Adaptive calorie engine.
 *
 * Learns what a person actually burns from two signals they already give us: the calories they log and how their
 * weight trends. Each weekly check-in turns that into three numbers (maintain, lose, gain) and moves the active
 * target toward the one that matches their goal, within safety limits.
 *
 * Everything here is pure so it can be tested without a database. See docs/ADAPTIVE_TARGETS.md for the reasoning.
 */
import {
  estimateMaintenanceCalories,
  estimateRestingCalories,
  type ActivityLevelValue,
  type FormulaSex,
  type GoalTypeValue,
} from '@/lib/growth-metrics';
import { isAtLowestHealthyWeight, isTeenAge, minimumCalorieGoalFor, minimumDailyCalorieGoal } from '@/lib/goal-safety';

/** Energy in one pound of body-weight change. The standard approximation for mixed fat and lean tissue. */
export const KCAL_PER_LB = 3500;

export const adaptiveConfig = {
  /** Rolling window the engine reads, in days, ending today. */
  windowDays: 21,
  /** The weigh-ins must span at least this many days before a slope means anything. */
  minSpanDays: 14,
  minWeighIns: 6,
  /** Days with a complete-looking food log needed to trust the intake average. */
  minLoggedDays: 10,
  /** EMA smoothing per day. 0.1 is the classic "trend weight" factor: about a 10-day memory. */
  trendAlpha: 0.1,
  /** A single weigh-in moves the trend by at most this fraction of body weight (water, scale glitches, a heavy meal). */
  outlierClampFraction: 0.025,
  /** A logged day counts as complete when it reaches this share of the current target... */
  completeDayFraction: 0.5,
  /** ...and at least this many calories. Half-logged days would make maintenance look far too low. */
  completeDayMinKcal: 800,
  /** Measured maintenance is kept inside this band around the formula estimate, so bad data can't run away. */
  observedBounds: { low: 0.7, high: 1.4 },
  absoluteTdeeBounds: { low: 1200, high: 6000 },
  /** The active target moves by at most this much per weekly check-in. */
  maxWeeklyChangeKcal: 150,
  /** Changes smaller than this are noise: keep the current target. */
  minChangeKcal: 25,
  /** Never recommend fewer calories than this. Matches the app's minimum daily goal; ages 13 to 17 have a higher one. */
  calorieFloor: minimumDailyCalorieGoal,
  maxDeficitFraction: 0.25,
  maxDeficitKcal: 1000,
  maxSurplusKcal: 500,
  /** Fastest allowed loss: 1% of body weight per week. */
  maxLossRateFraction: 0.01,
  /** Fastest allowed gain: 0.5% of body weight per week. */
  maxGainRateFraction: 0.005,
  defaultLossRateLbs: 1,
  defaultGainRateLbs: 0.5,
  checkInIntervalDays: 7,
  /** Most weight a single window's measurement gets against the previous estimate. */
  maxMeasurementWeight: 0.8,
  /** Within this many pounds of the goal weight counts as reached. */
  goalToleranceLbs: 0.5,
} as const;

export type WeightPoint = { day: string; weightLbs: number };
export type IntakeDay = { day: string; calories: number };

export type AdaptiveProfile = {
  age?: number | null;
  heightCm?: number | null;
  /** Stays on the device; the server passes UNSPECIFIED. */
  sex?: FormulaSex;
  weightLbs?: number | null;
  goal: GoalTypeValue;
  activityLevel: ActivityLevelValue;
  goalWeightLbs?: number | null;
  /** Pounds per week the person chose. Null uses the default for their goal. */
  weeklyRateLbs?: number | null;
  currentCalorieGoal: number;
  proteinGoal?: number | null;
};

export type PreviousCheckIn = {
  day: string;
  estimatedMaintenance: number;
  trendWeightLbs?: number | null;
  /** True when the estimate was measured from this person's logs, or carried forward from one that was. */
  learned: boolean;
};

export type AdaptiveInput = {
  today: string;
  profile: AdaptiveProfile;
  weights: WeightPoint[];
  intake: IntakeDay[];
  previous?: PreviousCheckIn | null;
  /** Average daily active energy from Apple Health over the window, if the person shared it. */
  averageActiveEnergyKcal?: number | null;
};

export type AdaptiveMode = 'adaptive' | 'formula';
export type AdaptiveConfidence = 'high' | 'medium' | 'low';

export type TrendPoint = { day: string; weightLbs: number; trendLbs: number };

export type CalorieOption = { calories: number; ratePerWeekLbs: number };

export type AdaptiveResult = {
  mode: AdaptiveMode;
  confidence: AdaptiveConfidence;
  trendWeightLbs: number | null;
  /** Trend change per week over the window. Negative is loss. */
  weeklyTrendChangeLbs: number | null;
  estimatedMaintenance: number;
  formulaMaintenance: number;
  measuredMaintenance: number | null;
  /** The three numbers people see. All of them move as weight changes. */
  options: {
    maintain: CalorieOption;
    lose: CalorieOption;
    gain: CalorieOption;
  };
  /** The target for the person's goal before the weekly change limit. */
  goalCalories: number;
  /** What the active daily target becomes at this check-in. */
  recommendedCalories: number;
  change: number;
  macros: { protein: number; carbs: number; fat: number };
  goalReached: boolean;
  limits: { weeklyCapApplied: boolean; floorApplied: boolean; minorAdjustmentSkipped: boolean; teenNoDeficit: boolean; healthyWeightNoDeficit: boolean };
  data: { weighIns: number; loggedDays: number; windowDays: number; spanDays: number };
  /** What would unlock a measured estimate, in plain words. Empty once the engine is measuring. */
  needs: string[];
  summary: string;
};

const DAY_MS = 86_400_000;

function dayNumber(day: string) {
  return Math.floor(Date.parse(`${day.slice(0, 10)}T00:00:00.000Z`) / DAY_MS);
}

function round(value: number, step = 1) {
  const decimals = step < 1 ? Math.max(0, Math.ceil(-Math.log10(step))) : 0;
  return Number((Math.round(value / step) * step).toFixed(decimals));
}

function clamp(value: number, low: number, high: number) {
  return Math.min(high, Math.max(low, value));
}

function isUsableWeight(value: number) {
  return Number.isFinite(value) && value >= 50 && value <= 1000;
}

/** One value per day (the mean of that day's weigh-ins), oldest first. Drops impossible values. */
export function dailyWeights(points: WeightPoint[]): WeightPoint[] {
  const byDay = new Map<string, { sum: number; count: number }>();
  for (const point of points) {
    if (!isUsableWeight(point.weightLbs) || !/^\d{4}-\d{2}-\d{2}/.test(point.day)) continue;
    const key = point.day.slice(0, 10);
    const current = byDay.get(key) ?? { sum: 0, count: 0 };
    current.sum += point.weightLbs;
    current.count += 1;
    byDay.set(key, current);
  }
  return [...byDay.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([day, { sum, count }]) => ({ day, weightLbs: sum / count }));
}

/**
 * Exponential moving average of daily weight. Gaps are handled by compounding the smoothing factor over the missing
 * days, and any single weigh-in is clamped to a small band around the trend so one odd reading can't swing it.
 */
export function smoothWeightTrend(points: WeightPoint[], alpha: number = adaptiveConfig.trendAlpha): TrendPoint[] {
  const daily = dailyWeights(points);
  const result: TrendPoint[] = [];
  let trend: number | null = null;
  let lastDay: number | null = null;

  for (const point of daily) {
    const current = dayNumber(point.day);
    if (trend === null || lastDay === null) {
      trend = point.weightLbs;
    } else {
      const gap = Math.max(1, current - lastDay);
      const effectiveAlpha = 1 - Math.pow(1 - alpha, gap);
      const band = trend * adaptiveConfig.outlierClampFraction;
      const reading = clamp(point.weightLbs, trend - band, trend + band);
      trend += effectiveAlpha * (reading - trend);
    }
    lastDay = current;
    result.push({ day: point.day, weightLbs: point.weightLbs, trendLbs: trend });
  }

  return result;
}

/**
 * Least-squares slope in pounds per day over the given points. Each reading is first clamped to the outlier band
 * around its trend value, which keeps the fit robust without the lag a slope of the EMA itself would have.
 */
export function weightSlopePerDay(points: TrendPoint[]) {
  if (points.length < 2) return null;
  const xs = points.map((point) => dayNumber(point.day));
  const ys = points.map((point) => {
    const band = point.trendLbs * adaptiveConfig.outlierClampFraction;
    return clamp(point.weightLbs, point.trendLbs - band, point.trendLbs + band);
  });
  const meanX = xs.reduce((sum, value) => sum + value, 0) / xs.length;
  const meanY = ys.reduce((sum, value) => sum + value, 0) / ys.length;
  let numerator = 0;
  let denominator = 0;
  for (let index = 0; index < xs.length; index += 1) {
    numerator += (xs[index] - meanX) * (ys[index] - meanY);
    denominator += (xs[index] - meanX) ** 2;
  }
  return denominator === 0 ? null : numerator / denominator;
}

export function isCheckInDue(lastCheckInDay: string | null | undefined, today: string) {
  if (!lastCheckInDay) return true;
  return dayNumber(today) - dayNumber(lastCheckInDay) >= adaptiveConfig.checkInIntervalDays;
}

export function nextCheckInDay(lastCheckInDay: string | null | undefined, today: string) {
  const base = lastCheckInDay ? dayNumber(lastCheckInDay) + adaptiveConfig.checkInIntervalDays : dayNumber(today);
  return new Date(Math.max(base, dayNumber(today)) * DAY_MS).toISOString().slice(0, 10);
}

function lossRate(profile: AdaptiveProfile, weightLbs: number) {
  const chosen = profile.goal === 'LOSE_WEIGHT' && profile.weeklyRateLbs && profile.weeklyRateLbs > 0
    ? profile.weeklyRateLbs
    : adaptiveConfig.defaultLossRateLbs;
  return Math.min(chosen, weightLbs * adaptiveConfig.maxLossRateFraction);
}

function gainRate(profile: AdaptiveProfile, weightLbs: number) {
  const chosen = profile.goal === 'GAIN_MUSCLE' && profile.weeklyRateLbs && profile.weeklyRateLbs > 0
    ? profile.weeklyRateLbs
    : adaptiveConfig.defaultGainRateLbs;
  return Math.min(chosen, weightLbs * adaptiveConfig.maxGainRateFraction);
}

/** Lowest daily target the engine will set: the app minimum, or resting energy when we can estimate it. */
export function calorieFloor(profile: AdaptiveProfile, weightLbs: number) {
  const resting = estimateRestingCalories({ weightLbs, age: profile.age, heightCm: profile.heightCm, sex: profile.sex });
  return Math.max(minimumCalorieGoalFor(profile.age), resting === null ? 0 : round(resting, 10));
}

/** Three calorie numbers from one maintenance estimate. Lose and gain respect the rate, deficit and floor limits. */
export function buildCalorieOptions(maintenance: number, profile: AdaptiveProfile, weightLbs: number) {
  const floor = calorieFloor(profile, weightLbs);
  const isTeen = isTeenAge(profile.age);
  const noWeightToLose = !isTeen && isAtLowestHealthyWeight(weightLbs, profile.heightCm);
  const maintain = Math.max(floor, round(maintenance, 10));

  const requestedLoss = isTeen || noWeightToLose ? 0 : lossRate(profile, weightLbs);
  const deficit = Math.min(
    (requestedLoss * KCAL_PER_LB) / 7,
    maintenance * adaptiveConfig.maxDeficitFraction,
    adaptiveConfig.maxDeficitKcal,
  );
  const lose = Math.max(floor, round(maintenance - deficit, 10));
  const actualLossRate = Math.max(0, ((maintenance - lose) * 7) / KCAL_PER_LB);

  const requestedGain = gainRate(profile, weightLbs);
  const surplus = Math.min((requestedGain * KCAL_PER_LB) / 7, adaptiveConfig.maxSurplusKcal);
  const gain = Math.max(floor, round(maintenance + surplus, 10));

  return {
    floor,
    isTeen,
    noWeightToLose,
    options: {
      maintain: { calories: maintain, ratePerWeekLbs: 0 },
      lose: { calories: lose, ratePerWeekLbs: round(actualLossRate, 0.05) },
      gain: { calories: gain, ratePerWeekLbs: round(requestedGain, 0.05) },
    },
  };
}

/** Protein stays where the person set it (it follows goal weight, not week-to-week weight); fat 25%, carbs the rest. */
export function macrosForCalories(calories: number, proteinGoal: number | null | undefined, weightLbs: number) {
  const fat = round((calories * 0.25) / 9);
  const fallbackProtein = round(weightLbs * 0.8);
  const protein = Math.max(0, Math.min(proteinGoal && proteinGoal > 0 ? proteinGoal : fallbackProtein, Math.floor((calories - fat * 9) / 4)));
  const carbs = Math.max(0, round((calories - protein * 4 - fat * 9) / 4));
  return { protein, carbs, fat };
}

function goalWasReached(profile: AdaptiveProfile, weightLbs: number) {
  if (typeof profile.goalWeightLbs !== 'number' || !Number.isFinite(profile.goalWeightLbs)) return false;
  if (profile.goal === 'LOSE_WEIGHT') return weightLbs <= profile.goalWeightLbs + adaptiveConfig.goalToleranceLbs;
  if (profile.goal === 'GAIN_MUSCLE') return weightLbs >= profile.goalWeightLbs - adaptiveConfig.goalToleranceLbs;
  return false;
}

function formatLbs(value: number) {
  return `${Math.abs(value).toFixed(1)} lb`;
}

function formatKcal(value: number) {
  return Math.round(value).toLocaleString('en-US');
}

export function computeAdaptiveTargets(input: AdaptiveInput): AdaptiveResult {
  const config = adaptiveConfig;
  const { profile, previous } = input;
  const todayNumber = dayNumber(input.today);
  const windowStart = todayNumber - (config.windowDays - 1);

  const trend = smoothWeightTrend(input.weights.filter((point) => dayNumber(point.day) <= todayNumber));
  const latestTrend = trend.at(-1) ?? null;
  const trendWeightLbs = latestTrend ? latestTrend.trendLbs : null;
  const referenceWeight = trendWeightLbs ?? (profile.weightLbs && isUsableWeight(profile.weightLbs) ? profile.weightLbs : null) ?? 170;

  const windowWeights = trend.filter((point) => dayNumber(point.day) >= windowStart);
  const spanDays = windowWeights.length >= 2
    ? dayNumber(windowWeights[windowWeights.length - 1].day) - dayNumber(windowWeights[0].day)
    : 0;
  const slopePerDay = windowWeights.length >= 3 ? weightSlopePerDay(windowWeights) : null;

  const completeThreshold = Math.max(config.completeDayMinKcal, profile.currentCalorieGoal * config.completeDayFraction);
  const intakeByDay = new Map<string, number>();
  for (const entry of input.intake) {
    const number = dayNumber(entry.day);
    // Today is still in progress, so it never counts.
    if (number < windowStart || number >= todayNumber || !Number.isFinite(entry.calories)) continue;
    const key = entry.day.slice(0, 10);
    intakeByDay.set(key, (intakeByDay.get(key) ?? 0) + entry.calories);
  }
  const completeDays = [...intakeByDay.values()].filter((calories) => calories >= completeThreshold);
  const averageIntake = completeDays.length ? completeDays.reduce((sum, value) => sum + value, 0) / completeDays.length : null;

  // Formula estimate at today's trend weight. With Apple Health active energy, half of it comes from measured
  // movement instead of the self-reported activity level. Watch estimates run high, so only 75% of it counts.
  let formulaMaintenance = estimateMaintenanceCalories({
    weightLbs: referenceWeight,
    activityLevel: profile.activityLevel,
    age: profile.age,
    heightCm: profile.heightCm,
    sex: profile.sex,
  });
  const resting = estimateRestingCalories({ weightLbs: referenceWeight, age: profile.age, heightCm: profile.heightCm, sex: profile.sex });
  const activeEnergy = input.averageActiveEnergyKcal;
  if (resting !== null && typeof activeEnergy === 'number' && Number.isFinite(activeEnergy) && activeEnergy > 0) {
    const measured = resting * 1.2 + Math.min(activeEnergy, 2500) * 0.75;
    formulaMaintenance = (formulaMaintenance + measured) / 2;
  }

  const needs: string[] = [];
  if (windowWeights.length < config.minWeighIns) {
    needs.push(`${config.minWeighIns - windowWeights.length} more weigh-in${config.minWeighIns - windowWeights.length === 1 ? '' : 's'}`);
  } else if (spanDays < config.minSpanDays) {
    needs.push(`weigh-ins spread over ${config.minSpanDays} days`);
  }
  if (completeDays.length < config.minLoggedDays) {
    const missing = config.minLoggedDays - completeDays.length;
    needs.push(`${missing} more fully logged day${missing === 1 ? '' : 's'}`);
  }

  const canMeasure = needs.length === 0 && slopePerDay !== null && averageIntake !== null;
  let measuredMaintenance: number | null = null;
  let estimatedMaintenance: number;
  let mode: AdaptiveMode;
  let confidence: AdaptiveConfidence;

  if (canMeasure) {
    const raw = averageIntake - slopePerDay * KCAL_PER_LB;
    measuredMaintenance = clamp(
      raw,
      Math.max(config.absoluteTdeeBounds.low, formulaMaintenance * config.observedBounds.low),
      Math.min(config.absoluteTdeeBounds.high, formulaMaintenance * config.observedBounds.high),
    );
    // How much to trust this window: more complete days and more weigh-ins mean more weight on the measurement.
    // It never goes past 80%, so the previous estimate carries forward and one noisy 3-week window can't swing it.
    const loggedShare = clamp((completeDays.length - config.minLoggedDays) / (config.windowDays - config.minLoggedDays), 0, 1);
    const weighShare = clamp((windowWeights.length - config.minWeighIns) / config.minWeighIns, 0, 1);
    const weight = config.maxMeasurementWeight * (0.5 + 0.5 * loggedShare) * (0.75 + 0.25 * weighShare);
    const prior = previous?.learned ? previous.estimatedMaintenance : formulaMaintenance;
    estimatedMaintenance = weight * measuredMaintenance + (1 - weight) * prior;
    mode = 'adaptive';
    confidence = weight >= 0.7 ? 'high' : 'medium';
  } else if (previous?.learned && typeof previous.trendWeightLbs === 'number') {
    // Logging lapsed after the engine had learned this person: keep what it learned and shift it by how much the
    // formula says their weight change matters.
    const formulaAtPrevious = estimateMaintenanceCalories({
      weightLbs: previous.trendWeightLbs,
      activityLevel: profile.activityLevel,
      age: profile.age,
      heightCm: profile.heightCm,
      sex: profile.sex,
    });
    estimatedMaintenance = previous.estimatedMaintenance + (formulaMaintenance - formulaAtPrevious);
    mode = 'formula';
    confidence = 'medium';
  } else {
    estimatedMaintenance = formulaMaintenance;
    mode = 'formula';
    confidence = 'low';
  }

  estimatedMaintenance = clamp(estimatedMaintenance, config.absoluteTdeeBounds.low, config.absoluteTdeeBounds.high);

  const { floor, isTeen, noWeightToLose, options } = buildCalorieOptions(estimatedMaintenance, profile, referenceWeight);
  const goalReached = goalWasReached(profile, referenceWeight);
  const goalCalories = goalReached || profile.goal === 'MAINTAIN'
    ? options.maintain.calories
    : profile.goal === 'LOSE_WEIGHT'
      ? options.lose.calories
      : options.gain.calories;

  const current = profile.currentCalorieGoal;
  const rawChange = goalCalories - current;
  let recommended = current;
  let weeklyCapApplied = false;
  let minorAdjustmentSkipped = false;
  if (Math.abs(rawChange) < config.minChangeKcal) {
    minorAdjustmentSkipped = rawChange !== 0;
  } else {
    const capped = clamp(rawChange, -config.maxWeeklyChangeKcal, config.maxWeeklyChangeKcal);
    weeklyCapApplied = capped !== rawChange;
    // Round to a tidy number without letting the rounding push past the weekly limit.
    recommended = clamp(round(current + capped, 10), current - config.maxWeeklyChangeKcal, current + config.maxWeeklyChangeKcal);
  }
  // Safety wins over the weekly limit: a target under the floor goes straight to the floor.
  const floorApplied = recommended < floor;
  recommended = Math.max(floor, recommended);

  const macros = macrosForCalories(recommended, profile.proteinGoal, referenceWeight);
  const weeklyTrendChangeLbs = slopePerDay === null ? null : round(slopePerDay * 7, 0.1);

  return {
    mode,
    confidence,
    trendWeightLbs: trendWeightLbs === null ? null : round(trendWeightLbs, 0.1),
    weeklyTrendChangeLbs,
    estimatedMaintenance: round(estimatedMaintenance, 10),
    formulaMaintenance: round(formulaMaintenance, 10),
    measuredMaintenance: measuredMaintenance === null ? null : round(measuredMaintenance, 10),
    options,
    goalCalories,
    recommendedCalories: recommended,
    change: recommended - current,
    macros,
    goalReached,
    limits: { weeklyCapApplied, floorApplied, minorAdjustmentSkipped, teenNoDeficit: isTeen, healthyWeightNoDeficit: noWeightToLose },
    data: { weighIns: windowWeights.length, loggedDays: completeDays.length, windowDays: config.windowDays, spanDays },
    needs,
    summary: buildSummary({
      mode,
      weeklyTrendChangeLbs,
      estimatedMaintenance: round(estimatedMaintenance, 10),
      loggedDays: completeDays.length,
      change: recommended - current,
      recommended,
      goalReached,
      noWeightToLose: noWeightToLose && profile.goal === 'LOSE_WEIGHT',
      weeklyCapApplied,
      floorApplied,
      needs,
    }),
  };
}

function buildSummary(input: {
  mode: AdaptiveMode;
  weeklyTrendChangeLbs: number | null;
  estimatedMaintenance: number;
  loggedDays: number;
  change: number;
  recommended: number;
  goalReached: boolean;
  noWeightToLose: boolean;
  weeklyCapApplied: boolean;
  floorApplied: boolean;
  needs: string[];
}) {
  const parts: string[] = [];
  if (input.mode === 'adaptive') {
    if (input.weeklyTrendChangeLbs !== null) {
      parts.push(
        Math.abs(input.weeklyTrendChangeLbs) < 0.1
          ? 'Your trend weight held steady.'
          : `Your trend weight is ${input.weeklyTrendChangeLbs < 0 ? 'down' : 'up'} ${formatLbs(input.weeklyTrendChangeLbs)} a week.`,
      );
    }
    parts.push(`From ${input.loggedDays} logged days, you burn about ${formatKcal(input.estimatedMaintenance)} calories a day.`);
  } else {
    parts.push(`Estimated from your weight and activity: about ${formatKcal(input.estimatedMaintenance)} calories a day to maintain.`);
    if (input.needs.length) parts.push(`Add ${input.needs.join(' and ')} in the last 3 weeks to measure what you really burn.`);
  }
  if (input.goalReached) parts.push('You reached your goal weight, so your target is set to maintain.');
  else if (input.noWeightToLose) parts.push('You’re already at the low end of a healthy weight for your height, so MacroMesh won’t plan more loss.');
  if (input.change === 0) {
    parts.push(`Your target stays at ${formatKcal(input.recommended)}.`);
  } else {
    parts.push(`Your daily target ${input.change < 0 ? 'drops' : 'rises'} ${formatKcal(Math.abs(input.change))} to ${formatKcal(input.recommended)}.`);
  }
  if (input.floorApplied) parts.push('That is the lowest target MacroMesh will set.');
  else if (input.weeklyCapApplied) parts.push('Changes are limited each week so it stays easy to follow.');
  return parts.join(' ');
}
