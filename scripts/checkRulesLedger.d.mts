/** 台帳と、指定された場合は Vitest の実行結果を照合する。 */
export function checkRulesLedger(snapshot: unknown, ledger: unknown, report?: unknown):
  { errors: string[]; unclassified: number };
