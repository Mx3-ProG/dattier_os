import { restaurantPlan } from "@/features/platform/entitlements";
import { productPath } from "@/domain/shared/product-pages";
import type { Metadata } from "next";
import { cache } from "react";
import { headers } from "next/headers";
import { notFound, permanentRedirect, redirect } from "next/navigation";
import { getDb, demoEnabled, one } from "@/infrastructure/database/db";
import { withDatabaseContext } from "@/infrastructure/database/context";
import { actor } from "@/infrastructure/auth/session";
import { NONCE_HEADER } from "@/lib/security/csp";
import { website } from "@/features/cms/service";
import type { SiteConfig } from "@/features/cms/schema";
import { plain } from "@/features/cms/text";
import { commerce } from "@/features/commerce/service";
import { publicOffers } from "@/features/offers/service";
import { seoFacts, platformUrl } from "@/features/seo/server";
import { siteUrls, pageUrl, absoluteMedia } from "@/features/seo/urls";
import { buildJsonLd, serializeJsonLd } from "@/features/seo/jsonld";
import { findRedirect, siteLocale } from "@/features/seo/locale";
import { effectiveTitle, effectiveDescription } from "@/features/seo/meta";
import { DonutStore } from "@/components/cms-site/store";
import { TenantSiteProvider } from "@/components/cms-site/context";
import type { Industry } from "@/core/tenant/business";
import { indexable as isIndexable } from "@/domain/seo/indexability";
import { AudienceBeacon } from "@/components/cms-site/audience-beacon";
import { SiteLoaderSync } from "@/components/cms-site/site-loader";
import { effectiveSiteLoader } from "@/features/cms/site-addons";
import { isAudienceMode } from "@/features/analytics/consent";
import "@/app/donuts.css";
import "@/app/site-sections.css";
import "@/app/customer-account.css";
export const dynamic = "force-dynamic";
type Props = {
  params: Promise<{ restaurant: string; page?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};
import { getSiteCache, setSiteCache } from "@/infrastructure/cache/site-cache";

/** Memoised per request: metadata and page share a single database round. */
const loadSite = cache(
  async (restaurant: string, raw: string, mode: string, host: string) => {
    const preview = mode === "draft" || /^version:[a-f0-9-]{36}$/.test(mode);
    const cacheable = !preview && mode === "" && !demoEnabled();
    const user = preview ? await actor().catch(() => null) : null;
    if (preview && !user) notFound();
    return withDatabaseContext(
      { restaurantId: restaurant, public: !preview, userId: user?.id },
      async () =>
        (await getDb()).transaction(async (db) => {
          await db.exec("SET LOCAL ROLE atacuisine_app");
          const { industry } = await one<{ industry: Industry }>(db, "SELECT id,industry FROM restaurants WHERE id=$1", [restaurant]);
          const plan = await restaurantPlan(db, restaurant);
          const { websiteInstalled, shopInstalled } = await one<{ websiteInstalled: boolean; shopInstalled: boolean }>(
            db,
            'SELECT app.addon_installed($1,\'website\') AS "websiteInstalled", app.addon_installed($1,\'online-orders\') AS "shopInstalled"',
            [restaurant],
          );
          if (
            plan < 39 || !websiteInstalled ||
            ((!shopInstalled || plan < 39) && ["commander", "checkout", "panier"].includes(raw))
          )
            notFound();
          const statusRow = await one<{ archived_at: string | null; org_status: string | null }>(
            db,
            "SELECT r.archived_at, b.status AS org_status FROM restaurants r LEFT JOIN LATERAL app.plan_billing_context(r.organization_id) b ON true WHERE r.id=$1",
            [restaurant],
          );
          if (statusRow.archived_at || statusRow.org_status === "suspended") notFound();
          const cms = website(restaurant);
          if (preview) await cms.siteScope(db, user!);
          else if (!(await cms.isOnline(db))) notFound();
          if (cacheable) {
            const cached = getSiteCache(restaurant, host, raw, demoEnabled());
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            if (cached) return cached as any;
          }

          const config = preview
            ? mode === "draft"
              ? await cms.getDraftConfig(db)
              : await cms.getVersionConfig(db, mode.slice(8))
            : await cms.getPublishedConfig(db);
          const estimationEnabled = (await one<{ enabled: boolean }>(db,
            "SELECT app.estimation_public($1) IS NOT NULL AS enabled", [restaurant])).enabled;
          const crmContactEnabled = (await one<{ enabled: boolean }>(db,
            "SELECT app.addon_installed($1,'pipeline-crm') AS enabled", [restaurant])).enabled;
          const route = raw === "account" ? "compte" : raw;
          const isProduct = /^produits\/[^/]+$/.test(route);
          const isCollectionVehicle = /^vehicules\/[a-z0-9-]{3,60}$/.test(route) && config.theme.presentation?.layout === "collection";
          if (isCollectionVehicle && !config.collectionVehicles?.some((vehicle: NonNullable<SiteConfig["collectionVehicles"]>[number]) => vehicle.id === route.slice("vehicules/".length))) notFound();
          const key = isProduct || isCollectionVehicle ? "carte" : route || "home";
          const facts = await seoFacts(db, restaurant);
          const urls = siteUrls({
            restaurant,
            platformUrl: platformUrl(`http://${host || "127.0.0.1:3000"}`),
            primaryHost: facts.primaryHost,
            requestHost: host,
            demo: demoEnabled(),
          });
          if (
            !config.pages[key] ||
            (!preview &&
              config.pages[key].kind === "custom" &&
              !config.pages[key].visible)
          ) {
            // Former address of a renamed or removed page: one configured hop.
            const target = preview ? null : findRedirect(config, raw);
            if (target)
              return {
                redirect: target.to.startsWith("/")
                  ? urls.servedBase + target.to
                  : target.to,
                permanent: target.permanent,
              } as const;
            notFound();
          }
          // Public catalogue rendered server-side so menus and prices are in the HTML.
          const catalog = await commerce(restaurant)
            .catalog(db)
            .catch(() => null);
          const product = isProduct
            ? catalog?.products.find(
                (p) => p.id === route.slice("produits/".length),
              )
            : undefined;
          if (isProduct && !product) notFound();
          if (isProduct && config.theme.presentation?.layout === "collection") notFound();
          const result = {
            product,
            siteAddons: await cms.siteAddons(db),
            offers: await publicOffers(db, restaurant),
            redirect: null,
            shopEnabled: plan >= 39 && shopInstalled,
            archived: !!statusRow.archived_at,
            suspended: statusRow.org_status === "suspended",
            websiteInstalled,
            estimationEnabled,
            crmContactEnabled,
            restaurant,
            industry,
            route,
            key,
            config,
            catalog,
            context: await cms.placeholderContext(db, config),
            preview,
            urls,
            publishedAt: facts.publishedAt,
            // Le collecteur n’existe sur la page que si l’établissement l’a activé.
            audience: preview
              ? null
              : (
                  await db.query<{ mode: string | null }>(
                    "SELECT app.analytics_public_config($1) AS mode",
                    [restaurant],
                  )
                ).rows[0]?.mode ?? null,
          };
          if (cacheable) {
            setSiteCache(restaurant, host, raw, demoEnabled(), result);
          }
          return result;
        }),
    );
  },
);
async function load(props: Props) {
  const { restaurant, page } = await props.params,
    query = await props.searchParams;
  const mode = typeof query.cms === "string" ? query.cms : "";
  const host = (await headers()).get("host") || "";
  const data = await loadSite(restaurant, page?.join("/") || "", mode, host);
  if (data.redirect !== null) {
    if (data.permanent) permanentRedirect(data.redirect);
    redirect(data.redirect);
  }
  return data;
}
export async function generateMetadata(props: Props): Promise<Metadata> {
  const { config, context, key, preview, urls, product, websiteInstalled, archived, suspended } = await load(props),
    page = config.pages[key];
  const { page: routeParts } = await props.params;
  const vehicleId = routeParts?.length === 2 && routeParts[0] === "vehicules" ? routeParts[1] : "";
  const vehicle = config.theme.presentation?.layout === "collection" ? config.collectionVehicles?.find((item: NonNullable<SiteConfig["collectionVehicles"]>[number]) => item.id === vehicleId) : undefined;
  const title = product
    ? product.seo_title || `${product.name} · ${context.name}`
    : vehicle ? `${vehicle.brand} ${vehicle.model} · ${context.name}`
    : effectiveTitle(config, key, context);
  const description = product
    ? product.seo_description ||
      product.description.slice(0, 200) ||
      `Découvrez ${product.name} à la carte de ${context.name}.`
    : vehicle ? vehicle.description.slice(0, 170)
    : effectiveDescription(config, key, context);
  const origin = new URL(urls.canonicalBase).origin;
  const image = absoluteMedia(
    origin,
    product?.images[0] ||
      vehicle?.images[0]?.src ||
      page.seo.ogImage ||
      config.seo.ogImage ||
      config.branding.logo.src,
  );
  const canonical = product
    ? urls.canonicalBase + productPath(product.id)
    : vehicle ? `${urls.canonicalBase}/vehicules/${vehicle.id}`
    : pageUrl(urls.canonicalBase, key);
  const locale = siteLocale(config);
  const indexable = isIndexable({
    demo: demoEnabled(),
    preview,
    mirror: urls.canonicalBase !== urls.servedBase,
    addonInstalled: websiteInstalled,
    archived: !!archived,
    suspended: !!suspended,
    siteNoIndex: config.seo.noIndex !== false,
    pageNoIndex: !!page.seo.noIndex,
    pageVisible: page.visible,
    pageKind: page.kind,
    productPage: !!product,
    productVisible: product ? page.visible : undefined,
  });
  return {
    metadataBase: new URL(origin),
    alternates: { canonical },
    title,
    description,
    robots: { index: indexable, follow: !demoEnabled() && !preview },
    openGraph: {
      type: "website",
      url: canonical,
      ...(locale.ogLocale ? { locale: locale.ogLocale } : {}),
      title,
      description,
      siteName: plain(config.seo.shareName, context),
      ...(image ? { images: [image] } : {}),
    },
    twitter: {
      card:
        page.seo.ogImage || config.seo.ogImage
          ? "summary_large_image"
          : "summary",
      title,
      description,
      ...(image ? { images: [image] } : {}),
    },
    ...(config.seo.favicon ? { icons: { icon: config.seo.favicon } } : {}),
  };
}
export default async function Page(props: Props) {
  const data = await load(props);
  const { categorie } = await props.searchParams;
  const category =
    data.route === "carte" &&
    typeof categorie === "string" &&
    data.catalog?.settings.categories.includes(categorie)
      ? categorie
      : "Tout";
  const jsonLd =
    data.preview || data.product || data.config.theme.presentation?.layout === "collection"
      ? null
      : buildJsonLd({
          pageKey: data.key,
          config: data.config,
          context: data.context,
          canonicalBase: data.urls.canonicalBase,
          settings: data.catalog?.settings ?? null,
          products: data.catalog?.products ?? [],
          dateModified: data.publishedAt,
        });
  // <html lang> is set by the root layout from the same setting (see src/app/layout.tsx).
  return (
    <TenantSiteProvider
      restaurant={data.restaurant}
      industry={data.industry}
      demo={demoEnabled()}
      shopEnabled={data.shopEnabled}
      nonce={(await headers()).get(NONCE_HEADER) ?? undefined}
      preview={data.preview}
      platformOrigin={demoEnabled() ? "" : process.env.APP_URL || ""}
      audience={isAudienceMode(data.audience) ? data.audience : null}
    >
      {isAudienceMode(data.audience) && <AudienceBeacon />}
      {!data.preview && (
        <SiteLoaderSync
          renderer={effectiveSiteLoader(data.config.branding.loader, data.siteAddons.loadingScreens)}
          primary={data.config.theme.colors.primary}
          name={data.config.branding.publicName || data.context.name || ""}
        />
      )}
      {jsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
        />
      )}
      <DonutStore
        key={category}
        initialCategory={category}
        route={data.route}
        config={data.config}
        context={data.context}
        preview={data.preview}
        initialData={data.catalog}
        detailProduct={data.product}
        updatedAt={data.publishedAt}
        estimationEnabled={data.estimationEnabled}
        crmContactEnabled={data.crmContactEnabled}
        siteAddons={data.siteAddons}
        offers={data.offers}
      />
    </TenantSiteProvider>
  );
}
