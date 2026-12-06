"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import "./home-assistance.css";
export function HomeInvitation({
  restaurant,
  token,
}: {
  restaurant: string;
  token: string;
}) {
  const router = useRouter();
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <main className="home-assistance home-portal">
      <header>
        <h1>Un proche vous invite à suivre son accompagnement</h1>
        <p>
          Votre adresse de connexion doit correspondre à l’adresse invitée.
          L’accès concerne uniquement le bénéficiaire désigné.
        </p>
      </header>
      {error && <p role="alert">{error}</p>}
      <button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const r = await fetch(
              `/api/restaurants/${encodeURIComponent(restaurant)}/home-assistance/portal`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "acceptInvitation", token }),
              },
            );
            const d = await r.json();
            if (!r.ok)
              throw new Error(d.error?.message ?? "Invitation non acceptée.");
            router.replace(
              `/home-assistance/${encodeURIComponent(restaurant)}`,
            );
          } catch (e) {
            setError(e instanceof Error ? e.message : "Erreur");
          } finally {
            setBusy(false);
          }
        }}
      >
        Accepter l’invitation
      </button>
    </main>
  );
}
