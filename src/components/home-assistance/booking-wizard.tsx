"use client";
import { useHomeText } from "./preferences";
import { useState } from "react";
import type { HomeCatalog } from "@/features/home-assistance/public";
type Slot = {
  startsAt: string;
  endsAt: string;
  workers: { id: string; name: string; score: number }[];
};
type Price = {
  totalCents: number;
  netCents: number;
  taxCents: number;
  depositCents: number;
  balanceCents: number;
  billedMinutes: number;
  promoCodeRejected: boolean;
};
const money = (n: number) =>
  new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(
    n / 100,
  );
export function HomeBookingWizard({
  restaurant,
  catalog,
  beneficiaries,
  onDone,
}: {
  restaurant: string;
  catalog: HomeCatalog;
  beneficiaries: { id: string; name: string }[];
  onDone: () => void;
}) {
  const t = useHomeText();

  const [step, setStep] = useState(1),
    [beneficiary, setBeneficiary] = useState(beneficiaries[0]?.id ?? ""),
    [service, setService] = useState(catalog.services[0]?.id ?? ""),
    [minutes, setMinutes] = useState(
      catalog.services[0]?.minimum_minutes ?? 60,
    ),
    [day, setDay] = useState(""),
    [promo, setPromo] = useState(""),
    [slots, setSlots] = useState<Slot[]>([]),
    [slot, setSlot] = useState<Slot | null>(null),
    [price, setPrice] = useState<Price | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [key, setKey] = useState(() => crypto.randomUUID());
  const endpoint = `/api/restaurants/${encodeURIComponent(restaurant)}/home-assistance`;
  async function request(path: string, body?: unknown) {
    const res = await fetch(
      endpoint + path,
      body
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }
        : { cache: "no-store" },
    );
    const data = await res.json();
    if (!res.ok)
      throw new Error(data.error?.message ?? "Opération impossible.");
    return data;
  }
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur");
    } finally {
      setBusy(false);
    }
  }
  const base = {
    beneficiaryId: beneficiary,
    serviceId: service,
    durationMinutes: minutes,
    promoCode: promo,
  };
  if (!beneficiaries.length)
    return (
      <p>
        {t("Ajoutez d’abord un bénéficiaire pour organiser une intervention.")}
      </p>
    );
  if (!catalog.settings.capabilities.booking)
    return (
      <p>{t("Les demandes en ligne sont désactivées. Contactez l’agence.")}</p>
    );
  return (
    <section>
      <h2>{t("Réserver une prestation")}</h2>
      <p aria-live="polite">
        {t("Étape")}
        {step} {t("sur 3 —")}{" "}
        {t(["Votre besoin", "Votre créneau", "Récapitulatif"][step - 1])}
      </p>
      {error && <p role="alert">{error}</p>}
      {step === 1 && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              setSlots(
                await request(
                  `/slots?${new URLSearchParams({ beneficiaryId: beneficiary, serviceId: service, day, durationMinutes: String(minutes) })}`,
                ),
              );
              setKey(crypto.randomUUID());
              setStep(2);
            });
          }}
        >
          <label>
            {t("Bénéficiaire")}
            <select
              value={beneficiary}
              onChange={(e) => setBeneficiary(e.target.value)}
            >
              {beneficiaries.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("Prestation")}
            <select
              value={service}
              onChange={(e) => {
                setService(e.target.value);
                setMinutes(
                  catalog.services.find((s) => s.id === e.target.value)
                    ?.minimum_minutes ?? 60,
                );
              }}
            >
              {catalog.services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {t("—")}
                  {money(s.hourly_cents)}
                  {t("/h")}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("Durée en minutes")}
            <input
              type="number"
              value={minutes}
              min={
                catalog.services.find((s) => s.id === service)
                  ?.minimum_minutes ?? 15
              }
              max={1440}
              step={15}
              onChange={(e) => setMinutes(Number(e.target.value))}
              required
            />
          </label>
          <label>
            {t("Jour souhaité")}
            <input
              type="date"
              value={day}
              onChange={(e) => setDay(e.target.value)}
              required
            />
          </label>
          <label>
            {t("Code promotionnel")}
            <input
              value={promo}
              onChange={(e) => setPromo(e.target.value)}
              maxLength={80}
            />
          </label>
          <button disabled={busy}>{t("Voir les créneaux disponibles")}</button>
        </form>
      )}
      {step === 2 && (
        <>
          <p>
            {t("Horaires de l’agence :")}
            {catalog.settings.timezone}
            {t(". Le responsable confirme l’affectation.")}
          </p>
          {!slots.length && (
            <p>
              {t("Aucun créneau disponible ce jour. Essayez un autre jour.")}
            </p>
          )}
          <div className="ha-slot-grid">
            {slots.map((s) => (
              <button
                disabled={busy}
                key={s.startsAt}
                onClick={() =>
                  void run(async () => {
                    setSlot(s);
                    setPrice(
                      await request("/quote", {
                        ...base,
                        startsAt: s.startsAt,
                      }),
                    );
                    setStep(3);
                  })
                }
              >
                {new Date(s.startsAt).toLocaleTimeString("fr-FR", {
                  timeZone: catalog.settings.timezone,
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </button>
            ))}
          </div>
          <button onClick={() => setStep(1)}>
            {t("Modifier ma recherche")}
          </button>
        </>
      )}
      {step === 3 && slot && price && (
        <>
          <p>
            <strong>
              {catalog.services.find((s) => s.id === service)?.name}
            </strong>{" "}
            {t("—")}{" "}
            {new Date(slot.startsAt).toLocaleString("fr-FR", {
              timeZone: catalog.settings.timezone,
            })}
          </p>
          <p>
            {minutes} {t("minutes de prestation ·")}
            {price.billedMinutes} {t("minutes facturées")}
          </p>
          <p>
            {t("Total :")}
            <strong>{money(price.totalCents)}</strong> {t("dont TVA")}{" "}
            {money(price.taxCents)}
            <br />
            {t("Acompte :")}
            {money(price.depositCents)} {t("· Solde :")}{" "}
            {money(price.balanceCents)}
          </p>
          {price.promoCodeRejected && (
            <p role="status">
              {t("Le code promotionnel ne s’applique pas à cette prestation.")}
            </p>
          )}
          <p>
            {t(
              "La demande sera confirmée par l’équipe. Le montant est recalculé par le serveur lors de l’enregistrement.",
            )}
          </p>
          <button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await request("/book", {
                  ...base,
                  startsAt: slot.startsAt,
                  workerId: slot.workers[0].id,
                  requestKey: key,
                });
                setStep(1);
                onDone();
              })
            }
          >
            {t("Envoyer ma demande —")}
            {money(price.totalCents)}
          </button>{" "}
          <button disabled={busy} onClick={() => setStep(2)}>
            {t("Changer de créneau")}
          </button>
        </>
      )}
    </section>
  );
}
