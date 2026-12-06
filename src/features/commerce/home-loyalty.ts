import { one, type DB } from "@/infrastructure/database/db";
export type HomeLoyalty = {
  points: number;
  consent: boolean;
  rewards: { id: string; name: string; points: number; value: number }[];
  codes: { code: string; value: number; expiresOn: string }[];
  history: { points: number; reason: string; created_at: string }[];
};
/** Adaptateur de lecture du registre de fidélité commun pour le métier domicile. */
export async function loyaltyForHome(db: DB, restaurant: string) {
  return (
    await one<{ state: HomeLoyalty | null }>(
      db,
      "SELECT app.home_loyalty_state($1) AS state",
      [restaurant],
    )
  ).state;
}
export async function rewardForHomeBooking(
  db: DB,
  restaurant: string,
  beneficiaryId: string,
  code: string,
) {
  return (
    await one<{ reward: { code: string; amount: number } | null }>(
      db,
      "SELECT app.home_reward_quote($1,$2,$3) AS reward",
      [restaurant, beneficiaryId, code],
    )
  ).reward;
}
