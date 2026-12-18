/**
 * Supabase Auth as the hosted identity provider (Vercel production).
 *
 * The browser talks to Supabase Auth directly (sign-in, sign-up, password
 * recovery), so Supabase applies its rate limits per real visitor. The server
 * never trusts the browser: it re-reads the user from Supabase with the access
 * token, requires a confirmed e-mail, then opens the usual signed app session.
 */
const trimSlash = (value: string) => value.replace(/\/+$/, "");

export function supabaseUrl() {
  const raw =
    process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  if (!raw) return "";
  const url = new URL(raw);
  if (url.protocol !== "https:" && process.env.OIDC_ALLOW_HTTP !== "true")
    throw new Error("Supabase exige HTTPS.");
  return trimSlash(url.origin);
}

export function supabasePublishableKey() {
  return (
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ""
  );
}

export function supabaseConfigured() {
  try {
    return !!supabaseUrl() && !!supabasePublishableKey();
  } catch {
    return false;
  }
}

/** Values the browser needs; the publishable key is public by design. */
export function supabasePublicConfig() {
  return supabaseConfigured()
    ? { url: supabaseUrl(), key: supabasePublishableKey() }
    : null;
}

export const supabaseIssuer = () => `${supabaseUrl()}/auth/v1`;

type SupabaseUser = {
  id?: string;
  email?: string;
  email_confirmed_at?: string | null;
  user_metadata?: Record<string, unknown>;
};

/** Authoritative check of an access token against Supabase Auth. */
export async function supabaseUser(accessToken: string) {
  if (!supabaseConfigured()) throw new Error("Identité non configurée.");
  if (!/^[A-Za-z0-9._-]{20,4096}$/.test(accessToken))
    throw new Error("Connexion refusée.");
  const response = await fetch(`${supabaseIssuer()}/user`, {
    headers: {
      apikey: supabasePublishableKey(),
      Authorization: `Bearer ${accessToken}`,
    },
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (response.status === 401 || response.status === 403)
    throw new Error("Connexion refusée.");
  if (!response.ok) throw new Error("Service identité indisponible.");
  const user = (await response.json()) as SupabaseUser;
  if (!user.id || !user.email) throw new Error("Connexion refusée.");
  if (!user.email_confirmed_at)
    throw new Error("Confirmez votre adresse e-mail avant de vous connecter.");
  // Supabase has validated this exact JWT via /user above.
  const payload = accessToken.split(".")[1];
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  if (claims.sub !== user.id || !Array.isArray(claims.amr) ||
      !claims.amr.some((entry: { method?: string }) => entry?.method === "otp"))
    throw new Error("Connexion refusée. Demandez un code par e-mail.");
  const meta = user.user_metadata ?? {};
  const name = String(
    meta.name || meta.full_name || user.email.split("@")[0] || "Utilisateur",
  );
  return { sub: user.id, email: user.email, name };
}

/**
 * Server-only secret key (sb_secret_… or the legacy service_role JWT).
 * Never exposed to the browser: it bypasses every Supabase Auth rule.
 */
export function supabaseSecretKey() {
  return (
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ""
  );
}

/**
 * Creates an e-mail account, already confirmed, through the
 * Supabase Auth admin API. Returns the Supabase user id (the OIDC "sub").
 */
export async function supabaseAdminCreateUser(input: {
  email: string;
  name: string;
}) {
  if (!supabaseConfigured())
    throw new Error("Supabase Auth n’est pas configuré sur ce serveur.");
  const key = supabaseSecretKey();
  if (!key)
    throw new Error(
      "Clé secrète Supabase absente : renseignez SUPABASE_SECRET_KEY côté serveur.",
    );
  const headers: Record<string, string> = {
    apikey: key,
    "Content-Type": "application/json",
  };
  // Legacy service_role keys are JWTs and go in Authorization too; new sb_secret_ keys must not.
  if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`;
  const response = await fetch(`${supabaseIssuer()}/admin/users`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      email: input.email,
      email_confirm: true,
      user_metadata: { name: input.name },
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await response.json().catch(() => ({}))) as {
    id?: string;
    error_code?: string;
    code?: string | number;
    msg?: string;
    message?: string;
  };
  if (!response.ok) {
    const code = String(data.error_code || data.code || "");
    if (code === "email_exists" || (response.status === 422 && /already/i.test(String(data.msg || data.message))))
      throw new Error("Un compte existe déjà avec cette adresse e-mail.");
    if (code === "weak_password")
      throw new Error("Mot de passe refusé par Supabase : trop faible.");
    if (response.status === 401 || response.status === 403)
      throw new Error("Clé secrète Supabase refusée : vérifiez SUPABASE_SECRET_KEY.");
    throw new Error(
      `Création du compte impossible (${response.status}${code ? ` · ${code}` : ""}).`,
    );
  }
  if (!data.id) throw new Error("Réponse Supabase inattendue.");
  return data.id;
}
