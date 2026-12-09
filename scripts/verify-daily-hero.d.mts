import type { Pool } from "pg";
export function verifyDailyHero(pool: Pool, date: string, fetchClosers: (date: string) => Promise<Array<{userCode: string; name: string; submitted: number; validated: number}>>): Promise<{
  readOnly: boolean; automaticEnabled: boolean; date: string; timezone: string; start: string; end: string;
  localValidated: number; upstreamSubmitted: number; problems: string[];
  comparisons: Array<{userCode: string; localValidated: number; credited: number; upstreamSubmitted: number | null; upstreamValidated: number | null; reason: string}>;
  winner: {userCode: string; validated: number; credited: number; submitted: number} | null;
}>;
