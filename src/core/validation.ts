import { StrKey } from '@stellar/stellar-sdk';
import type { AssetRef } from '../types.js';

export class ValidationError extends Error {
  readonly code = 'VALIDATION_ERROR';
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

const ASSET_CODE_RE = /^[A-Za-z0-9]{1,12}$/;
const CONTRACT_ID_RE = /^C[A-Z2-7]{55}$/;

export function isValidAssetCode(code: string): boolean {
  return ASSET_CODE_RE.test(code);
}

export function isValidIssuer(issuer: string): boolean {
  return StrKey.isValidEd25519PublicKey(issuer);
}

export function isValidStellarAddress(address: string): boolean {
  return StrKey.isValidEd25519PublicKey(address) || StrKey.isValidContract(address) || CONTRACT_ID_RE.test(address);
}

export function validateAssetRef(asset: AssetRef): AssetRef {
  if (!isValidAssetCode(asset.code)) {
    throw new ValidationError(
      `Invalid asset code "${asset.code}". Expected 1-12 ASCII alphanumeric characters.`
    );
  }
  if (!isValidIssuer(asset.issuer)) {
    throw new ValidationError(
      `Invalid asset issuer "${asset.issuer}". Expected a valid Stellar Ed25519 public key (G...).`
    );
  }
  if (!Number.isInteger(asset.decimals) || asset.decimals < 0 || asset.decimals > 18) {
    throw new ValidationError(
      `Invalid asset decimals ${asset.decimals}. Expected an integer between 0 and 18.`
    );
  }
  const expectedCanonical = `${asset.code}:${asset.issuer}`;
  if (asset.canonical !== expectedCanonical) {
    throw new ValidationError(
      `Asset canonical identifier mismatch: got "${asset.canonical}", expected "${expectedCanonical}".`
    );
  }
  return asset;
}

export function parseCanonicalAsset(input: string, decimals = 7): AssetRef {
  const trimmed = input.trim();
  const parts = trimmed.split(':');
  if (parts.length !== 2) {
    throw new ValidationError(
      `Invalid asset identifier "${input}". Expected "CODE:ISSUER" format (e.g., THRL:G...).`
    );
  }
  const [code, issuer] = parts;
  return validateAssetRef({
    code,
    issuer,
    canonical: `${code}:${issuer}`,
    decimals,
  });
}

export function clampPagination(
  page?: number,
  pageSize?: number,
  maxPageSize = 100
): { page: number; pageSize: number } {
  const safePage = Number.isInteger(page) && (page as number) >= 1 ? (page as number) : 1;
  const rawSize = Number.isInteger(pageSize) && (pageSize as number) >= 1 ? (pageSize as number) : 25;
  return {
    page: safePage,
    pageSize: Math.min(rawSize, maxPageSize),
  };
}
