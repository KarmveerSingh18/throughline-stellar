/**
 * Deterministic unit tests for Throughline feasibility spike.
 *
 * NOTE: All data in this file uses clearly labeled FIXTURES to verify accounting
 * invariants, precision, edge cases, and failure modes. Live blockchain evidence
 * is produced separately by `npm run spike:testnet` and `npm run spike:blend`.
 */
import { describe, expect, it } from 'vitest';
import { makeAssetRef } from '../src/adapters/assetStats.js';
import { normalizeClaimableBalances } from '../src/adapters/claimableBalances.js';
import { normalizeLiquidityPools } from '../src/adapters/liquidityPools.js';
import { accountForUnenumeratedContracts } from '../src/adapters/sorobanSac.js';
import { formatAssetAmount, parseAssetAmount, proRataFloor } from '../src/precision.js';
import { reconcileOwnership } from '../src/reconcile.js';
import type { AdapterResult } from '../src/types.js';

const FIXTURE_ASSET = makeAssetRef(
  'FIXT',
  'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  7
);

describe('precision arithmetic (bigint stroops, zero floats)', () => {
  it('parses and formats 7-decimal Stellar amounts exactly', () => {
    expect(parseAssetAmount('1000000.0000001')).toBe(10_000_000_000_001n);
    expect(formatAssetAmount(10_000_000_000_001n)).toBe('1000000.0000001');
    expect(parseAssetAmount('0.1') + parseAssetAmount('0.2')).toBe(parseAssetAmount('0.3'));
  });

  it('rejects precision beyond asset decimals', () => {
    expect(() => parseAssetAmount('1.00000001', 7)).toThrow(/precision/i);
  });

  it('computes pro-rata floor shares accurately', () => {
    expect(proRataFloor(100n, 1n, 3n)).toBe(33n);
    expect(proRataFloor(1_000_000_0000000n, 2n, 3n)).toBe(6_666_666_666_666n);
  });
});

describe('Throughline reconciliation & adapter rules [FIXTURES]', () => {
  it('1. reconciles direct wallet ownership against total supply', () => {
    const directAdapter: AdapterResult = {
      adapterName: 'direct_fixture',
      status: 'ok',
      ledger: 100,
      attributed: [
        {
          id: `direct:${FIXTURE_ASSET.canonical}:GALICE`,
          owner: 'GALICE',
          amount: parseAssetAmount('600000.0000000'),
          category: 'direct_wallet',
          sourceId: 'trustline',
          attributed: true,
        },
        {
          id: `direct:${FIXTURE_ASSET.canonical}:GBOB`,
          owner: 'GBOB',
          amount: parseAssetAmount('400000.0000000'),
          category: 'direct_wallet',
          sourceId: 'trustline',
          attributed: true,
        },
      ],
      unresolved: [],
      warnings: [],
    };

    const report = reconcileOwnership({
      asset: FIXTURE_ASSET,
      ledger: 100,
      totalSupply: parseAssetAmount('1000000.0000000'),
      adapters: [directAdapter],
    });

    expect(report.reconciled).toBe(true);
    expect(report.attributedTotal).toBe(parseAssetAmount('1000000.0000000'));
    expect(report.unresolvedTotal).toBe(0n);
    expect(report.discrepancy).toBe(0n);
  });

  it('2. traces pool-held balances without double counting the pool reserve', () => {
    const lp = normalizeLiquidityPools(FIXTURE_ASSET, [
      {
        id: 'pool_abc',
        totalShares: '100.0000000',
        reserveAmount: '200.0000000',
        lastModifiedLedger: 101,
        shareHolders: [{ accountId: 'GALICE', shares: '100.0000000', lastModifiedLedger: 101 }],
      },
    ]);

    const report = reconcileOwnership({
      asset: FIXTURE_ASSET,
      ledger: 101,
      totalSupply: parseAssetAmount('500.0000000'),
      adapters: [
        {
          adapterName: 'direct_fixture',
          status: 'ok',
          attributed: [
            {
              id: 'direct:GBOB',
              owner: 'GBOB',
              amount: parseAssetAmount('300.0000000'),
              category: 'direct_wallet',
              sourceId: 'trustline',
              attributed: true,
            },
          ],
          unresolved: [],
          warnings: [],
        },
        {
          adapterName: 'lp_fixture',
          status: 'ok',
          attributed: lp.attributed,
          unresolved: lp.unresolved,
          warnings: [],
        },
      ],
    });

    expect(report.reconciled).toBe(true);
    expect(report.byCategory.liquidity_pool_share).toBe(parseAssetAmount('200.0000000'));
    expect(report.attributedTotal).toBe(parseAssetAmount('500.0000000'));
  });

  it('3. handles multiple liquidity providers and captures rounding dust as unresolved', () => {
    // 100.0000001 split evenly across 3 LPs:
    // 1_000_000_001 / 3 = 333_333_333 each -> allocated = 999_999_999 -> dust = 2 stroops
    const lp = normalizeLiquidityPools(FIXTURE_ASSET, [
      {
        id: 'pool_three_way',
        totalShares: '3.0000000',
        reserveAmount: '100.0000001',
        lastModifiedLedger: 102,
        shareHolders: [
          { accountId: 'GALICE', shares: '1.0000000', lastModifiedLedger: 102 },
          { accountId: 'GBOB', shares: '1.0000000', lastModifiedLedger: 102 },
          { accountId: 'GCHARLIE', shares: '1.0000000', lastModifiedLedger: 102 },
        ],
      },
    ]);

    const report = reconcileOwnership({
      asset: FIXTURE_ASSET,
      ledger: 102,
      totalSupply: parseAssetAmount('100.0000001'),
      adapters: [
        {
          adapterName: 'lp_fixture',
          status: 'ok',
          attributed: lp.attributed,
          unresolved: lp.unresolved,
          warnings: [],
        },
      ],
    });

    expect(report.reconciled).toBe(true);
    expect(report.attributedEntries).toHaveLength(3);
    expect(report.attributedTotal).toBe(999_999_999n);
    expect(report.unresolvedTotal).toBe(2n);
    expect(report.unresolvedEntries[0].reason).toBe('liquidity_pool_rounding_dust');
  });

  it('4. attributes single unconditional claimable balances and leaves multi/conditional unresolved', () => {
    const cb = normalizeClaimableBalances(FIXTURE_ASSET, [
      {
        id: 'cb_single_ok',
        asset: FIXTURE_ASSET.canonical,
        amount: '50.0000000',
        last_modified_ledger: 103,
        claimants: [{ destination: 'GCHARLIE', predicate: { unconditional: true } }],
      },
      {
        id: 'cb_multi',
        asset: FIXTURE_ASSET.canonical,
        amount: '60.0000000',
        last_modified_ledger: 103,
        claimants: [
          { destination: 'GALICE', predicate: { unconditional: true } },
          { destination: 'GBOB', predicate: { unconditional: true } },
        ],
      },
      {
        id: 'cb_conditional',
        asset: FIXTURE_ASSET.canonical,
        amount: '40.0000000',
        last_modified_ledger: 103,
        claimants: [
          {
            destination: 'GCHARLIE',
            predicate: { not: { rel_before: '3600' } },
          },
        ],
      },
    ]);

    const report = reconcileOwnership({
      asset: FIXTURE_ASSET,
      ledger: 103,
      totalSupply: parseAssetAmount('150.0000000'),
      adapters: [
        {
          adapterName: 'cb_fixture',
          status: 'ok',
          attributed: cb.attributed,
          unresolved: cb.unresolved,
          warnings: [],
        },
      ],
    });

    expect(report.reconciled).toBe(true);
    expect(report.byCategory.claimable_balance).toBe(parseAssetAmount('50.0000000'));
    expect(report.unresolvedTotal).toBe(parseAssetAmount('100.0000000'));
    expect(report.unresolvedEntries.map((u) => u.reason)).toEqual([
      'claimable_balance_multiple_claimants',
      'claimable_balance_conditional_predicate',
    ]);
    expect(report.unresolvedEntries[0].candidates).toEqual(['GALICE', 'GBOB']);
  });

  it('5. preserves missing/inaccessible ownership information as unresolved', () => {
    const contractsAdapter = accountForUnenumeratedContracts(
      FIXTURE_ASSET,
      parseAssetAmount('200000.0000000'),
      17,
      0n,
      'CEXAMPLECONTRACT'
    );

    const report = reconcileOwnership({
      asset: FIXTURE_ASSET,
      ledger: 104,
      totalSupply: parseAssetAmount('200000.0000000'),
      adapters: [contractsAdapter],
    });

    expect(contractsAdapter.status).toBe('partial');
    expect(report.reconciled).toBe(true);
    expect(report.attributedTotal).toBe(0n);
    expect(report.unresolvedTotal).toBe(parseAssetAmount('200000.0000000'));
    expect(report.unresolvedEntries[0].reason).toBe('contract_balance_unenumerated');
  });

  it('6. detects duplicate attribution IDs and fails reconciliation', () => {
    const dupAdapter: AdapterResult = {
      adapterName: 'dup_fixture',
      status: 'ok',
      attributed: [
        {
          id: 'direct:GALICE',
          owner: 'GALICE',
          amount: parseAssetAmount('100.0000000'),
          category: 'direct_wallet',
          sourceId: 'trustline',
          attributed: true,
        },
        {
          id: 'direct:GALICE',
          owner: 'GALICE',
          amount: parseAssetAmount('100.0000000'),
          category: 'direct_wallet',
          sourceId: 'trustline',
          attributed: true,
        },
      ],
      unresolved: [],
      warnings: [],
    };

    const report = reconcileOwnership({
      asset: FIXTURE_ASSET,
      ledger: 105,
      totalSupply: parseAssetAmount('100.0000000'),
      adapters: [dupAdapter],
    });

    expect(report.duplicateIds).toEqual(['direct:GALICE']);
    expect(report.reconciled).toBe(false);
  });

  it('7. captures unenumerated LP share gaps as unresolved balances', () => {
    const lp = normalizeLiquidityPools(FIXTURE_ASSET, [
      {
        id: 'pool_truncated',
        totalShares: '100.0000000',
        reserveAmount: '500.0000000',
        lastModifiedLedger: 106,
        holdersTruncated: true,
        shareHolders: [{ accountId: 'GALICE', shares: '40.0000000', lastModifiedLedger: 106 }],
      },
    ]);

    const report = reconcileOwnership({
      asset: FIXTURE_ASSET,
      ledger: 106,
      totalSupply: parseAssetAmount('500.0000000'),
      adapters: [
        {
          adapterName: 'lp_fixture',
          status: 'partial',
          attributed: lp.attributed,
          unresolved: lp.unresolved,
          warnings: [],
        },
      ],
    });

    expect(report.reconciled).toBe(true);
    expect(report.attributedTotal).toBe(parseAssetAmount('200.0000000'));
    expect(report.unresolvedTotal).toBe(parseAssetAmount('300.0000000'));
    expect(report.unresolvedEntries[0].reason).toBe('liquidity_pool_truncated');
  });

  it('8. fails supply reconciliation when attributed + unresolved != totalSupply', () => {
    const report = reconcileOwnership({
      asset: FIXTURE_ASSET,
      ledger: 107,
      totalSupply: parseAssetAmount('1000.0000000'),
      adapters: [
        {
          adapterName: 'incomplete_fixture',
          status: 'partial',
          attributed: [
            {
              id: 'direct:GALICE',
              owner: 'GALICE',
              amount: parseAssetAmount('750.0000000'),
              category: 'direct_wallet',
              sourceId: 'trustline',
              attributed: true,
            },
          ],
          unresolved: [],
          warnings: [],
        },
      ],
    });

    expect(report.reconciled).toBe(false);
    expect(report.discrepancy).toBe(parseAssetAmount('250.0000000'));

    // With explicit supply_gap capture enabled, equation balances without inventing ownership
    const captured = reconcileOwnership({
      asset: FIXTURE_ASSET,
      ledger: 107,
      totalSupply: parseAssetAmount('1000.0000000'),
      adapters: [
        {
          adapterName: 'incomplete_fixture',
          status: 'partial',
          attributed: [
            {
              id: 'direct:GALICE',
              owner: 'GALICE',
              amount: parseAssetAmount('750.0000000'),
              category: 'direct_wallet',
              sourceId: 'trustline',
              attributed: true,
            },
          ],
          unresolved: [],
          warnings: [],
        },
      ],
      captureSupplyGapAsUnresolved: true,
    });

    expect(captured.reconciled).toBe(true);
    expect(captured.unresolvedTotal).toBe(parseAssetAmount('250.0000000'));
    expect(captured.unresolvedEntries[0].reason).toBe('supply_gap');
  });

  it('9. tracks ownership changes cleanly after a simulated transaction', () => {
    // Before tx: Alice 600, Bob 400. Pool 0.
    const before = reconcileOwnership({
      asset: FIXTURE_ASSET,
      ledger: 200,
      totalSupply: parseAssetAmount('1000.0000000'),
      adapters: [
        {
          adapterName: 'direct_before',
          status: 'ok',
          attributed: [
            {
              id: 'direct:GALICE',
              owner: 'GALICE',
              amount: parseAssetAmount('600.0000000'),
              category: 'direct_wallet',
              sourceId: 'trustline',
              attributed: true,
            },
            {
              id: 'direct:GBOB',
              owner: 'GBOB',
              amount: parseAssetAmount('400.0000000'),
              category: 'direct_wallet',
              sourceId: 'trustline',
              attributed: true,
            },
          ],
          unresolved: [],
          warnings: [],
        },
      ],
    });

    // After tx: Bob sends 125 to Alice -> Alice 725, Bob 275. Total supply unchanged.
    const after = reconcileOwnership({
      asset: FIXTURE_ASSET,
      ledger: 201,
      totalSupply: parseAssetAmount('1000.0000000'),
      adapters: [
        {
          adapterName: 'direct_after',
          status: 'ok',
          attributed: [
            {
              id: 'direct:GALICE',
              owner: 'GALICE',
              amount: parseAssetAmount('725.0000000'),
              category: 'direct_wallet',
              sourceId: 'trustline',
              attributed: true,
            },
            {
              id: 'direct:GBOB',
              owner: 'GBOB',
              amount: parseAssetAmount('275.0000000'),
              category: 'direct_wallet',
              sourceId: 'trustline',
              attributed: true,
            },
          ],
          unresolved: [],
          warnings: [],
        },
      ],
    });

    expect(before.reconciled).toBe(true);
    expect(after.reconciled).toBe(true);
    expect(before.totalSupply).toBe(after.totalSupply);

    const aliceDelta =
      after.attributedEntries.find((e) => e.owner === 'GALICE')!.amount -
      before.attributedEntries.find((e) => e.owner === 'GALICE')!.amount;
    const bobDelta =
      after.attributedEntries.find((e) => e.owner === 'GBOB')!.amount -
      before.attributedEntries.find((e) => e.owner === 'GBOB')!.amount;

    expect(aliceDelta).toBe(parseAssetAmount('125.0000000'));
    expect(bobDelta).toBe(parseAssetAmount('-125.0000000'));
  });
});
