import { afterAll, vi } from 'vitest';
import type { Diagnostic, Judgment } from '../../src/core';
import { checkReadableReason } from './readableReason';

type Output = {
  diagnostic?: Diagnostic;
  judgment?: Judgment;
  negation?: Diagnostic;
  reason?: string;
  code?: string;
  value?: { blockedAt?: Diagnostic; awaitingRecheck?: { diagnostic: Diagnostic }[] };
  question?: { diagnostic?: Diagnostic; candidates: { diagnostic?: Diagnostic }[] };
};
type ObservedModule = Record<string, (...args: never[]) => Output | undefined>;

const audit = vi.hoisted(() => {
  const codes = new Set<string>();
  function check(finding?: Pick<Diagnostic, 'code' | 'reason'>) {
    if (!finding) return;
    codes.add(finding.code);
    checkReadableReason(finding);
  }
  function observe(original: ObservedModule, names: string[]) {
    const monitored = { ...original };
    for (const name of names) {
      monitored[name] = (...args) => {
        const result = original[name](...args);
        if (!result) return result;
        check(result.diagnostic);
        if (result.code && result.reason) check({ code: result.code, reason: result.reason });
        check(result.judgment?.finding);
        check(result.negation);
        check(result.question?.diagnostic);
        for (const row of result.question?.candidates ?? []) check(row.diagnostic);
        check(result.value?.blockedAt);
        for (const row of result.value?.awaitingRecheck ?? []) check(row.diagnostic);
        return result;
      };
    }
    return monitored;
  }
  return { codes, observe };
});

vi.mock('../../src/core/history/applyNode', async read =>
  audit.observe(await read<ObservedModule>(), ['applyNode', 'evaluateNode']));
vi.mock('../../src/core/operations/applyOperations', async read =>
  audit.observe(await read<ObservedModule>(), ['applyOperations']));
vi.mock('../../src/core/judgment/checkSelector', async read =>
  audit.observe(await read<ObservedModule>(), ['checkSelector']));
vi.mock('../../src/core/state/queryDeckPresence', async read =>
  audit.observe(await read<ObservedModule>(), ['queryDeckPresence']));
vi.mock('../../src/core/route/routeMessages', async read =>
  audit.observe(await read<ObservedModule>(), ['failRoute']));
vi.mock('../../src/core/archive/rejudgeBranch', async read =>
  audit.observe(await read<ObservedModule>(), ['rejudgeBranch']));
vi.mock('../../src/moves/moveDraft', async read =>
  audit.observe(await read<ObservedModule>(), ['readMoveDraft', 'commitMoveDraft']));
vi.mock('../../src/moves/routeArchive', async read =>
  audit.observe(await read<ObservedModule>(), ['recordLanding', 'getLandingProblem']));
vi.mock('../../src/moves/bareProcedures', async read =>
  audit.observe(await read<ObservedModule>(), ['commitBareProcedure']));

afterAll(() => {
  if (audit.codes.size) console.info('Route diagnostic codes: ' + [...audit.codes].sort().join(', '));
});
