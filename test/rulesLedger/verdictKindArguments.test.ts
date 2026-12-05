import { expect, it } from 'vitest';
import { makeVerdictProgram } from './verdictProgram';
import examples from './verdictKindExamples.json';
import { readVerdictProducers } from './verdictProducerInventory';
import { readJudgmentCalls, checkWorkedCallLinks } from './verdictCallArguments';

// 呼び出しの型が指す宣言と実引数を直接読む。台帳の値の伝播や判定式の候補を使わない。
it('reads the case-specific arguments at every reservation call and the worked failure and refusal calls', () => {
  const all = readJudgmentCalls(makeVerdictProgram(new Map()));
  const reservations: string[] = [];
  const byId = new Map<string, { guard: string; args: string[] }>();
  for (const [id, site] of readVerdictProducers()) {
    const call = all.get(site.key);
    if (!call) {
      if (site.semantic === 'call' && !site.unresolvedCall && site.text.includes('(')) {
        throw new Error('Missing invocation: ' + id);
      }
      continue;
    }
    expect(call.expression).toBe(site.text);
    byId.set(id, call);
    if (site.name === 'checkReservedInstance') {
      reservations.push(call.file + '#' + site.owner + ':' + call.args[3].slice(1, -1));
    }
  }
  const expected = [
    'core/history/advanceLifecycle#checkSources:reserved-hand-choice',
    'core/history/responseSelection#listResponseCandidates:reserved-hand-cost',
    'core/operations/applySummon#applySummon:reserved-summon-material',
    'core/operations/moveRules#checkReservedCost:reserved-hand-cost',
    'core/operations/moveRules#checkReservedCost:reserved-summon-material',
    'core/operations/moveRules#checkReservedCost:reserved-summon-material',
    'core/operations/moveRules#checkReservedHandChoice:reserved-hand-choice',
    'moves/board#projectBoard:reserved-hand-choice',
    'moves/choiceDraft#getAlternativeQuestion:reserved-hand-cost',
    'moves/draftQuestions#activationSourceCandidate:reserved-hand-choice',
    'moves/groupDeckCandidates#getMember:reserved-hand-choice',
    'moves/procedureChoices#listProcedureCards:reserved-hand-choice',
    'moves/procedureChoices#listProcedureMaterials:reserved-summon-material',
    'moves/procedureDraft#walkProcedure:reserved-hand-choice',
    'moves/procedureDraft#walkSpecialProcedure:reserved-hand-choice',
    'moves/routeArchive#projectSessionLanding:reserved-hand-choice',
    'moves/triggerDraft#listWindowTriggers:reserved-hand-choice',
  ];
  expect(reservations.sort()).toEqual(expected.map(item => 'src/' + item.replace('#', '.ts#')).sort());
  expect(checkWorkedCallLinks(examples, byId)).toEqual([]);
  for (const [first, second] of [['K83.replacement.missing', 'K83.replacement.ambiguous'],
    ['K83.response.source', 'K83.response.definition']]) {
    const swapped = examples.map(item => item.id === first || item.id === second
      ? { ...item, callRow: examples.find(other => other.id === (item.id === first ? second : first))!.callRow } : item);
    expect(checkWorkedCallLinks(swapped, byId).sort()).toEqual([first, second].sort());
  }
}, 90_000);
