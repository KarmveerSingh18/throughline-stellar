import { readFile } from 'node:fs/promises';
import {
  Asset,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { parseAssetAmount, formatAssetAmount } from '../precision.js';
import type { TransactionEvidence } from './snapshotStore.js';

export interface DemoPublicInfo {
  enabled: boolean;
  transfersEnabled: boolean;
  assetCode?: string;
  assetIssuer?: string;
  assetCanonical?: string;
  poolId?: string;
  accounts?: {
    alice: string;
    bob: string;
    charlie: string;
  };
  issueTxHash?: string;
  lpAliceTxHash?: string;
  lpBobTxHash?: string;
}

interface DemoSecretsConfig {
  assetCode: string;
  assetIssuer: string;
  poolId: string;
  alicePublic: string;
  bobPublic: string;
  charliePublic: string;
  aliceSecret: string;
  bobSecret: string;
  charlieSecret: string;
  issueTxHash?: string;
  lpAliceTxHash?: string;
  lpBobTxHash?: string;
}

function parseSimpleEnvFile(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    result[key] = val;
  }
  return result;
}

export class DemoTransferService {
  private readonly horizonUrl: string;
  private readonly config: DemoSecretsConfig | null;
  private readonly publicOnlyInfo: DemoPublicInfo;

  private constructor(
    horizonUrl: string,
    config: DemoSecretsConfig | null,
    publicOnlyInfo: DemoPublicInfo
  ) {
    this.horizonUrl = horizonUrl;
    this.config = config;
    this.publicOnlyInfo = publicOnlyInfo;
  }

  static async create(options: {
    horizonUrl: string;
    demoEnvPath?: string;
    demoMetaPath?: string;
    allowTransfers?: boolean;
  }): Promise<DemoTransferService> {
    const allowTransfers = options.allowTransfers === true;
    let envVars: Record<string, string> = { ...Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => typeof e[1] === 'string')) };

    if (options.demoEnvPath) {
      try {
        const raw = await readFile(options.demoEnvPath, 'utf8');
        envVars = { ...parseSimpleEnvFile(raw), ...envVars };
      } catch {
        // Optional file; demo transfers remain disabled if missing
      }
    }

    let meta: Partial<DemoPublicInfo> = {};
    if (options.demoMetaPath) {
      try {
        const rawMeta = await readFile(options.demoMetaPath, 'utf8');
        meta = JSON.parse(rawMeta) as Partial<DemoPublicInfo>;
      } catch {
        // Optional file
      }
    }

    const assetCode = envVars.DEMO_ASSET_CODE || meta.assetCode;
    const assetIssuer = envVars.DEMO_ISSUER_PUBLIC || meta.assetIssuer;
    const poolId = envVars.DEMO_POOL_ID || meta.poolId;
    const alicePublic = envVars.DEMO_ALICE_PUBLIC || meta.accounts?.alice;
    const bobPublic = envVars.DEMO_BOB_PUBLIC || meta.accounts?.bob;
    const charliePublic = envVars.DEMO_CHARLIE_PUBLIC || meta.accounts?.charlie;
    const aliceSecret = envVars.DEMO_ALICE_SECRET;
    const bobSecret = envVars.DEMO_BOB_SECRET;
    const charlieSecret = envVars.DEMO_CHARLIE_SECRET;

    const hasSecrets =
      allowTransfers &&
      Boolean(
        assetCode &&
          assetIssuer &&
          poolId &&
          alicePublic &&
          bobPublic &&
          charliePublic &&
          aliceSecret &&
          bobSecret &&
          charlieSecret
      );

    const hasPublic = Boolean(assetCode && assetIssuer);

    const publicInfo: DemoPublicInfo = {
      enabled: hasPublic,
      transfersEnabled: hasSecrets,
      ...(hasPublic
        ? {
            assetCode,
            assetIssuer,
            assetCanonical: `${assetCode}:${assetIssuer}`,
            poolId,
            accounts:
              alicePublic && bobPublic && charliePublic
                ? { alice: alicePublic, bob: bobPublic, charlie: charliePublic }
                : undefined,
            issueTxHash: meta.issueTxHash,
            lpAliceTxHash: meta.lpAliceTxHash,
            lpBobTxHash: meta.lpBobTxHash,
          }
        : {}),
    };

    const config: DemoSecretsConfig | null = hasSecrets
      ? {
          assetCode: assetCode!,
          assetIssuer: assetIssuer!,
          poolId: poolId!,
          alicePublic: alicePublic!,
          bobPublic: bobPublic!,
          charliePublic: charliePublic!,
          aliceSecret: aliceSecret!,
          bobSecret: bobSecret!,
          charlieSecret: charlieSecret!,
          issueTxHash: meta.issueTxHash,
          lpAliceTxHash: meta.lpAliceTxHash,
          lpBobTxHash: meta.lpBobTxHash,
        }
      : null;

    return new DemoTransferService(options.horizonUrl, config, publicInfo);
  }

  getPublicInfo(): DemoPublicInfo {
    return this.publicOnlyInfo;
  }

  isTransferEnabled(): boolean {
    return this.config !== null;
  }

  async executeTransfer(params: {
    direction: 'charlie_to_alice' | 'alice_to_charlie' | 'alice_to_bob' | 'bob_to_alice';
    amount: string;
  }): Promise<TransactionEvidence> {
    if (!this.config) {
      throw new Error('Demo transfers are disabled because .env.demo credentials are not configured.');
    }

    const stroops = parseAssetAmount(params.amount, 7);
    if (stroops <= 0n || stroops > parseAssetAmount('50.0000000', 7)) {
      throw new Error('Demo transfer amount must be between 0.0000001 and 50.0000000.');
    }

    const exactAmount = formatAssetAmount(stroops, 7);
    const keyMap = {
      alice: Keypair.fromSecret(this.config.aliceSecret),
      bob: Keypair.fromSecret(this.config.bobSecret),
      charlie: Keypair.fromSecret(this.config.charlieSecret),
    };

    const [fromName, toName] = params.direction.split('_to_') as [
      'alice' | 'bob' | 'charlie',
      'alice' | 'bob' | 'charlie',
    ];
    const sourceKp = keyMap[fromName];
    const destPub = keyMap[toName].publicKey();
    const asset = new Asset(this.config.assetCode, this.config.assetIssuer);

    const server = new Horizon.Server(this.horizonUrl);
    const account = await server.loadAccount(sourceKp.publicKey());
    const tx = new TransactionBuilder(account, {
      fee: '1000',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: destPub,
          asset,
          amount: exactAmount,
        })
      )
      .setTimeout(60)
      .build();

    tx.sign(sourceKp);
    const res = await server.submitTransaction(tx);

    // Wait briefly for Horizon history ledger to reflect this ledger before caller captures
    for (let i = 0; i < 20; i++) {
      const rootRes = await fetch(`${this.horizonUrl.replace(/\/$/, '')}/`);
      const root = (await rootRes.json()) as { history_latest_ledger: number };
      if (root.history_latest_ledger >= res.ledger) break;
      await new Promise((r) => setTimeout(r, 1000));
    }

    return {
      txHash: res.hash,
      ledger: res.ledger,
      description: `Controlled testnet transfer: ${fromName} → ${toName} ${exactAmount} ${this.config.assetCode}`,
      source: sourceKp.publicKey(),
      destination: destPub,
      amountFormatted: exactAmount,
      submittedAt: new Date().toISOString(),
    };
  }
}
