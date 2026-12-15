import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Database, DB } from "./types";
const migrations: [number, string][] = [
  [2, "002_catalog_promotions.sql"],
  [3, "003_floor_plan.sql"],
  [4, "004_commerce.sql"],
  [5, "005_platform.sql"],
  [6, "006_isolation.sql"],
  [7, "007_operations.sql"],
  [8, "008_loyalty_accounts.sql"],
  [9, "009_security.sql"],
  [10, "010_contracts.sql"],
  [11, "011_reconciliation.sql"],
  [12, "012_website_studio.sql"],
  [13, "013_operations_security.sql"],
  [14, "014_runtime_observability.sql"],
  [15, "015_security_references.sql"],
  [16, "016_security_worker_bootstrap.sql"],
  [17, "017_seo_primary_domain.sql"],
  [18, "018_seo_platform_sites.sql"],
  [19, "019_seo_automation.sql"],
  [20, "020_organization_plans.sql"],
  [21, "021_product_pages.sql"],
  [22, "022_rebrand_roles.sql"],
  [23, "023_referrals.sql"],
  [24, "024_referral_rewards.sql"],
  [26, "026_ai_credits.sql"],
  [27, "027_customer_engagement.sql"],
  [28, "028_floor_architect.sql"],
  [29, "029_customer_messages.sql"],
  [30, "030_supplier_catalog.sql"],
  [31, "031_qr_codes.sql"],
  [32, "032_qr_scan_staff.sql"],
  [33, "033_profile_appearance.sql"],
  [34, "034_appearance_mode.sql"],
  [35, "035_appearance_accessibility.sql"],
  [36, "036_finance_core.sql"],
  [37, "037_online_payments.sql"],
  [38, "038_supplier_invoices.sql"],
  [39, "039_bank_reconciliation.sql"],
  [40, "040_hr_payroll.sql"],
  [41, "041_sales_invoices.sql"],
  [42, "042_finance_alignment.sql"],
  [43, "043_addon_subscriptions.sql"],
  [44, "044_pilotage_preferences.sql"],
  [45, "045_addon_renewal.sql"],
  [46, "046_fin_counter_isolation.sql"],
  [47, "047_module_settings.sql"],
  [48, "048_offline_tenant_references.sql"],
  [49, "049_addon_store.sql"],
  [50, "050_module_activation.sql"],
  [51, "051_studio_credits.sql"],
  [52, "052_plan_addon_renewal_guard.sql"],
  [60, "060_tenant_hardening.sql"],
  [61, "061_worker_groups.sql"],
  [62, "062_media_processing.sql"],
  [70, "070_analytics_engine.sql"],
  [71, "071_addon_installations.sql"],
  [72, "072_estimation.sql"],
  [73, "073_paid_feature_addons.sql"],
  [74, "074_paid_feature_access.sql"],
  [75, "075_single_plan.sql"],
  [76, "076_three_day_trial.sql"],
  [77, "077_trade_tools.sql"],
  [78, "078_studio_onboarding.sql"],
  [79, "079_site_addons.sql"],
  [80, "080_santa_loader.sql"],
  [81, "081_tenant_indexes.sql"],
  [82, "082_festive_designs.sql"],
  [83, "083_christmas_loaders.sql"],
  [84, "084_christmas_site_decorations.sql"],
  [85, "085_site_backgrounds.sql"],
  [86, "086_space_nature_visuals.sql"],
  [90, "090_module_available.sql"],
  [91, "091_module_legacy_grants.sql"],
  [92, "092_module_legacy_grants_scope.sql"],
  [93, "093_pilotage_addons.sql"],
  [94, "094_pilotage_data.sql"],
  [100, "100_booking_without_floor.sql"],
  [101, "101_demo_addon_source.sql"],
  [102, "102_demo_crm_contacts_repair.sql"],
  [110, "110_plan_subscriptions.sql"],
  [111, "111_restore_function_grants.sql"],
  [112, "112_trial_card_required.sql"],
  [120, "120_seven_day_trial.sql"],
  [121, "121_modules_all_industries.sql"],
  [122, "122_pilotage_widgets_by_trade.sql"],
  [130, "130_repair_text_encoding.sql"],
  [131, "131_team_direct_member.sql"],
  [140, "140_operations_modules.sql"],
  [141, "141_crm_inbox.sql"],
  [142, "142_crm_campaign_drafts.sql"],
  [143, "143_crm_campaign_preparation.sql"],
  [144, "144_crm_campaign_delivery.sql"],
  [145, "145_customer_support.sql"],
  [146, "146_customer_support_history.sql"],
  [147, "147_crm_customer_context.sql"],
  [148, "148_crm_automations.sql"],
  [149, "149_crm_inquiry_assignment.sql"],
  [150, "150_module_display.sql"],
  [151, "151_services_products.sql"],
  [152, "152_site_section_packs.sql"],
  [153, "153_customer_follows.sql"],
  [160, "160_denied_access_journal.sql"],
  [171, "171_platform_billing.sql"],
  [172, "172_seo_platform_sites_addon.sql"],
  [173, "173_directory_opt_in.sql"],
  [174, "174_directory_module_available.sql"],
  [175, "175_super_admin_access.sql"],
  [176, "176_products_services_modules.sql"],
  [177, "177_two_factor_auth.sql"],
  [178, "178_two_factor_rls.sql"],
  [179, "179_home_assistance_industry.sql"],
  [180, "180_home_assistance_domain.sql"],
  [181, "181_home_operations_catalog.sql"],
  [182, "182_home_assistance_scheduling.sql"],
  [183, "183_home_worker_reports.sql"],
  [184, "184_home_customer_booking.sql"],
  [185, "185_merge_crm_checkout_followups.sql"],
  [186, "186_merge_services_products.sql"],
  [187, "187_merge_module_availability.sql"],
  [188, "188_home_tenant_indexes.sql"],
  [189, "185_thirty_day_trial.sql"],
  [190, "186_home_worker_portal.sql"],
  [191, "187_home_operations.sql"],
  [192, "188_home_booking.sql"],
  [193, "189_home_payments_notifications.sql"],
  [194, "190_home_customer_context.sql"],
  [195, "191_home_relative_invitations.sql"],
  [196, "192_home_engagement.sql"],
  [197, "193_home_support_context.sql"],
  [198, "194_home_loyalty_bridge.sql"],
  [199, "195_seven_day_trial.sql"],
  [210, "210_super_admin_console.sql"],
  [220, "220_platform_maintenance.sql"],
  [221, "221_organization_suspension.sql"],
  [222, "222_qr_scan_context.sql"],
];
/** Versions attendues (001_core compris) : sert à comparer avec schema_versions d'une base réelle. */
export const expectedMigrations: { version: number; file: string }[] = [
  { version: 1, file: "001_core.sql" },
  ...migrations.map(([version, file]) => ({ version, file })),
];
export type MigrationInventory = {
  applied: number[];
  missing: { version: number; file: string }[];
  unknown: number[];
};
/** Compare les versions enregistrées dans schema_versions avec celles que ce code attend. */
export function compareMigrations(applied: number[]): MigrationInventory {
  const known = new Set(expectedMigrations.map((m) => m.version));
  const done = new Set(applied);
  return {
    applied: [...applied].sort((a, b) => a - b),
    missing: expectedMigrations.filter((m) => !done.has(m.version)),
    unknown: applied.filter((v) => !known.has(v)).sort((a, b) => a - b),
  };
}
/** Applies every additive migration not yet recorded, inside the caller's transaction. */
export async function applyMigrations(tx: DB) {
  for (const [version, file] of migrations) {
    const { rows } = await tx.query<{ version: number }>(
      "SELECT version FROM schema_versions WHERE version=$1",
      [version],
    );
    if (!rows.length)
      await tx.exec(
        await readFile(
          path.join(process.cwd(), "database/migrations", file),
          "utf8",
        ),
      );
  }
}
/** Additive migrations also run against an already-open development singleton. */
export async function migrate(db: Database) {
  await db.transaction(applyMigrations);
}
