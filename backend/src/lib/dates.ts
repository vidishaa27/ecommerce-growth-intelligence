import { z } from "zod";

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function parseDateInput(value: string, boundary: "start" | "end"): Date | null {
  const trimmed = value.trim();
  if (DATE_ONLY_REGEX.test(trimmed)) {
    const calendarCheck = new Date(`${trimmed}T00:00:00.000Z`);
    if (
      Number.isNaN(calendarCheck.getTime()) ||
      calendarCheck.toISOString().slice(0, 10) !== trimmed
    ) {
      return null;
    }

    const suffix =
      boundary === "start" ? "T00:00:00.000+05:30" : "T23:59:59.999+05:30";
    const parsed = new Date(`${trimmed}${suffix}`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed;
}

export function dateQuerySchema(boundary: "start" | "end") {
  return z.string().transform((val, ctx) => {
    const parsed = parseDateInput(val, boundary);
    if (!parsed) {
      ctx.addIssue({
        code: "custom",
        message: "Invalid date format; expected ISO 8601 date or YYYY-MM-DD",
      });
      return z.NEVER;
    }
    return parsed;
  });
}
