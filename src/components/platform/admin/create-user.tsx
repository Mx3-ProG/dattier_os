"use client";

import { useState } from "react";
import { UserPlus, X } from "lucide-react";

/** Formulaire Super Admin : crée un compte e-mail prêt à se connecter. */
export function CreateUserForm({ onCreated }: { onCreated: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setName("");
    setEmail("");
    setError(null);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/platform/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "createUser", email, name: name || undefined }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error?.message || "Création impossible.");
      reset();
      setOpen(false);
      onCreated(result.message || "Utilisateur créé.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Création impossible.");
    } finally {
      setBusy(false);
    }
  };

  if (!open)
    return (
      <button type="button" className="btn-admin btn-admin-primary" onClick={() => setOpen(true)}>
        <UserPlus size={14} />
        <span>Ajouter un utilisateur</span>
      </button>
    );

  return (
    <form className="admin-create-user" onSubmit={submit}>
      <div className="admin-create-user-head">
        <strong>Nouvel utilisateur</strong>
        <button
          type="button"
          className="btn-admin btn-admin-sm"
          onClick={() => {
            reset();
            setOpen(false);
          }}
          aria-label="Fermer"
        >
          <X size={12} />
        </button>
      </div>
      <div className="admin-create-user-grid">
        <label>
          <span>E-mail</span>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="off"
            maxLength={150}
            required
          />
        </label>
        <label>
          <span>Nom (facultatif)</span>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
        </label>
      </div>
      {error && <p className="admin-create-user-error" role="alert">{error}</p>}
      <div>
        <button type="submit" className="btn-admin btn-admin-primary" disabled={busy}>
          {busy ? "Création…" : "Créer le compte"}
        </button>
      </div>
    </form>
  );
}
