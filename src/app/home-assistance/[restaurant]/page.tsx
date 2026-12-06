import { actor } from "@/infrastructure/auth/session";
import { redirect } from "next/navigation";
import { homePortal } from "@/features/home-assistance/public";
import { HomePortalView } from "@/components/home-assistance/portal-view";
export const dynamic = "force-dynamic";
export default async function HomeAssistancePortal({
  params,
}: {
  params: Promise<{ restaurant: string }>;
}) {
  const { restaurant } = await params;
  if (!(await actor().catch(() => null)))
    redirect(
      `/connexion?returnTo=${encodeURIComponent(`/home-assistance/${restaurant}`)}`,
    );
  const data = await homePortal(restaurant);
  return (
    <HomePortalView
      restaurant={restaurant}
      data={data as Parameters<typeof HomePortalView>[0]["data"]}
    />
  );
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ restaurant: string }>;
}) {
  const { restaurant } = await params;
  return {
    title: "Mon espace Home Assistance",
    manifest: `/home-assistance/${encodeURIComponent(restaurant)}/manifest.webmanifest`,
    robots: { index: false, follow: false },
  };
}
