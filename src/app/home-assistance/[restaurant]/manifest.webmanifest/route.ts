export async function GET(
  _req: Request,
  { params }: { params: Promise<{ restaurant: string }> },
) {
  const { restaurant } = await params;
  return Response.json(
    {
      name: "Home Assistance — Studio OS",
      short_name: "Home Assistance",
      lang: "fr",
      start_url: `/home-assistance/${encodeURIComponent(restaurant)}`,
      scope: `/home-assistance/${encodeURIComponent(restaurant)}`,
      display: "standalone",
      background_color: "#f4f7f2",
      theme_color: "#28594d",
      icons: [
        {
          src: "/icon.svg",
          sizes: "any",
          type: "image/svg+xml",
          purpose: "any",
        },
      ],
    },
    { headers: { "Content-Type": "application/manifest+json" } },
  );
}
