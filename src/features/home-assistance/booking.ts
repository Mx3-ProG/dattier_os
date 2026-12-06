import { mulDivRound } from "./money";
import { rewardForHomeBooking } from "@/features/commerce/public";
import { z } from "zod";
import { withDatabaseContext } from "@/infrastructure/database/context";
import { getDb, one, type DB } from "@/infrastructure/database/db";
import { homeActor } from "./access";
import {
  calculateBookingPrice,
  pricingRuleParamsSchema,
  type PricingInput,
  type PricingRule,
} from "./pricing";
import { zonedToUtc, toZonedParts } from "./time";
export type HomeSettings = {
  timezone: string;
  notice_hours: number;
  cancellation_hours: number;
  travel_minutes: number;
  deposit_bps: number;
  capabilities: Record<string, boolean>;
};
export type HomeService = {
  id: string;
  name: string;
  description: string;
  category: string;
  hourly_cents: number;
  minimum_minutes: number;
  travel_cents: number;
  rounding_minutes: number;
  tax_bps: number;
  prices_include_tax: boolean;
};
export type HomeCatalog = {
  name: string;
  settings: HomeSettings;
  services: HomeService[];
};
export async function homeCatalog(restaurant: string) {
  return withDatabaseContext(
    { restaurantId: restaurant, public: true },
    async () => {
      const { catalog } = await one<{ catalog: HomeCatalog | null }>(
        await getDb(),
        "SELECT app.home_catalog($1) AS catalog",
        [restaurant],
      );
      if (!catalog) throw new Error("Agence indisponible.");
      return catalog;
    },
  );
}
export const quoteInput = z.object({
  beneficiaryId: z.string().uuid(),
  serviceId: z.string().uuid(),
  startsAt: z.iso.datetime({ offset: true }),
  durationMinutes: z.number().int().min(15).max(1440),
  promoCode: z.string().trim().max(80).optional(),
});
export async function priceSnapshot(
  db: DB,
  restaurant: string,
  input: z.infer<typeof quoteInput>,
) {
  const { context } = await one<{
    context: {
      settings: HomeSettings;
      service: HomeService;
      rules: PricingRule[];
    };
  }>(db, "SELECT app.home_quote_context($1,$2) AS context", [
    restaurant,
    input.serviceId,
  ]);
  const rules = context.rules.map((r) => ({
    ...r,
    params: pricingRuleParamsSchema.parse(r.params),
  }));
  const { subscribed } = await one<{ subscribed: boolean }>(
    db,
    "SELECT app.home_subscription_context($1,$2,$3) AS subscribed",
    [restaurant, input.beneficiaryId, input.startsAt],
  );
  const reward =
    input.promoCode &&
    !rules.some(
      (r) =>
        r.kind === "promo_code" &&
        r.code?.toUpperCase() === input.promoCode?.trim().toUpperCase(),
    )
      ? await rewardForHomeBooking(
          db,
          restaurant,
          input.beneficiaryId,
          input.promoCode,
        )
      : null;
  const pricingInput: PricingInput = {
    serviceCode: input.serviceId,
    startsAt: new Date(input.startsAt),
    durationMinutes: input.durationMinutes,
    timeZone: context.settings.timezone,
    hourlyRateCents: context.service.hourly_cents,
    taxRateBps: context.service.tax_bps,
    pricesIncludeTax: context.service.prices_include_tax,
    roundingMinutes: context.service.rounding_minutes,
    minDurationMinutes: context.service.minimum_minutes,
    travelFeeCents: context.service.travel_cents,
    depositRateBps: subscribed ? 0 : context.settings.deposit_bps,
    promoCode: reward ? undefined : input.promoCode,
    rewardDiscountCents: reward
      ? context.service.prices_include_tax
        ? reward.amount
        : mulDivRound(reward.amount, 10000, 10000 + context.service.tax_bps)
      : undefined,
  };
  const price = calculateBookingPrice(pricingInput, rules);
  const rewardApplied =
    Boolean(reward) &&
    price.lines.some((line) => line.label === "reward" && line.amountCents < 0);
  if (reward && !rewardApplied) {
    pricingInput.rewardDiscountCents = undefined;
    price.promoCodeRejected = true;
  }
  return {
    rewardCode: rewardApplied ? reward!.code : null,
    input: pricingInput,
    rules,
    price,
  };
}
export async function homeQuote(restaurant: string, raw: unknown) {
  const input = quoteInput.parse(raw);
  return homeActor(restaurant, async (db) => {
    const { allowed } = await one<{ allowed: boolean }>(
      db,
      "SELECT app.home_can_view_beneficiary($1,$2) AS allowed",
      [input.beneficiaryId, restaurant],
    );
    if (!allowed) throw new Error("Bénéficiaire inaccessible.");
    return (await priceSnapshot(db, restaurant, input)).price;
  });
}
export async function homeBook(restaurant: string, raw: unknown) {
  const input = quoteInput
    .extend({ workerId: z.string().uuid(), requestKey: z.string().uuid() })
    .parse(raw);
  return homeActor(restaurant, async (db) => {
    const snapshot = await priceSnapshot(db, restaurant, input);
    return one<{ id: string }>(db, "SELECT app.home_book($1,$2::jsonb) AS id", [
      restaurant,
      JSON.stringify({
        ...input,
        endsAt: new Date(
          Date.parse(input.startsAt) + input.durationMinutes * 60000,
        ).toISOString(),
        snapshot,
      }),
    ]);
  });
}
export async function customerSlots(restaurant: string, raw: unknown) {
  const input = z
    .object({
      beneficiaryId: z.string().uuid(),
      serviceId: z.string().uuid(),
      day: z.iso.date(),
      durationMinutes: z.coerce.number().int().min(15).max(1440),
    })
    .parse(raw);
  return homeActor(restaurant, async (db) => {
    const { context } = await one<{ context: { settings: HomeSettings } }>(
      db,
      "SELECT app.home_quote_context($1,$2) AS context",
      [restaurant, input.serviceId],
    );
    const seen = new Set<string>();
    const result: {
      startsAt: string;
      endsAt: string;
      workers: {
        id: string;
        name: string;
        score: number;
        reasons: Record<string, boolean>;
      }[];
    }[] = [];
    for (let minute = 0; minute < 1440; minute += 30) {
      const localTime = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
      const at = zonedToUtc(
        input.day,
        localTime,
        context.settings.timezone,
      ).getTime();
      const actual = toZonedParts(new Date(at), context.settings.timezone);
      if (
        actual.hour !== Math.floor(minute / 60) ||
        actual.minute !== minute % 60
      )
        continue;
      if (at < Date.now() + context.settings.notice_hours * 3600000) continue;
      const startsAt = new Date(at).toISOString();
      if (seen.has(startsAt)) continue;
      seen.add(startsAt);
      const endsAt = new Date(at + input.durationMinutes * 60000).toISOString();
      const { candidates } = await one<{
        candidates: {
          id: string;
          name: string;
          score: number;
          reasons: Record<string, boolean>;
        }[];
      }>(db, "SELECT app.home_candidates($1,$2,$3,$4,$5) AS candidates", [
        restaurant,
        input.beneficiaryId,
        input.serviceId,
        startsAt,
        endsAt,
      ]);
      if (candidates.length)
        result.push({ startsAt, endsAt, workers: candidates });
    }
    return result;
  });
}
