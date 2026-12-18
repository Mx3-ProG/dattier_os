"use client";
import { useRef, useState, type FormEvent } from "react";
import { callAuth, openSession, SessionError, type SupabasePublic } from "./password-auth";

/** Supabase applies its OTP rate limits to the visitor's IP directly. */
export function EmailCodeAuth({ config, returnTo }: { config: SupabasePublic; returnTo: string }) {
  // Never persist the verified credential or send the one-time code twice.
  const verified = useRef<{ token: string; until: number } | null>(null);
  const [resume, setResume] = useState(false);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [resendAt, setResendAt] = useState(0);
  async function send() {
    if (Date.now() < resendAt) throw new Error("Patientez une minute avant de demander un nouveau code.");
    verified.current = null;
    setResume(false);
    await callAuth(config, "otp", { email: email.trim().toLowerCase(), create_user: true });
    setSent(true);
    setCode("");
    setResendAt(Date.now() + 60_000);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      if (!sent) await send();
      else {
        if (!verified.current) {
          const otp = String(new FormData(event.currentTarget).get("otp") ?? "").trim();
          const data = await callAuth(config, "verify", { email: email.trim().toLowerCase(), token: otp, type: "email" });
          if (!data.access_token) throw new Error("Code invalide ou expiré. Demandez un nouveau code.");
          verified.current = { token: data.access_token, until: Date.now() + 120_000 };
          setCode("");
        }
        try {
          if (verified.current.until <= Date.now()) throw new SessionError("Validation expirée. Renvoyez un code.", 401);
          await openSession(verified.current.token, returnTo);
          verified.current = null;
        } catch (e) {
          if (e instanceof SessionError && e.status < 500 && e.status !== 429) {
            verified.current = null;
            setResume(false);
            throw e;
          }
          setResume(true);
          throw new Error(e instanceof SessionError ? e.message : "Connexion interrompue. Réessayez sans saisir de nouveau code.");
        }
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Connexion impossible."); }
    finally { setBusy(false); }
  }
  return <>
    <span className="access-label">Votre espace professionnel</span>
    <h1>{resume ? "Code validé" : sent ? "Entrez votre code" : "Votre e-mail suffit."}</h1>
    <p>{resume ? "Vous pouvez reprendre la connexion pendant deux minutes." : sent ? `Le code envoyé à ${email.trim()} est valable 10 minutes. Vérifiez aussi vos courriers indésirables.` : "Créez votre compte ou retrouvez votre organisation avec un code reçu par e-mail. Aucun mot de passe."}</p>
    <form onSubmit={submit} className="access-form">
      {resume ? null : !sent ? <label key="email">Adresse e-mail<input name="email" type="email" autoComplete="email" required maxLength={254} value={email} onChange={e => setEmail(e.target.value)} disabled={busy} /></label> :
        <label key="otp">Code à 6 chiffres
          <input
            autoFocus name="otp" type="text" inputMode="numeric"
            autoComplete="one-time-code" enterKeyHint="go" spellCheck={false}
            pattern="[0-9]{6}" minLength={6} maxLength={6} required
            value={code} disabled={busy}
            onChange={e => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            onPaste={e => {
              const digits = e.clipboardData.getData("text").replace(/[\s-]/g, "");
              if (/^\d{6}$/.test(digits)) {
                e.preventDefault();
                setCode(digits);
              }
            }}
          />
        </label>}
      {error && <p className="access-error" role="alert">{error}</p>}
      <button className="access-primary" disabled={busy}>{busy ? "Veuillez patienter…" : resume ? "Reprendre la connexion" : sent ? "Valider mon accès" : "Recevoir mon code"}</button>
    </form>
    {sent && <div><button className="access-link" disabled={busy} onClick={async () => { setBusy(true); setError(""); try { await send(); } catch(e) { setError(e instanceof Error ? e.message : "Envoi impossible."); } finally { setBusy(false); } }}>Renvoyer un code</button><button className="access-link" disabled={busy} onClick={() => { verified.current = null; setResume(false); setSent(false); setCode(""); setError(""); }}>Changer d’adresse e-mail</button></div>}
    <p>Première visite : 7 jours gratuits sans carte bancaire, puis 39 € TTC par mois. <a href="mailto:contact@studio-os.digital">Nous contacter</a>.</p>
  </>;
}
