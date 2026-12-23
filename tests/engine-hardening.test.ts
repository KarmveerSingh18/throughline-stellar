/**
 * Unit tests for M1 engine hardening:
 * validation, HTTP timeout/retry, exact integer percent formatting,
 * malformed/duplicate/negative audit records, and BigInt-safe JSON serialization.
 */
import { describe, expect, it, vi } from 'vitest';
import { fetchJsonWithRetry, UpstreamHttpError } from '../src/core/http.js';
import {
  deserializeReconciliationReport,
  serializeReconciliationReport,
} from '../src/core/serialization.js';
import {
  clampPagination,
  parseCanonicalAsset,
  validateAssetRef,
  ValidationError,
} from '../src/core/validation.js';
import { formatBpsPercent, parseAssetAmount } from '../src/precision.js';
import { reconcileOwnership } from '../src/reconcile.js';
import { ATTRIBUTION_POLICY_SUMMARY, ATTRIBUTION_POLICY_VERSION } from '../src/types.js';

const VALID_ISSUER = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

describe('M1 validation & precision safeguards', () => {
  it('validates canonical Stellar asset identifiers', () => {
    const parsed = parseCanonicalAsset(`THRL:${VALID_ISSUER}`);
    expect(parsed.code).toBe('THRL');
    expect(parsed.issuer).toBe(VALID_ISSUER);
    expect(parsed.decimals).toBe(7);

    expect(() => parseCanonicalAsset('INVALID_NO_COLON')).toThrow(ValidationError);
    expect(() => parseCanonicalAsset(`TOOLONGASSETCODE:${VALID_ISSUER}`)).toThrow(ValidationError);
    expect(() => parseCanonicalAsset('THRL:GBADISSUER')).toThrow(ValidationError);
    expect(() =>
      validateAssetRef({ code: 'THRL', issuer: VALID_ISSUER, canonical: 'OTHER:BAD', decimals: 7 })
    ).toThrow(ValidationError);
  });

  it('clamps pagination bounds safely', () => {
    expect(clampPagination(undefined, undefined)).toEqual({ page: 1, pageSize: 25 });
    expect(clampPagination(-3, 9999, 100)).toEqual({ page: 1, pageSize: 100 });
    expect(clampPagination(2, 50, 100)).toEqual({ page: 2, pageSize: 50 });
  });

  it('formats exact basis-point percentages without floats', () => {
    expect(formatBpsPercent(0n, 1000n)).toBe('0.00');
    expect(formatBpsPercent(0n, 0n)).toBe('0.00');
    expect(formatBpsPercent(625n, 1000n)).toBe('62.50');
    expect(formatBpsPercent(1n, 3n)).toBe('33.33');
    // Very large supply exceeding JS Number.MAX_SAFE_INTEGER
    const huge = 100_000_000_000_000_000_000n;
    expect(formatBpsPercent(huge / 4n, huge)).toBe('25.00');
  });
});

describe('M1 HTTP retry & timeout resilience', () => {
  it('retries transient 503 responses and succeeds', async () => {
    let calls = 0;
    const mockFetch = vi.fn(async () => {
      calls += 1;
      if (calls < 2) {
        return new Response('unavailable', { status: 503 });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const result = await fetchJsonWithRetry<{ ok: boolean }>('https://example.test/ok', {
      fetchImpl: mockFetch,
      maxRetries: 2,
      baseDelayMs: 1,
    });
    expect(result.data).toEqual({ ok: true });
    expect(result.attempts).toBe(2);
  });

  it('fails immediately on non-retryable 404', async () => {
    const mockFetch = vi.fn(async () => new Response('missing', { status: 404 })) as unknown as typeof fetch;

    await expect(
      fetchJsonWithRetry('https://example.test/missing', {
        fetchImpl: mockFetch,
        maxRetries: 2,
        baseDelayMs: 1,
      })
    ).rejects.toThrow(UpstreamHttpError);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('throws UPSTREAM_TIMEOUT when AbortController triggers', async () => {
    const mockFetch = vi.fn((_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    }) as unknown as typeof fetch;

    await expect(
      fetchJsonWithRetry('https://example.test/slow', {
        fetchImpl: mockFetch,
        timeoutMs: 15,
        maxRetries: 0,
      })
    ).rejects.toMatchObject({ code: 'UPSTREAM_TIMEOUT' });
  });
});

describe('M1 reconciliation audit records & BigInt-safe JSON round-trip', () => {
  const asset = parseCanonicalAsset(`TEST:${VALID_ISSUER}`);

  it('captures rejected duplicate, negative, and malformed entries explicitly', () => {
    const report = reconcileOwnership({
      asset,
      ledger: 500,
      totalSupply: parseAssetAmount('100.0000000'),
      adapters: [
        {
          adapterName: 'audit_fixture',
          status: 'partial',
          attributed: [
            {
              id: 'ok:1',
              owner: 'GALICE',
              amount: parseAssetAmount('100.0000000'),
              category: 'direct_wallet',
              sourceId: 'trustline',
              attributed: true,
            },
            {
              id: 'ok:1',
              owner: 'GALICE',
              amount: parseAssetAmount('100.0000000'),
              category: 'direct_wallet',
              sourceId: 'trustline',
              attributed: true,
            },
            {
              id: 'neg:1',
              owner: 'GBOB',
              amount: -5n,
              category: 'direct_wallet',
              sourceId: 'trustline',
              attributed: true,
            },
            {
              id: 'malformed:1',
              owner: '',
              amount: 10n,
              category: 'direct_wallet',
              sourceId: 'trustline',
              attributed: true,
            },
          ],
          unresolved: [],
          warnings: ['fixture warning'],
        },
      ],
    });

    expect(report.reconciled).toBe(false);
    expect(report.duplicateIds).toEqual(['ok:1']);
    expect(report.negativeEntries).toEqual(['neg:1']);
    expect(report.malformedEntries).toEqual(['malformed:1']);
    expect(report.rejectedEntries).toHaveLength(3);
    expect(report.adapterCoverage?.[0]).toMatchObject({
      adapterName: 'audit_fixture',
      status: 'partial',
      truncated: false,
    });
  });

  it('serializes and deserializes amounts exceeding MAX_SAFE_INTEGER with zero loss', () => {
    const massive = 99_999_999_999_999_999_999n; // > 2^53 - 1
    const report = reconcileOwnership({
      asset,
      ledger: 600,
      totalSupply: massive,
      captureMetadata: {
        captureMode: 'best_effort_current',
        captureModeReason: 'Fixture test verifying BigInt-safe JSON serialization.',
        network: 'fixture',
        startLedger: 600,
        endLedger: 600,
        ledgerDrifted: false,
        capturedAt: '2026-12-23T06:00:00.000Z',
        dataSources: ['fixture'],
        policyVersion: ATTRIBUTION_POLICY_VERSION,
        policySummary: ATTRIBUTION_POLICY_SUMMARY,
      },
      adapters: [
        {
          adapterName: 'big_fixture',
          status: 'ok',
          attributed: [
            {
              id: 'big:1',
              owner: VALID_ISSUER,
              amount: massive - 1n,
              category: 'direct_wallet',
              sourceId: 'trustline',
              attributed: true,
            },
          ],
          unresolved: [
            {
              id: 'big:dust',
              amount: 1n,
              reason: 'liquidity_pool_rounding_dust',
              sourceId: 'pool_1',
              detail: 'Single stroop dust',
            },
          ],
          warnings: [],
        },
      ],
    });

    const json = JSON.stringify(serializeReconciliationReport(report));
    const parsed = deserializeReconciliationReport(JSON.parse(json));

    expect(parsed.totalSupply).toBe(massive);
    expect(parsed.attributedTotal).toBe(massive - 1n);
    expect(parsed.unresolvedTotal).toBe(1n);
    expect(parsed.discrepancy).toBe(0n);
    expect(parsed.reconciled).toBe(true);
    expect(parsed.captureMetadata?.captureMode).toBe('best_effort_current');
  });
});
