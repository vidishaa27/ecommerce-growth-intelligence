import { fakerEN_IN as faker } from "@faker-js/faker";
import { Role } from "../../src/generated/prisma/enums.js";
import { INDIAN_STATES_AND_UTS } from "../../src/lib/constants.js";
import { hashPassword } from "../../src/modules/auth/password.js";
import { BEHAVIOUR_SPECS, type CustomerArchetype } from "./behaviour.js";
import { SEED_CATEGORIES } from "./catalog.js";
import {
  DAY_MS,
  isDiwaliWindow,
  pickWeighted,
  randInt,
  type DbClient,
  type SeedConfig,
} from "./config.js";

export type { CustomerArchetype } from "./behaviour.js";

export interface PlannedCustomer {
  id: string;
  customerCode: string;
  userId: string | null;
  name: string;
  email: string;
  phone: string;
  city: string;
  state: (typeof INDIAN_STATES_AND_UTS)[number];
  signupDate: Date;
  archetype: CustomerArchetype;
  hasOrders: boolean;
  isFestiveCohort: boolean;
  preferredCategories: string[];
}

const STAFF_USERS: readonly { email: string; role: Role }[] = [
  { email: "superadmin@example.com", role: Role.SUPER_ADMIN },
  { email: "admin@example.com", role: Role.STORE_ADMIN },
  { email: "analyst@example.com", role: Role.DATA_ANALYST },
  { email: "marketing@example.com", role: Role.MARKETING_MANAGER },
];

const DEMO_CUSTOMER_EMAILS: readonly string[] = [
  "customer1@example.com",
  "customer2@example.com",
  "customer3@example.com",
];

interface CityState {
  city: string;
  state: (typeof INDIAN_STATES_AND_UTS)[number];
  weight: number;
}

const INDIAN_LOCATIONS: readonly CityState[] = [
  // Tier-1 Metros (~74% weight)
  { city: "Mumbai", state: "Maharashtra", weight: 16 },
  { city: "Delhi", state: "Delhi", weight: 14 },
  { city: "Bengaluru", state: "Karnataka", weight: 13 },
  { city: "Hyderabad", state: "Telangana", weight: 9 },
  { city: "Chennai", state: "Tamil Nadu", weight: 7 },
  { city: "Kolkata", state: "West Bengal", weight: 6 },
  { city: "Pune", state: "Maharashtra", weight: 6 },
  { city: "Ahmedabad", state: "Gujarat", weight: 5 },
  // Tier-2 Cities (~26% weight)
  { city: "Jaipur", state: "Rajasthan", weight: 2.5 },
  { city: "Lucknow", state: "Uttar Pradesh", weight: 2.0 },
  { city: "Surat", state: "Gujarat", weight: 2.0 },
  { city: "Kochi", state: "Kerala", weight: 1.8 },
  { city: "Chandigarh", state: "Chandigarh", weight: 1.8 },
  { city: "Indore", state: "Madhya Pradesh", weight: 1.8 },
  { city: "Gurugram", state: "Haryana", weight: 2.2 },
  { city: "Noida", state: "Uttar Pradesh", weight: 2.0 },
  { city: "Coimbatore", state: "Tamil Nadu", weight: 1.5 },
  { city: "Nagpur", state: "Maharashtra", weight: 1.5 },
  { city: "Visakhapatnam", state: "Andhra Pradesh", weight: 1.3 },
  { city: "Patna", state: "Bihar", weight: 1.2 },
  { city: "Bhubaneswar", state: "Odisha", weight: 1.2 },
  { city: "Guwahati", state: "Assam", weight: 1.0 },
  { city: "Bhopal", state: "Madhya Pradesh", weight: 1.2 },
  { city: "Vadodara", state: "Gujarat", weight: 1.0 },
];

export function deterministicUuid(rng: () => number): string {
  const hex = (len: number): string => {
    let out = "";
    for (let i = 0; i < len; i++) {
      out += Math.floor(rng() * 16).toString(16);
    }
    return out;
  };
  const variant = ["8", "9", "a", "b"][Math.floor(rng() * 4)];
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(12)}`;
}

export async function allocateCustomerCodes(
  db: DbClient,
  count: number,
): Promise<string[]> {
  if (count <= 0) {
    return [];
  }
  const rows = await db.$queryRaw<Array<{ val: bigint }>>`
    SELECT nextval('customer_code_seq') AS val
    FROM generate_series(1, ${count})
  `;
  return rows.map((r) => `CUST-${String(r.val).padStart(6, "0")}`);
}

export async function seedStaffAndDemoUsers(
  db: DbClient,
  staffPassword: string,
): Promise<{ staffCount: number; demoUserIds: string[] }> {
  const passwordHash = await hashPassword(staffPassword);

  for (const staff of STAFF_USERS) {
    await db.user.upsert({
      where: { email: staff.email },
      update: { passwordHash, role: staff.role, isActive: true },
      create: {
        email: staff.email,
        passwordHash,
        role: staff.role,
        isActive: true,
      },
    });
  }

  const demoUserIds: string[] = [];
  for (const email of DEMO_CUSTOMER_EMAILS) {
    const user = await db.user.upsert({
      where: { email },
      update: { passwordHash, role: Role.CUSTOMER, isActive: true },
      create: {
        email,
        passwordHash,
        role: Role.CUSTOMER,
        isActive: true,
      },
    });
    demoUserIds.push(user.id);
  }

  return {
    staffCount: STAFF_USERS.length,
    demoUserIds,
  };
}

function buildMonthBuckets(
  startDate: Date,
  endDate: Date,
  months: number,
): { startMs: number; endMs: number; weight: number }[] {
  const buckets: { startMs: number; endMs: number; weight: number }[] = [];
  const totalSpan = endDate.getTime() - startDate.getTime();
  const stepMs = totalSpan / months;

  for (let i = 0; i < months; i++) {
    const bStart = startDate.getTime() + i * stepMs;
    const bEnd =
      i === months - 1
        ? endDate.getTime()
        : startDate.getTime() + (i + 1) * stepMs;
    const mid = new Date((bStart + bEnd) / 2);
    const month = mid.getUTCMonth(); // 0..11

    // Growth trend from 1.0x to 2.5x across the window
    const growth = 1.0 + (1.5 * i) / Math.max(1, months - 1);
    // Seasonal signup spikes: Oct/Nov (Diwali) and Jan (New Year / Republic Day sale)
    let seasonal = 1.0;
    if (month === 9 || month === 10) {
      seasonal = 1.55;
    } else if (month === 0) {
      seasonal = 1.25;
    }

    buckets.push({
      startMs: bStart,
      endMs: bEnd,
      weight: growth * seasonal,
    });
  }

  return buckets;
}

function pickArchetype(
  rng: () => number,
  ageDays: number,
  isFestiveCohort: boolean,
): CustomerArchetype {
  const candidates: { value: CustomerArchetype; weight: number }[] = [];

  if (ageDays < BEHAVIOUR_SPECS.LOYAL.minAgeDays) {
    candidates.push({
      value: "NEW_POTENTIAL",
      weight: isFestiveCohort ? 58 : 70,
    });
    if (ageDays >= BEHAVIOUR_SPECS.OCCASIONAL.minAgeDays) {
      candidates.push({
        value: "OCCASIONAL",
        weight: isFestiveCohort ? 42 : 30,
      });
    }
    return pickWeighted(rng, candidates);
  }

  if (ageDays < BEHAVIOUR_SPECS.CHAMPIONS.minAgeDays) {
    candidates.push(
      { value: "NEW_POTENTIAL", weight: isFestiveCohort ? 46 : 55 },
      { value: "LOYAL", weight: isFestiveCohort ? 14 : 25 },
      { value: "OCCASIONAL", weight: isFestiveCohort ? 40 : 20 },
    );
    return pickWeighted(rng, candidates);
  }

  candidates.push(
    { value: "CHAMPIONS", weight: isFestiveCohort ? 4 : 11 },
    { value: "LOYAL", weight: isFestiveCohort ? 8 : 19 },
    { value: "OCCASIONAL", weight: isFestiveCohort ? 34 : 26 },
    { value: "NEW_POTENTIAL", weight: isFestiveCohort ? 4 : 8 },
  );

  if (ageDays >= BEHAVIOUR_SPECS.AT_RISK.minAgeDays) {
    candidates.push({
      value: "AT_RISK",
      weight: isFestiveCohort ? 18 : 15,
    });
  }
  if (ageDays >= BEHAVIOUR_SPECS.HIBERNATING.minAgeDays) {
    candidates.push({
      value: "HIBERNATING",
      weight: isFestiveCohort ? 14 : 11,
    });
  }
  if (ageDays >= BEHAVIOUR_SPECS.LOST.minAgeDays) {
    candidates.push({
      value: "LOST",
      weight: isFestiveCohort ? 30 : 12,
    });
  }

  return pickWeighted(rng, candidates);
}

function pickPreferredCategories(rng: () => number): string[] {
  const count = randInt(rng, 1, 3);
  const slugs = SEED_CATEGORIES.map((c) => c.slug);
  const chosen: string[] = [];
  while (chosen.length < count) {
    const pick = slugs[randInt(rng, 0, slugs.length - 1)];
    if (!chosen.includes(pick)) {
      chosen.push(pick);
    }
  }
  return chosen;
}

export function planCustomers(
  config: SeedConfig,
  demoUserIds: string[],
  customerCodes: string[],
  rng: () => number,
): PlannedCustomer[] {
  if (customerCodes.length !== config.customerCount) {
    throw new Error(
      `Expected ${config.customerCount} customer codes, got ${customerCodes.length}`,
    );
  }

  const monthBuckets = buildMonthBuckets(
    config.startDate,
    config.endDate,
    config.months,
  );
  const weightedBuckets = monthBuckets.map((b) => ({
    value: b,
    weight: b.weight,
  }));
  const weightedLocations = INDIAN_LOCATIONS.map((loc) => ({
    value: loc,
    weight: loc.weight,
  }));

  const customers: PlannedCustomer[] = [];

  for (let i = 0; i < config.customerCount; i++) {
    const isDemo = i < demoUserIds.length;
    const userId = isDemo ? demoUserIds[i] : null;
    const customerCode = customerCodes[i];

    const firstName = faker.person.firstName();
    const lastName = faker.person.lastName();
    const name = `${firstName} ${lastName}`;

    let email: string;
    if (isDemo) {
      email = DEMO_CUSTOMER_EMAILS[i];
    } else {
      const slug = `${firstName}.${lastName}`
        .toLowerCase()
        .replace(/[^a-z0-9.]/g, "");
      const safeSlug = slug.length > 0 ? slug : "customer";
      // Unique by construction via deterministic index (i + 1)
      email = `${safeSlug}.${i + 1}@example.com`;
    }

    // Clearly fake range (+91000xxxxxxx)
    const phone = `+91000${String(i + 1).padStart(7, "0")}`;
    const loc = pickWeighted(rng, weightedLocations);

    // Demo customers always have orders so login demos have rich history
    const hasOrders = isDemo ? true : rng() >= 0.03;

    const bucket = pickWeighted(rng, weightedBuckets);
    const signupMs = Math.floor(
      bucket.startMs + rng() * (bucket.endMs - bucket.startMs),
    );
    const signupDate = new Date(
      Math.min(signupMs, config.endDate.getTime() - 60_000),
    );
    const ageDays = Math.max(
      0,
      (config.endDate.getTime() - signupDate.getTime()) / DAY_MS,
    );
    const festive = isDiwaliWindow(signupDate);

    const archetype = hasOrders
      ? pickArchetype(rng, ageDays, festive)
      : "LOST";

    customers.push({
      id: deterministicUuid(rng),
      customerCode,
      userId,
      name,
      email,
      phone,
      city: loc.city,
      state: loc.state,
      signupDate,
      archetype,
      hasOrders,
      isFestiveCohort: festive,
      preferredCategories: pickPreferredCategories(rng),
    });
  }

  return customers;
}
