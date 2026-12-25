export type CustomerArchetype =
  | "CHAMPIONS"
  | "LOYAL"
  | "NEW_POTENTIAL"
  | "OCCASIONAL"
  | "AT_RISK"
  | "HIBERNATING"
  | "LOST";

export interface BehaviourSpec {
  group: CustomerArchetype;
  orderCountRange: readonly [number, number];
  gapDaysRange: readonly [number, number];
  targetAovPaise: number;
  itemsPerOrderRange: readonly [number, number];
  quantityPerItemRange: readonly [number, number];
  lastOrderWindowDays: readonly [number, number | null];
  minAgeDays: number;
}

export const BEHAVIOUR_SPECS: Record<CustomerArchetype, BehaviourSpec> = {
  CHAMPIONS: {
    group: "CHAMPIONS",
    orderCountRange: [8, 16],
    gapDaysRange: [7, 35],
    targetAovPaise: 550000,
    itemsPerOrderRange: [2, 5],
    quantityPerItemRange: [1, 4],
    lastOrderWindowDays: [0, 30],
    minAgeDays: 90,
  },
  LOYAL: {
    group: "LOYAL",
    orderCountRange: [4, 9],
    gapDaysRange: [14, 55],
    targetAovPaise: 360000,
    itemsPerOrderRange: [1, 3],
    quantityPerItemRange: [1, 3],
    lastOrderWindowDays: [0, 45],
    minAgeDays: 60,
  },
  NEW_POTENTIAL: {
    group: "NEW_POTENTIAL",
    orderCountRange: [1, 2],
    gapDaysRange: [7, 30],
    targetAovPaise: 220000,
    itemsPerOrderRange: [1, 2],
    quantityPerItemRange: [1, 2],
    lastOrderWindowDays: [0, 45],
    minAgeDays: 0,
  },
  OCCASIONAL: {
    group: "OCCASIONAL",
    orderCountRange: [2, 4],
    gapDaysRange: [30, 120],
    targetAovPaise: 240000,
    itemsPerOrderRange: [1, 3],
    quantityPerItemRange: [1, 2],
    lastOrderWindowDays: [15, 160],
    minAgeDays: 45,
  },
  AT_RISK: {
    group: "AT_RISK",
    orderCountRange: [4, 9],
    gapDaysRange: [15, 60],
    targetAovPaise: 320000,
    itemsPerOrderRange: [1, 3],
    quantityPerItemRange: [1, 2],
    lastOrderWindowDays: [60, 120],
    minAgeDays: 120,
  },
  HIBERNATING: {
    group: "HIBERNATING",
    orderCountRange: [1, 4],
    gapDaysRange: [30, 120],
    targetAovPaise: 200000,
    itemsPerOrderRange: [1, 2],
    quantityPerItemRange: [1, 2],
    lastOrderWindowDays: [120, 240],
    minAgeDays: 150,
  },
  LOST: {
    group: "LOST",
    orderCountRange: [1, 3],
    gapDaysRange: [30, 120],
    targetAovPaise: 180000,
    itemsPerOrderRange: [1, 2],
    quantityPerItemRange: [1, 2],
    lastOrderWindowDays: [241, null],
    minAgeDays: 245,
  },
};

/**
 * Mild seasonal category lift by IST month (0 = Jan .. 11 = Dec).
 */
export function getSeasonalCategoryLift(
  categorySlug: string,
  istMonth: number,
): number {
  // Oct/Nov (Diwali festive season)
  if (istMonth === 9 || istMonth === 10) {
    if (
      categorySlug === "electronics" ||
      categorySlug === "fashion" ||
      categorySlug === "home-kitchen"
    ) {
      return 1.45;
    }
    if (categorySlug === "toys" || categorySlug === "beauty") {
      return 1.25;
    }
  }
  // Jan (New Year / Republic Day sales)
  if (istMonth === 0) {
    if (categorySlug === "electronics" || categorySlug === "sports") {
      return 1.3;
    }
  }
  // May/Jun (Summer / Back-to-school)
  if (istMonth === 4 || istMonth === 5) {
    if (categorySlug === "books" || categorySlug === "fashion") {
      return 1.25;
    }
  }
  return 1.0;
}
