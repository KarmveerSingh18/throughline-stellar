import { fetchJsonWithRetry, UpstreamHttpError, type FetchRetryOptions } from '../core/http.js';
import { validateAssetRef } from '../core/validation.js';
import { parseAssetAmount } from '../precision.js';
import type { AdapterResult, AssetRef, OwnershipEntry } from '../types.js';

export interface DirectHoldersOptions {
  horizonUrl: string;
  asset: AssetRef;
  pageLimit?: number;
  maxPages?: number;
  /** Expected sum of classic trustline balances (from Horizon /assets) to flag truncation/drift */
  expectedTrustlineTotal?: bigint;
  httpOptions?: FetchRetryOptions;
}

interface HorizonAccountBalance {
  balance: string;
  asset_type: string;
  asset_code?: string;
  asset_issuer?: string;
}

interface HorizonAccountRecord {
  id: string;
  paging_token: string;
  last_modified_ledger: number;
  balances: HorizonAccountBalance[];
}

interface HorizonAccountsResponse {
  _links: { next?: { href: string } };
  _embedded: { records: HorizonAccountRecord[] };
}

export async function fetchDirectHolders(options: DirectHoldersOptions): Promise<AdapterResult> {
  const {
    horizonUrl,
    asset,
    pageLimit = 200,
    maxPages = 20,
    expectedTrustlineTotal,
    httpOptions = {},
  } = options;
  validateAssetRef(asset);

  const attributed: OwnershipEntry[] = [];
  const unresolved: AdapterResult['unresolved'] = [];
  const warnings: string[] = [];

  const baseUrl = horizonUrl.replace(/\/$/, '');
  let nextUrl: string | undefined =
    `${baseUrl}/accounts?asset=${encodeURIComponent(asset.canonical)}&limit=${pageLimit}&order=asc`;

  let pagesFetched = 0;
  let lastModifiedLedgerMax = 0;
  let truncated = false;
  let rateLimitHeaders: Record<string, string | null> = {};
  let discoveredTotal = 0n;

  while (nextUrl && pagesFetched < maxPages) {
    let body: HorizonAccountsResponse;
    let headers: Headers;
    try {
      const result = await fetchJsonWithRetry<HorizonAccountsResponse>(nextUrl, httpOptions);
      body = result.data;
      headers = result.headers;
    } catch (err) {
      if (err instanceof UpstreamHttpError && err.code === 'UPSTREAM_RATE_LIMITED') {
        warnings.push(`Horizon rate limit (429) hit on direct holders page ${pagesFetched + 1}`);
        truncated = true;
        break;
      }
      throw err;
    }

    if (pagesFetched === 0) {
      rateLimitHeaders = {
        limit: headers.get('x-ratelimit-limit'),
        remaining: headers.get('x-ratelimit-remaining'),
        reset: headers.get('x-ratelimit-reset'),
      };
    }

    const records = body._embedded?.records ?? [];
    pagesFetched += 1;

    for (const acc of records) {
      if (acc.last_modified_ledger > lastModifiedLedgerMax) {
        lastModifiedLedgerMax = acc.last_modified_ledger;
      }

      const bal = acc.balances.find(
        (b) =>
          (b.asset_type === 'credit_alphanum4' || b.asset_type === 'credit_alphanum12') &&
          b.asset_code === asset.code &&
          b.asset_issuer === asset.issuer
      );
      if (!bal) continue;

      const amount = parseAssetAmount(bal.balance, asset.decimals);
      if (amount === 0n) continue;

      discoveredTotal += amount;
      attributed.push({
        id: `direct:${asset.canonical}:${acc.id}`,
        owner: acc.id,
        amount,
        category: 'direct_wallet',
        sourceId: 'trustline',
        attributed: true,
        metadata: {
          lastModifiedLedger: acc.last_modified_ledger,
        },
      });
    }

    if (records.length < pageLimit || !body._links?.next?.href) {
      nextUrl = undefined;
    } else {
      nextUrl = body._links.next.href;
    }
  }

  if (nextUrl) {
    truncated = true;
    warnings.push(
      `Direct holder enumeration truncated after ${pagesFetched} pages (maxPages=${maxPages}). ` +
        `Horizon cannot guarantee consistent ledger snapshot across paginated requests.`
    );
  }

  if (expectedTrustlineTotal !== undefined && discoveredTotal !== expectedTrustlineTotal) {
    const gap = expectedTrustlineTotal - discoveredTotal;
    if (gap > 0n) {
      unresolved.push({
        id: `direct_truncated:${asset.canonical}`,
        amount: gap,
        reason: truncated ? 'direct_holders_truncated' : 'supply_gap',
        sourceId: 'horizon:/accounts',
        detail: truncated
          ? `Discovered ${discoveredTotal} stroops across ${pagesFetched} pages; ${gap} stroops remain unenumerated.`
          : `Difference of ${gap} stroops between Horizon /assets trustline sum and enumerated /accounts (likely concurrent ledger drift).`,
      });
    } else {
      warnings.push(
        `Discovered trustline sum (${discoveredTotal}) exceeded /assets snapshot (${expectedTrustlineTotal}) by ${-gap} stroops — ledger moved mid-pagination.`
      );
    }
  }

  return {
    adapterName: 'direct_holders_horizon',
    status: truncated ? 'partial' : 'ok',
    ledger: lastModifiedLedgerMax || undefined,
    attributed,
    unresolved,
    warnings,
    metadata: {
      pagesFetched,
      holderCount: attributed.length,
      discoveredTotal: discoveredTotal.toString(),
      truncated,
      rateLimitHeaders,
    },
  };
}
