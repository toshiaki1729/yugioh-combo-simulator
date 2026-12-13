import {
  commitMoveDraft, openBookBranch, prepareActionEdit, publishActionEdit, startActionEdit, startBookFork,
} from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { scene } from '../moves/scene';
import { complete, draw, drawId, fromSession, grave, hand, manual, pay } from '../moves/selectionScene';

export function makeDrawHold({ shouldForkAfterPayment = false } = {}) {
  const session = scene(undefined, [90006, 90008]);
  const [first, second] = session.opening.remaining.main.map(card => card.instanceId);
  const paid = complete(fromSession(session), manual(session, [pay]));
  const beforeDraw = shouldForkAfterPayment ? valueOf(startBookFork(paid.book, paid.ref.id, {
    kind: 'window', nodeId: paid.session.nodes[0].executable.id,
    windowId: paid.session.state.window!.id,
  }, session.catalog, session.getCard)) : paid;
  const drawn = complete(beforeDraw, manual(beforeDraw.session, [{ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: drawId, candidates: [first] }],
  }]));
  const later = 'instance:later-draw';
  const redrawn = complete(drawn, manual(drawn.session, [{ kind: 'draw', player: 'self',
    results: [{ kind: 'unknown', resultId: later, candidates: [second] }],
  }]));
  const sent = complete(redrawn, manual(redrawn.session, [{ kind: 'move', cause: 'effect',
    reason: 'send', card: { instanceId: later, location: hand }, to: grave,
  }]));
  const edit = valueOf(startActionEdit(sent, 1, 'replace'));
  const change = commitMoveDraft(edit.session, manual(edit.session, [draw(session, first)]));
  if (change.kind !== 'complete') throw Error(change.kind);
  const book = valueOf(publishActionEdit(sent.book, valueOf(prepareActionEdit(edit, change.session))));
  const held = valueOf(openBookBranch(book, sent.ref.id, session.catalog, session.getCard));
  return { held, book, session, later, sent };
}
