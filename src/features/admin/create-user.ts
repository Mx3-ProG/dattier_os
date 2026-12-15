import { z } from "zod";
import type { DB } from "@/infrastructure/database/db";
import { getDb } from "@/infrastructure/database/db";
import { withDatabaseContext } from "@/infrastructure/database/context";
import type { Actor } from "@/infrastructure/auth/session";
import { identityProfileId } from "@/infrastructure/auth/oidc";
import { supabaseAdminCreateUser, supabaseIssuer } from "@/infrastructure/auth/supabase";
import { passwordProblem } from "@/infrastructure/auth/password-policy";
import { breachedPasswordProblem } from "@/infrastructure/auth/breached-password";
import { quickEmailCheck } from "@/infrastructure/auth/disposable-email";
import { assertSuperAdmin } from "./service";

/* Console Super Admin : création d'un compte e-mail + mot de passe.
   Le compte est créé confirmé dans Supabase Auth ; la personne se connecte
   ensuite depuis /connexion comme n'importe quel utilisateur. */

export const createUserSchema = z.object({
  type: z.literal("createUser"),
  email: z.string().trim().min(3).max(150),
  password: z.string().min(1).max(200),
  name: z.string().trim().max(100).optional(),
});

export async function createPlatformUser(
  db: DB,
  user: Actor,
  input: z.infer<typeof createUserSchema>,
) {
  await assertSuperAdmin(db, user);
  const verdict = quickEmailCheck(input.email);
  if (!verdict.ok) throw new Error(verdict.reason);
  const email = verdict.email.toLowerCase();
  const weak = passwordProblem(input.password, email);
  if (weak) throw new Error(weak);
  const breached = await breachedPasswordProblem(input.password);
  if (breached) throw new Error(breached);
  const name = input.name || email.split("@")[0] || "Utilisateur";

  const sub = await supabaseAdminCreateUser({ email, password: input.password, name });

  // Profil créé tout de suite pour qu'il apparaisse dans la liste ; la première
  // connexion retombe sur le même identifiant. Un échec ici n'empêche pas la connexion.
  const id = identityProfileId(supabaseIssuer(), sub);
  await withDatabaseContext({ userId: id }, async () => {
    await (await getDb()).query("SELECT app.ensure_profile($1,$2,$3)", [id, name, email]);
  }).catch((error) =>
    console.error("[admin] Profil non pré-créé", error instanceof Error ? error.message : error),
  );

  return { ok: true, message: `Compte ${email} créé : la personne peut se connecter avec cet e-mail.` };
}
