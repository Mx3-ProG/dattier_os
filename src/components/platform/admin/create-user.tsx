"use client";

import { useState } from "react";
import { Eye, EyeOff, UserPlus, X } from "lucide-react";
import {
  PASSWORD_MAX_LENGTH,
  passwordProblem,
  passwordRules,
} from "@/infrastructure/auth/password-policy";

/** Formulaire Super Admin : crée un compte e-mail + mot de passe prêt à se connecter. */
export function CreateUserForm({ onCreated }: { onCreated: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setName("");
    setEmail("");
    setPassword("");
    setVisible(false);
    setError(null);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const weak = passwordProblem(password, email);
    if (weak) return setError(weak);
    setBusy(true);
    try {
      const res = await fetch("/api/platform/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "createUser", email, password, name: name || undefined }),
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

  const rules = passwordRules(password, email);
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
        <label>
          <span>Mot de passe</span>
          <span className="admin-create-user-password">
            <input
              type={visible ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              maxLength={PASSWORD_MAX_LENGTH}
              required
            />
            <button
              type="button"
              onClick={() => setVisible((v) => !v)}
              aria-label={visible ? "Masquer le mot de passe" : "Afficher le mot de passe"}
            >
              {visible ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </span>
        </label>
      </div>
      <ul className="admin-create-user-rules">
        {rules.map((rule) => (
          <li key={rule.id} className={rule.ok ? "ok" : undefined}>
            {rule.ok ? "✓" : "•"} {rule.label}
          </li>
        ))}
      </ul>
      {error && <p className="admin-create-user-error" role="alert">{error}</p>}
      <div>
        <button type="submit" className="btn-admin btn-admin-primary" disabled={busy}>
          {busy ? "Création…" : "Créer le compte"}
        </button>
      </div>
    </form>
  );
}
