"use client";

import { useRef, useState } from "react";

const films = {
  editeur: {
    title: "Créer et publier son site · 3 min 09",
    chapters: [
      [0, "Ouvrir le module"],
      [18, "Choisir un modèle"],
      [36, "Carte et identité"],
      [63, "Textes, photos et sections"],
      [108, "Pages et référencement"],
      [135, "Modules et commandes"],
      [153, "Aperçu et publication"],
      [180, "Restaurer une version"],
    ],
  },
  client: {
    title: "De la visite à la commande · 1 min 04",
    chapters: [
      [0, "Découvrir la carte"],
      [16, "Panier et paiement"],
      [40, "Préparer la commande"],
      [48, "Options et gain de temps"],
    ],
  },
} as const;

export function SiteTraining() {
  const [film, select] = useState<keyof typeof films>("editeur");
  const player = useRef<HTMLVideoElement>(null);
  const path = "/cms/formation/" + film;
  return (
    <section id="formation-site" style={{ scrollMarginTop: 96, minWidth: 0 }}>
      <h2>Mon site web en vidéo</h2>
      <p>
        Démonstrations animées sans son. Les écrans sont simplifiés pour montrer
        les étapes clés.
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {(["editeur", "client"] as const).map((id) => (
          <button
            type="button"
            key={id}
            aria-pressed={film === id}
            style={{
              background: film === id ? "#153b31" : "#eef3ef",
              color: film === id ? "white" : "#153b31",
              padding: "10px 14px",
              borderRadius: 12,
              cursor: "pointer",
            }}
            onClick={() => select(id)}
          >
            {films[id].title}
          </button>
        ))}
      </div>
      <video
        key={film}
        ref={player}
        controls
        playsInline
        preload="none"
        aria-label={films[film].title}
        poster={path + ".png"}
        src={path + ".mp4"}
        style={{
          width: "100%",
          aspectRatio: "16 / 9",
          marginBlock: 12,
          borderRadius: 14,
        }}
      >
        <track
          kind="captions"
          src={path + ".vtt"}
          srcLang="fr"
          label="Français"
        />
      </video>
      <details>
        <summary style={{ cursor: "pointer" }}>Accéder à un chapitre</summary>
        {films[film].chapters.map(([seconds, label]) => (
          <button
            type="button"
            key={seconds}
            style={{
              display: "block",
              padding: 8,
              cursor: "pointer",
              textAlign: "left",
            }}
            onClick={() => {
              const video = player.current;
              if (!video) return;
              video.currentTime = seconds;
              video.scrollIntoView({ block: "nearest" });
              void video.play().catch(() => video.focus());
            }}
          >
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")} ·{" "}
            {label}
          </button>
        ))}
      </details>
    </section>
  );
}
