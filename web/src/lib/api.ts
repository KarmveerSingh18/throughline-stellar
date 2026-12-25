export interface HealthResponse {
  status: string;
  service: string;
  network: 'testnet' | 'mainnet';
  horizonUrl: string;
  sorobanRpcUrl: string;
  policyVersion: string;
  demo: DemoPublicInfo;
  timestamp: string;
}

export interface DemoPublicInfo {
  enabled: boolean;
  transfersEnabled: boolean;
  assetCode?: string;
  assetIssuer?: string;
  assetCanonical?: string;
  poolId?: string;
  accounts?: { alice: string; bob: string; charlie: string };
  issueTxHash?: string;
  lpAliceTxHash?: string;
  lpBobTxHash?: string;
}

export interface SnapshotSummary {
  id: string;
  assetCanonical: string;
  assetCode: string;
  assetIssuer: string;
  network: string;
  ledger: number;
  capturedAt: string;
  captureMode: string;
  reconciled: boolean;
  discrepancyStroops: string;
  totalSupplyFormatted: string;
  attributedTotalFormatted: string;
  attributedPercent: string;
  unresolvedTotalFormatted: string;
  unresolvedPercent: string;
  holderCount: number;
  unresolvedCount: number;
  sacContractId?: string;
  hasTransactionEvidence: boolean;
}

export interface CategoryMap {
  direct_wallet: string;
  claimable_balance: string;
  liquidity_pool_share: string;
  lending_protocol_supply: string;
  contract_balance: string;
  unresolved: string;
}

export interface StoredSnapshot extends SnapshotSummary {
  totalSupplyStroops: string;
  transactionEvidence?: {
    txHash: string;
    ledger: number;
    description: string;
    source?: string;
    destination?: string;
    amountFormatted?: string;
    submittedAt: string;
  };
  report: {
    asset: { code: string; issuer: string; canonical: string; decimals: number };
    ledger: number;
    totalSupplyStroops: string;
    totalSupplyFormatted: string;
    attributedTotalStroops: string;
    attributedTotalFormatted: string;
    attributedPercent: string;
    unresolvedTotalStroops: string;
    unresolvedTotalFormatted: string;
    unresolvedPercent: string;
    discrepancyStroops: string;
    discrepancyFormatted: string;
    reconciled: boolean;
    duplicateIds: string[];
    negativeEntries: string[];
    malformedEntries: string[];
    rejectedEntries: Array<{
      id: string;
      adapterName: string;
      kind: string;
      amountStroops: string;
      amountFormatted: string;
      reason: string;
    }>;
    adapterCoverage: Array<{
      adapterName: string;
      status: string;
      ledger?: number;
      attributedCount: number;
      unresolvedCount: number;
      truncated: boolean;
      warnings: string[];
      metadata?: Record<string, unknown>;
    }>;
    captureMetadata?: {
      captureMode: string;
      captureModeReason: string;
      network: string;
      horizonUrl?: string;
      rpcUrl?: string;
      startLedger: number;
      endLedger: number;
      ledgerDrifted: boolean;
      ledgerClosedAt?: string;
      capturedAt: string;
      dataSources: string[];
      policyVersion: string;
      policySummary: string;
    };
    byCategoryStroops: CategoryMap;
    byCategoryFormatted: CategoryMap;
    byCategoryPercent: CategoryMap;
    warnings: string[];
    attributedEntries: Array<{
      id: string;
      owner: string;
      amountStroops: string;
      amountFormatted: string;
      percentOfSupply: string;
      category: string;
      sourceId: string;
      metadata?: Record<string, string | number | boolean>;
    }>;
    unresolvedEntries: Array<{
      id: string;
      amountStroops: string;
      amountFormatted: string;
      percentOfSupply: string;
      reason: string;
      sourceId: string;
      candidates?: string[];
      detail: string;
    }>;
  };
}

export interface HolderRow {
  id: string;
  status: 'attributed' | 'unresolved';
  category: string;
  ownerOrReason: string;
  amountStroops: string;
  amountFormatted: string;
  percentOfSupply: string;
  sourceId: string;
  detail: string;
  candidates?: string[];
  metadata?: Record<string, string | number | boolean>;
  ledger: number;
}

export interface HoldersPageResponse {
  snapshotId: string;
  assetCanonical: string;
  ledger: number;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  items: HolderRow[];
}

export interface AmountDelta {
  beforeStroops: string;
  afterStroops: string;
  deltaStroops: string;
  beforeFormatted: string;
  afterFormatted: string;
  deltaFormatted: string;
}

export interface SnapshotDiff {
  assetCanonical: string;
  assetDecimals: number;
  fromSnapshotId: string;
  toSnapshotId: string;
  fromLedger: number;
  toLedger: number;
  fromCapturedAt: string;
  toCapturedAt: string;
  totalSupply: AmountDelta;
  attributedTotal: AmountDelta;
  unresolvedTotal: AmountDelta;
  categories: Record<keyof CategoryMap, AmountDelta>;
  holderDeltas: Array<
    AmountDelta & {
      owner: string;
      category: string;
      sourceId: string;
      changeType: string;
    }
  >;
  liquidityPoolDeltas: Array<
    AmountDelta & {
      owner: string;
      category: string;
      sourceId: string;
      changeType: string;
    }
  >;
  unresolvedDeltas: Array<AmountDelta & { reason: string; sourceId: string }>;
  transactionEvidence?: StoredSnapshot['transactionEvidence'];
  causalNote: string;
}

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');

function buildApiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalizedPath}` : normalizedPath;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(buildApiUrl(url), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const data = await res.json();
  if (!res.ok) {
    const msg = data?.error?.message ?? data?.message ?? `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data as T;
}

export const api = {
  health: () => requestJson<HealthResponse>('/api/health'),
  recentAssets: () =>
    requestJson<{ assets: SnapshotSummary[]; demoAsset: string | null }>('/api/assets/recent'),
  listSnapshots: (asset?: string) =>
    requestJson<{ snapshots: SnapshotSummary[] }>(
      asset ? `/api/snapshots?asset=${encodeURIComponent(asset)}` : '/api/snapshots'
    ),
  getSnapshot: (id: string) => requestJson<StoredSnapshot>(`/api/snapshots/${encodeURIComponent(id)}`),
  captureSnapshot: (asset: string, network: 'testnet' | 'mainnet' = 'testnet') =>
    requestJson<StoredSnapshot>('/api/snapshots/capture', {
      method: 'POST',
      body: JSON.stringify({ asset, network }),
    }),
  getHolders: (
    snapshotId: string,
    params: { search?: string; category?: string; status?: string; page?: number; pageSize?: number }
  ) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.category && params.category !== 'all') qs.set('category', params.category);
    if (params.status && params.status !== 'all') qs.set('status', params.status);
    qs.set('page', String(params.page ?? 1));
    qs.set('pageSize', String(params.pageSize ?? 25));
    return requestJson<HoldersPageResponse>(
      `/api/snapshots/${encodeURIComponent(snapshotId)}/holders?${qs.toString()}`
    );
  },
  compareSnapshots: (fromId: string, toId: string) =>
    requestJson<SnapshotDiff>(
      `/api/snapshots/compare?from=${encodeURIComponent(fromId)}&to=${encodeURIComponent(toId)}`
    ),
  executeDemoTransfer: (
    direction: 'charlie_to_alice' | 'alice_to_charlie' | 'alice_to_bob' | 'bob_to_alice',
    amount: string
  ) =>
    requestJson<{ transaction: StoredSnapshot['transactionEvidence']; snapshot: StoredSnapshot }>(
      '/api/demo/transfer',
      {
        method: 'POST',
        body: JSON.stringify({ direction, amount }),
      }
    ),
  getBlendTracked: () => requestJson<Record<string, unknown>>('/api/blend/tracked'),
};
