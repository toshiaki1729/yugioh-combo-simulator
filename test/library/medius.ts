import { annotateBookBranch, openBookBranch, recordBookLanding, saveRouteGoals } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { medius } from '../fixtures/routes/artmageScenario';
import { ash, maiden } from '../fixtures/trials/trialBook';
import { fixtureCatalog, lookup, makeMediusBook } from '../moves/bookMedius';
import { select } from '../moves/draftScene';
import { instance } from '../moves/routeChoices';
import { commitDraft } from '../moves/windowForkScene';

export function makeAnnotatedMedius() {
  const { book, children } = makeMediusBook();
  const ogre = children[2].id;
  const goal = { name: '理想', conditions: [{ alternatives: [{
    konamiId: medius, cardName: '無垢なる者 メディウス', zone: 'field' as const, count: 1,
  }] }] };
  const initial = valueOf(saveRouteGoals(book, [goal]));
  const opened = valueOf(openBookBranch(initial, ogre, fixtureCatalog, lookup));
  const continued = commitDraft(opened, {
    request: { kind: 'manualProcedure', source: instance(opened.session, maiden) },
    answers: [select('move'), select('addToHand'), select('effect'), { kind: 'name', konamiId: ash },
      select('assumeDeckIdentity'), select('opponentDraw'), select('finish'),
      { kind: 'notes', notes: { playerChoice: '手札に加えました。', evidenceNote: '試験用の手順です。' } }],
  });
  const landed = valueOf(recordBookLanding(continued));
  const noted = valueOf(annotateBookBranch(landed.book, ogre,
    { kind: 'breakdown', text: '  除去か無効のどちらか1回\r\n  二行目  \n' }));
  const marked = valueOf(annotateBookBranch(noted, ogre, { kind: 'mark', marked: true }));
  const revised = valueOf(saveRouteGoals(marked, [{ ...goal, name: '妥協' }]));
  return { book: revised, children, catalog: fixtureCatalog };
}
