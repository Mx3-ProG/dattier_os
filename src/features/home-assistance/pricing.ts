import { z } from "zod";
import { applyBps, mulDivRound, type Cents } from "./money";
import { toZonedParts } from "./time";

/**
 * Pricing engine — pure and deterministic.
 * Same inputs ⇒ same output. The full input is snapshotted on the booking so a
 * historical price can always be re-derived even after tariffs change.
 */

export const pricingRuleParamsSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("weekday_percent"),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1),
    percent_bps: z.number().int().min(0).max(10_000),
  }),
  z.object({
    type: z.literal("time_window_percent"),
    from: z.string().regex(/^\d{2}:\d{2}$/),
    to: z.string().regex(/^\d{2}:\d{2}$/),
    percent_bps: z.number().int().min(0).max(10_000),
  }),
  z.object({
    type: z.literal("percent_off"),
    percent_bps: z.number().int().min(0).max(10_000),
    service_codes: z.array(z.string()).optional(),
  }),
  z.object({
    type: z.literal("fixed_off"),
    amount_cents: z.number().int().min(0),
    service_codes: z.array(z.string()).optional(),
  }),
  z.object({
    type: z.literal("min_duration_discount"),
    min_minutes: z.number().int().positive(),
    percent_bps: z.number().int().min(0).max(10_000),
  }),
]);
export type PricingRuleParams = z.infer<typeof pricingRuleParamsSchema>;

export type PricingRule = {
  id: string;
  name: string;
  kind: "surcharge" | "discount" | "promo_code";
  priority: number;
  params: PricingRuleParams;
  /** for promo_code rules */
  code?: string;
};

export type PricingInput = {
  serviceCode: string;
  startsAt: Date;
  durationMinutes: number;
  timeZone: string;
  hourlyRateCents: Cents;
  taxRateBps: number;
  pricesIncludeTax: boolean;
  roundingMinutes: number;
  minDurationMinutes: number;
  travelFeeCents: Cents;
  depositRateBps: number;
  promoCode?: string | null;
  rewardDiscountCents?: Cents;
};

export type PriceLine = { label: string; amountCents: Cents; ruleId?: string };

export type PriceBreakdown = {
  billedMinutes: number;
  unitRateCents: Cents;
  baseCents: Cents; // rate × billed time
  surchargeCents: Cents;
  discountCents: Cents;
  travelFeeCents: Cents;
  netCents: Cents; // excl. tax
  taxRateBps: number;
  taxCents: Cents;
  totalCents: Cents; // incl. tax, what the customer pays
  depositCents: Cents;
  balanceCents: Cents;
  lines: PriceLine[];
  appliedRuleIds: string[];
  promoCodeRejected: boolean;
};

export class PricingError extends Error {}

function ruleMatchesService(params: PricingRuleParams, serviceCode: string) {
  return (
    !("service_codes" in params) ||
    !params.service_codes?.length ||
    params.service_codes.includes(serviceCode)
  );
}

function inTimeWindow(minuteOfDay: number, from: string, to: string) {
  const [fh, fm] = from.split(":").map(Number) as [number, number];
  const [th, tm] = to.split(":").map(Number) as [number, number];
  const f = fh * 60 + fm,
    t = th * 60 + tm;
  return f <= t
    ? minuteOfDay >= f && minuteOfDay < t
    : minuteOfDay >= f || minuteOfDay < t;
}

export function calculateBookingPrice(
  input: PricingInput,
  rules: PricingRule[],
): PriceBreakdown {
  if (!Number.isInteger(input.durationMinutes) || input.durationMinutes <= 0)
    throw new PricingError("invalid duration");
  if (input.durationMinutes < input.minDurationMinutes)
    throw new PricingError("duration below minimum");
  if (input.roundingMinutes <= 0) throw new PricingError("invalid rounding");

  const billedMinutes =
    Math.ceil(input.durationMinutes / input.roundingMinutes) *
    input.roundingMinutes;
  const baseCents = mulDivRound(input.hourlyRateCents, billedMinutes, 60);
  const local = toZonedParts(input.startsAt, input.timeZone);
  const minuteOfDay = local.hour * 60 + local.minute;

  const sorted = [...rules].sort(
    (a, b) => a.priority - b.priority || a.id.localeCompare(b.id),
  );
  const lines: PriceLine[] = [{ label: "base", amountCents: baseCents }];
  const applied: string[] = [];

  let surchargeCents = 0;
  for (const r of sorted.filter((r) => r.kind === "surcharge")) {
    const p = r.params;
    let amount = 0;
    if (p.type === "weekday_percent" && p.weekdays.includes(local.weekday))
      amount = applyBps(baseCents, p.percent_bps);
    if (
      p.type === "time_window_percent" &&
      inTimeWindow(minuteOfDay, p.from, p.to)
    )
      amount = applyBps(baseCents, p.percent_bps);
    if (amount > 0) {
      surchargeCents += amount;
      lines.push({ label: r.name, amountCents: amount, ruleId: r.id });
      applied.push(r.id);
    }
  }

  const gross = baseCents + surchargeCents;
  let discountCents = 0;
  let promoCodeRejected = false;
  const promo = input.promoCode?.trim().toUpperCase() || null;
  const promoRule = promo
    ? sorted.find(
        (r) => r.kind === "promo_code" && r.code?.toUpperCase() === promo,
      )
    : undefined;
  if (promo && !promoRule) promoCodeRejected = true;

  const discountRules = sorted.filter(
    (r) => r.kind === "discount" || r === promoRule,
  );
  for (const r of discountRules) {
    const p = r.params;
    if (!ruleMatchesService(p, input.serviceCode)) {
      if (r === promoRule) promoCodeRejected = true;
      continue;
    }
    let amount = 0;
    if (p.type === "percent_off") amount = applyBps(gross, p.percent_bps);
    if (p.type === "fixed_off") amount = p.amount_cents;
    if (
      p.type === "min_duration_discount" &&
      input.durationMinutes >= p.min_minutes
    )
      amount = applyBps(gross, p.percent_bps);
    amount = Math.min(amount, gross - discountCents);
    if (amount > 0) {
      discountCents += amount;
      lines.push({ label: r.name, amountCents: -amount, ruleId: r.id });
      applied.push(r.id);
    }
  }
  if (input.rewardDiscountCents && input.rewardDiscountCents > 0) {
    const amount = Math.min(input.rewardDiscountCents, gross - discountCents);
    if (amount > 0) {
      discountCents += amount;
      lines.push({ label: "reward", amountCents: -amount });
    }
  }

  if (input.travelFeeCents > 0)
    lines.push({ label: "travel", amountCents: input.travelFeeCents });
  const priced = gross - discountCents + input.travelFeeCents;

  let netCents: number, taxCents: number, totalCents: number;
  if (input.pricesIncludeTax) {
    totalCents = priced;
    netCents = mulDivRound(priced, 10_000, 10_000 + input.taxRateBps);
    taxCents = totalCents - netCents;
  } else {
    netCents = priced;
    taxCents = applyBps(priced, input.taxRateBps);
    totalCents = netCents + taxCents;
  }
  const depositCents = applyBps(totalCents, input.depositRateBps);

  return {
    billedMinutes,
    unitRateCents: input.hourlyRateCents,
    baseCents,
    surchargeCents,
    discountCents,
    travelFeeCents: input.travelFeeCents,
    netCents,
    taxRateBps: input.taxRateBps,
    taxCents,
    totalCents,
    depositCents,
    balanceCents: totalCents - depositCents,
    lines,
    appliedRuleIds: applied,
    promoCodeRejected,
  };
}

/** Re-price a booking for an actual duration, reusing its historical snapshot. */
export function repriceForActualMinutes(
  snapshot: { input: PricingInput; rules: PricingRule[] },
  actualMinutes: number,
): PriceBreakdown {
  const minutes = Math.max(actualMinutes, snapshot.input.minDurationMinutes);
  return calculateBookingPrice(
    {
      ...snapshot.input,
      startsAt: new Date(snapshot.input.startsAt),
      durationMinutes: minutes,
      rewardDiscountCents: snapshot.input.rewardDiscountCents,
    },
    snapshot.rules,
  );
}
