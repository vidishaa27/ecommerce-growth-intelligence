const MAX_INT32 = 2_147_483_647;
const RUPEE_REGEX = /^\d+(\.\d{1,2})?$/;

const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const istDateTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

export function formatPaiseToInr(paise: number): string {
  return inrFormatter.format(paise / 100);
}

export function paiseToRupeesInput(paise: number): string {
  return (paise / 100).toFixed(2);
}

export function rupeesToPaise(
  raw: string,
): { ok: true; paise: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "Amount is required" };
  }
  if (!RUPEE_REGEX.test(trimmed)) {
    return {
      ok: false,
      error: "Enter a valid non-negative amount with up to 2 decimal places",
    };
  }
  const paise = Math.round(Number(trimmed) * 100);
  if (!Number.isSafeInteger(paise) || paise < 0 || paise > MAX_INT32) {
    return { ok: false, error: "Amount is out of range" };
  }
  return { ok: true, paise };
}

export function formatDateIst(iso: string | null | undefined): string {
  if (!iso) {
    return "—";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  return `${istDateTimeFormatter.format(date)} IST`;
}

export function isSafeHttpUrl(url: string | null | undefined): boolean {
  if (!url) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}
