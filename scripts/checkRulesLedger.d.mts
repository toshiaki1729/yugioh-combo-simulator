/** 台帳と、指定された場合は Vitest の実行結果を照合する。 */
export function checkRulesLedger(snapshot: unknown, ledger: unknown, report?: unknown,
  verdictHandoff?: unknown, audit?: unknown):
  { errors: string[]; unclassified: number };

/** 種類表の基準を読み込む。 */
export function readVerdictAudit(): unknown;
