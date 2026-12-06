import { rateLimit } from "@/features/platform/public";
import { actor } from "@/infrastructure/auth/session";
import { withDatabaseContext } from "@/infrastructure/database/context";
import { getDb, type DB } from "@/infrastructure/database/db";
import type { Actor } from "@/infrastructure/auth/session";
export async function homeActor<T>(
  restaurant: string,
  fn: (db: DB, user: Actor) => Promise<T>,
) {
  const user = await actor();
  return withDatabaseContext(
    { restaurantId: restaurant, userId: user.id },
    async () =>
      (await getDb()).transaction(async (db) => {
        await rateLimit(db, `home:${restaurant}:${user.id}`, 120);
        return fn(db, user);
      }),
  );
}
