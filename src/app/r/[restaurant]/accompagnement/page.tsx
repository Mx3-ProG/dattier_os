import { website } from "@/features/cms/service";
import { getDb } from "@/infrastructure/database/db";
import { withDatabaseContext } from "@/infrastructure/database/context";
import Link from "next/link";
import { notFound } from "next/navigation";
import { homeCatalog } from "@/features/home-assistance/public";
import "@/components/home-assistance/home-assistance.css";
export const dynamic = "force-dynamic";
export default async function Page({
  params,
}: {
  params: Promise<{ restaurant: string }>;
}) {
  const { restaurant } = await params;
  const online = await withDatabaseContext({ restaurantId: restaurant, public: true }, async () =>
    (await getDb()).transaction(async (db) => {
      await db.exec("SET LOCAL ROLE atacuisine_app");
      return website(restaurant).isOnline(db);
    }),
  );
  if (!online) notFound();
  const catalog = await homeCatalog(restaurant).catch(() => null);
  if (!catalog) notFound();
  return (
    <main className="home-assistance home-portal">
      <header>
        <span className="ha-eyebrow">{catalog.name}</span>
        <h1>L’aide à domicile, avec attention et simplicité.</h1>
        <p>
          Un accompagnement adapté à votre quotidien, avec un suivi partagé avec
          vos proches autorisés.
        </p>
        <Link href={`/home-assistance/${encodeURIComponent(restaurant)}`}>
          Réserver une prestation · Mon espace
        </Link>
      </header>
      <section>
        <h2>Nos prestations</h2>
        <ul>
          {catalog.services.map((s) => (
            <li key={s.id}>
              <small>{s.category}</small>
              <h3>{s.name}</h3>
              <p>{s.description}</p>
              <p>
                {(s.hourly_cents / 100).toFixed(2)} €/h{" "}
                {s.prices_include_tax ? "TTC" : "HT"} · minimum{" "}
                {s.minimum_minutes} min · déplacement{" "}
                {(s.travel_cents / 100).toFixed(2)} €
              </p>
            </li>
          ))}
        </ul>
        {!catalog.services.length && (
          <p>Contactez l’agence pour préparer votre accompagnement.</p>
        )}
      </section>
    </main>
  );
}
