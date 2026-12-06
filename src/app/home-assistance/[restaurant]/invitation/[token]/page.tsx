import { actor } from "@/infrastructure/auth/session";
import { redirect } from "next/navigation";
import { HomeInvitation } from "@/components/home-assistance/invitation";
export const dynamic = "force-dynamic";
export default async function Page({
  params,
}: {
  params: Promise<{ restaurant: string; token: string }>;
}) {
  const { restaurant, token } = await params;
  const path = `/home-assistance/${encodeURIComponent(restaurant)}/invitation/${encodeURIComponent(token)}`;
  if (!(await actor().catch(() => null)))
    redirect(`/connexion?returnTo=${encodeURIComponent(path)}`);
  return <HomeInvitation restaurant={restaurant} token={token} />;
}
