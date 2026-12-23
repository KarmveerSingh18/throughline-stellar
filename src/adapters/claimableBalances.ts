import { fetchJsonWithRetry, UpstreamHttpError, type FetchRetryOptions } from '../core/http.js';
import { validateAssetRef } from '../core/validation.js';
import { parseAssetAmount } from '../precision.js';
import type { AdapterResult, AssetRef, OwnershipEntry, UnresolvedEntry } from '../types.js';

export interface ClaimableBalancesOptions {
  horizonUrl: string;
  asset: AssetRef;
  pageLimit?: number;
  maxPages?: number;
  expectedClaimableTotal?: bigint;
  httpOptions?: FetchRetryOptions;
}

export interface HorizonClaimant {
  destination: string;
  predicate: Record<string, unknown>;
}

export interface HorizonClaimableBalanceRecord {
  id: string;
  asset: string;
  amount: string;
  sponsor?: string;
  last_modified_ledger: number;
  claimants: HorizonClaimant[];
}

interface HorizonClaimableBalancesResponse {
  _links: { next?: { href: string } };
  _embedded: { records: HorizonClaimableBalanceRecord[] };
}

export function isUnconditionalPredicate(predicate: Record<string, unknown>): boolean {
  return predicate.unconditional === true;
}

/**
 * Pure normalization function so unit tests can exercise multi-claimant and
 * conditional predicate rules deterministically without network access.
 */
export function normalizeClaimableBalances(
  asset: AssetRef,
  records: HorizonClaimableBalanceRecord[]
): { attributed: OwnershipEntry[]; unresolved: UnresolvedEntry[]; discoveredTotal: bigint } {
  const attributed: OwnershipEntry[] = [];
  const unresolved: UnresolvedEntry[] = [];
  let discoveredTotal = 0n;

  for (const cb of records) {
    const amount = parseAssetAmount(cb.amount, asset.decimals);
    if (amount === 0n) continue;
    discoveredTotal += amount;

    if (cb.claimants.length === 1 && isUnconditionalPredicate(cb.claimants[0].predicate)) {
      attributed.push({
        id: `cb:${asset.canonical}:${cb.id}`,
        owner: cb.claimants[0].destination,
        amount,
        category: 'claimable_balance',
        sourceId: cb.id,
        attributed: true,
        metadata: {
          unclaimed: true,
          predicate: 'unconditional',
          lastModifiedLedger: cb.last_modified_ledger,
          ...(cb.sponsor ? { sponsor: cb.sponsor } : {}),
        },
      });
    } else if (cb.claimants.length > 1) {
      unresolved.push({
        id: `cb_unresolved:${asset.canonical}:${cb.id}`,
        amount,
        reason: 'claimable_balance_multiple_claimants',
        sourceId: cb.id,
        candidates: cb.claimants.map((c) => c.destination),
        detail: `Claimable balance has ${cb.claimants.length} claimants (first-come, first-served); cannot be uniquely attributed or split without double-counting.`,
      });
    } else {
      unresolved.push({
        id: `cb_unresolved:${asset.canonical}:${cb.id}`,
        amount,
        reason: 'claimable_balance_conditional_predicate',
        sourceId: cb.id,
        candidates: cb.claimants.map((c) => c.destination),
        detail: `Single claimant predicate is conditional (${JSON.stringify(cb.claimants[0]?.predicate ?? {})}); kept unresolved until evaluated/claimed.`,
      });
    }
  }

  return { attributed, unresolved, discoveredTotal };
}

export async function fetchClaimableBalances(
  options: ClaimableBalancesOptions
): Promise<AdapterResult> {
  const {
    horizonUrl,
    asset,
    pageLimit = 200,
    maxPages = 10,
    expectedClaimableTotal,
    httpOptions = {},
  } = options;
  validateAssetRef(asset);

  const baseUrl = horizonUrl.replace(/\/$/, '');
  let nextUrl: string | undefined =
    `${baseUrl}/claimable_balances?asset=${encodeURIComponent(asset.canonical)}&limit=${pageLimit}&order=asc`;

  const allRecords: HorizonClaimableBalanceRecord[] = [];
  const warnings: string[] = [];
  let pagesFetched = 0;
  let truncated = false;
  let lastModifiedLedgerMax = 0;

  while (nextUrl && pagesFetched < maxPages) {
    let body: HorizonClaimableBalancesResponse;
    try {
      const result = await fetchJsonWithRetry<HorizonClaimableBalancesResponse>(
        nextUrl,
        httpOptions
      );
      body = result.data;
    } catch (err) {
      if (err instanceof UpstreamHttpError && err.code === 'UPSTREAM_RATE_LIMITED') {
        warnings.push(`Horizon rate limit (429) hit on claimable balances page ${pagesFetched + 1}`);
        truncated = true;
        break;
      }
      throw err;
    }

    const records = body._embedded?.records ?? [];
    pagesFetched += 1;

    for (const r of records) {
      allRecords.push(r);
      if (r.last_modified_ledger > lastModifiedLedgerMax) {
        lastModifiedLedgerMax = r.last_modified_ledger;
      }
    }

    if (records.length < pageLimit || !body._links?.next?.href) {
      nextUrl = undefined;
    } else {
      nextUrl = body._links.next.href;
    }
  }

  if (nextUrl) {
    truncated = true;
    warnings.push(`Claimable balances truncated after ${pagesFetched} pages (maxPages=${maxPages}).`);
  }

  const { attributed, unresolved, discoveredTotal } = normalizeClaimableBalances(asset, allRecords);

  if (expectedClaimableTotal !== undefined && discoveredTotal !== expectedClaimableTotal) {
    const gap = expectedClaimableTotal - discoveredTotal;
    if (gap > 0n) {
      unresolved.push({
        id: `cb_truncated:${asset.canonical}`,
        amount: gap,
        reason: truncated ? 'claimable_balance_truncated' : 'supply_gap',
        sourceId: 'horizon:/claimable_balances',
        detail: `Discovered ${discoveredTotal} stroops in claimable balances; ${gap} stroops unaccounted.`,
      });
    } else {
      warnings.push(
        `Claimable balance sum (${discoveredTotal}) exceeded /assets snapshot (${expectedClaimableTotal}) by ${-gap} stroops.`
      );
    }
  }

  return {
    adapterName: 'claimable_balances_horizon',
    status: truncated ? 'partial' : 'ok',
    ledger: lastModifiedLedgerMax || undefined,
    attributed,
    unresolved,
    warnings,
    metadata: {
      pagesFetched,
      totalRecords: allRecords.length,
      attributedCount: attributed.length,
      unresolvedCount: unresolved.length,
      discoveredTotal: discoveredTotal.toString(),
      truncated,
    },
  };
}
