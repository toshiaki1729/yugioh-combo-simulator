/** 判定の種類を担当する領域を返す。 */
export function getVerdictKindOwner(decisionFile: string, decidingCallFile?: string): string;
/** 種類の出典、既存の証拠、担当を照合する。 */
export function checkVerdictHandoff(rows: ReadonlyMap<string, unknown>, findings: unknown[],
  handoff?: unknown, audit?: unknown): string[];
