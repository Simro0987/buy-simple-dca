export const DEPEG_USD: number;
export const QUARANTINE_HOURS: number;
export const CMD: { NONE: string; BUY: string; VETO: string };
export interface PegInput { usdcUsd?: number | null; usdsUsd?: number | null; susdsUsd?: number | null; susdsPrevUsd?: number | null }
export function depegGuard(p: PegInput): { depeg: boolean; issuesSk: string[]; stablecoinsSafe: boolean };
export function updateQuarantine(prev: Record<string, string> | null, broken: string[], nowMs: number): { state: Record<string, string>; sellAllowed: string[]; quarantined: Array<{ symbol: string; hoursLeft: number }> };
export interface AutopilotInput {
  sBtc?: number | null;
  buyTimerBuyNow?: boolean;
  opportunities?: Array<{ symbol: string; score?: number }>;
  ranking?: string[];
  peg?: PegInput;
  criticalSk?: string[];
  brokenTheses?: string[];
  quarantinePrev?: Record<string, string>;
  nowMs?: number;
}
export interface AutopilotResult {
  command: string;
  level: 'NONE' | 'BUY' | 'VETO';
  detailsSk: string[];
  buyTarget: string | null;
  redirected: boolean;
  depeg: boolean;
  quarantine: Record<string, string>;
  sellAllowed: string[];
  quarantined: Array<{ symbol: string; hoursLeft: number }>;
}
export function buildAutopilotCommand(i: AutopilotInput): AutopilotResult;
export function formatAutopilotMessage(r: AutopilotResult, dateIso: string): string;
