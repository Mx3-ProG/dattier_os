/** Preserve the original trial deadline; subscribing never restarts it. */
export function subscriptionTrial(context: {
  stripe_subscription: string | null; status: string; paid_plan: number; trial_ends_at: string | null;
}, now = Date.now()) {
  const end = context.trial_ends_at ? Math.floor(Date.parse(context.trial_ends_at) / 1000) : NaN;
  if (!context.stripe_subscription && !context.paid_plan && ["none", "pending"].includes(context.status) &&
      end > Math.floor(now / 1000) && end < Math.floor(now / 1000) + 172800)
    throw new Error("Votre essai est encore gratuit. Activez Stripe à son terme pour éviter un prélèvement anticipé, ou contactez-nous.");
  // Stripe requires trial_end to be at least 48 hours ahead.
  if (!context.stripe_subscription && !context.paid_plan &&
      ["none", "pending"].includes(context.status) && end >= Math.floor(now / 1000) + 172800)
    return { trial_end: end, trial_settings: { end_behavior: { missing_payment_method: "cancel" as const } } };
  return {};
}
export function validateCapacity(current: number, requested: number) {
  if (!Number.isInteger(requested) || requested <= current || requested > 100)
    throw new Error("Choisissez un nombre de places supérieur à votre capacité actuelle (maximum 100).");
  return requested;
}
