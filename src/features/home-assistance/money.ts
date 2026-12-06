/**
 * Money helpers. All amounts are integer cents. Rounding is "half away from zero",
 * computed with BigInt so results are exact and deterministic.
 */
export type Cents = number;

export function assertCents(
  value: number,
  label = "amount",
): asserts value is Cents {
  if (!Number.isSafeInteger(value))
    throw new Error(`${label} must be an integer number of cents`);
}

/** round(a * b / c), half away from zero, exact. */
export function mulDivRound(a: number, b: number, c: number): number {
  if (c === 0) throw new Error("division by zero");
  const A = BigInt(a),
    B = BigInt(b),
    C = BigInt(c);
  const num = A * B;
  const sign = num < 0n !== C < 0n ? -1n : 1n;
  const absNum = num < 0n ? -num : num;
  const absC = C < 0n ? -C : C;
  const q = absNum / absC;
  const r = absNum % absC;
  const rounded = r * 2n >= absC ? q + 1n : q;
  return Number(sign * rounded);
}

/** Apply basis points (1 bp = 0.01 %) to an amount. 1000 bps = 10 %. */
export function applyBps(amount: Cents, bps: number): Cents {
  return mulDivRound(amount, bps, 10_000);
}

/** Split an amount in proportion to weights, guaranteeing the parts sum to the amount. */
export function allocate(amount: Cents, weights: number[]): Cents[] {
  const total = weights.reduce((s, w) => s + w, 0);
  if (total <= 0) return weights.map(() => 0);
  const parts = weights.map((w) => Math.floor((amount * w) / total));
  let rest = amount - parts.reduce((s, p) => s + p, 0);
  for (let i = 0; rest > 0; i = (i + 1) % parts.length, rest--) parts[i]! += 1;
  return parts;
}

export function formatMoney(
  cents: Cents,
  locale: string,
  currency = "EUR",
): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(
    cents / 100,
  );
}

/** Parse a user-entered amount like "12,50" or "12.5" into cents. Returns null if invalid. */
export function parseMoneyInput(input: string): Cents | null {
  const s = input.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return null;
  const [int, dec = ""] = s.split(".");
  return Number(int) * 100 + Number(dec.padEnd(2, "0"));
}
