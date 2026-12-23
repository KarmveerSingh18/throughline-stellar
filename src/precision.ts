/**
 * Exact integer-arithmetic helpers for Stellar assets (no floating-point math).
 * Classic Stellar assets use 7 decimal places (1 unit = 10_000_000 stroops).
 */
export const STELLAR_DECIMALS = 7;

export function parseAssetAmount(value: string, decimals: number = STELLAR_DECIMALS): bigint {
  const trimmed = value.trim();
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error(`Invalid decimal amount string: "${value}"`);
  }
  const negative = trimmed.startsWith('-');
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [intPart, fracPart = ''] = unsigned.split('.');

  if (fracPart.length > decimals) {
    throw new Error(
      `Amount "${value}" exceeds supported precision of ${decimals} decimal places`
    );
  }

  const paddedFrac = fracPart.padEnd(decimals, '0');
  const combined = BigInt(intPart + paddedFrac);
  return negative ? -combined : combined;
}

export function formatAssetAmount(stroops: bigint, decimals: number = STELLAR_DECIMALS): string {
  const negative = stroops < 0n;
  const abs = negative ? -stroops : stroops;
  const factor = 10n ** BigInt(decimals);
  const whole = abs / factor;
  const frac = (abs % factor).toString().padStart(decimals, '0');
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

/**
 * Exact pro-rata floor division: floor(totalAmount * partShares / totalShares).
 * Returns quotient as bigint; caller must explicitly account for any remainder dust.
 */
export function proRataFloor(totalAmount: bigint, partShares: bigint, totalShares: bigint): bigint {
  if (totalShares <= 0n) {
    throw new Error(`totalShares must be > 0, got ${totalShares}`);
  }
  if (partShares < 0n || totalAmount < 0n) {
    throw new Error('Negative amounts or shares are not allowed in proRataFloor');
  }
  return (totalAmount * partShares) / totalShares;
}

/**
 * Multiply a scaled integer (e.g., Blend bToken balance) by a fixed-point rate
 * (e.g., Blend b_rate scaled by 1e12) using exact integer floor division.
 */
export function mulScaledFloor(amount: bigint, rate: bigint, rateScale: bigint): bigint {
  if (rateScale <= 0n) {
    throw new Error(`rateScale must be > 0, got ${rateScale}`);
  }
  return (amount * rate) / rateScale;
}
