import type { Pool } from "pg";
export const batchDir: string;
export interface BatchAsset { name: string; userCode: string; file: string; sha256: string; bytes: Buffer; width: number; height: number }
export interface BatchRow { name: string; userCode: string; file: string; agentId: string | null; previousAssetId: string | null; assetId: string; status: string }
export function inspectEmojiBatch(dir?: string): Promise<BatchAsset[]>;
export function assignEmojiBatch(pool: Pool, options?: { apply?: boolean; replaceExisting?: boolean; dir?: string }): Promise<{ applied: boolean; blocked: boolean; report: BatchRow[] }>;
