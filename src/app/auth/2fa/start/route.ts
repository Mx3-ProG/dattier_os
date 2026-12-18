export async function POST() {
  return Response.json({ error: "Demandez un code par e-mail sur /connexion." }, { status: 410 });
}
