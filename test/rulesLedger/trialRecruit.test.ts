import { expect, it } from 'vitest';
import { applyNode, CURRENT_EVALUATOR_VERSION, type CardDefinition, type ChainLink,
  type DeckVersion } from '../../src/core';
import { startRouteSession, type RouteSession } from '../../src/moves';
import { reference, skip } from '../core/helpers/artmageScene';
import { valueOf } from '../core/helpers/branchRoute';
import { clause } from '../core/helpers/historyNodes';
import { fullDeck, start } from '../core/helpers/openingDecks';
import { context, faceUpExtra, monster, specify, summon } from '../core/helpers/reducerBoards';
import { academy, beast, diactorus, graflare } from '../fixtures/routes/artmageScenario';
import { catalog, ram } from '../fixtures/routes/zoodiacScenario';
import { nervedo } from '../fixtures/trials/trialBook';
import { confirm, inspectAction } from '../moves/chainScene';
import { select } from '../moves/draftScene';
import { instance } from '../moves/routeChoices';
import { directNode, expectDirectRefusal, expectDraftRefusal, prepareCard, resolution }
  from './activationAuditScene';
import { replayAction } from './basicAuditScene';

const zegred = 22521;
const oddEyes = 11213;
const pendulums: CardDefinition[] = ([
  [zegred, '獄神影機－ゼグレド', ['獄神']],
  [oddEyes, 'オッドアイズ・ペンデュラム・ドラゴン', ['オッドアイズ']],
] as const).map(([konamiId, name, archetypes]) => ({
  konamiId, name, revision: '1', aliases: [], effects: [], evidenceIds: [],
  attributes: { kinds: ['monster'], monsterTypes: ['pendulum', 'effect'], archetypes },
}));

function prepareRecruit(faceUpCandidate?: number): RouteSession {
  const hand = [nervedo, nervedo, zegred, oddEyes, academy];
  const deck: DeckVersion = { ...fullDeck, context: { format: 'OCG' }, mainTotal: 9, entries: {
    main: [{ konamiId: nervedo, copies: 3 },
      ...[zegred, oddEyes, academy, beast, ram, graflare].map(konamiId => ({ konamiId, copies: 1 }))],
    extra: [{ konamiId: diactorus, copies: 1 }], side: [],
  } };
  const { opening } = start(deck, specify(hand.map(konamiId => ({ kind: 'card', konamiId }))));
  const definitions = { ...catalog, cards: [...catalog.cards, ...pendulums] };
  const route = valueOf(startRouteSession(deck, opening, definitions, () => undefined));
  const source = instance(route, nervedo);
  const initial = prepareCard(route, source, faceUpExtra);
  const ready = faceUpCandidate === undefined ? initial
    : prepareCard(initial, instance(route, faceUpCandidate, faceUpCandidate === nervedo ? 2 : 1),
      faceUpExtra);
  const link: ChainLink = {
    id: 'link:recruit', chainId: 'chain:recruit', number: 1, actor: 'self',
    committedAt: 'node:recruit', effect: reference(nervedo, 'recruit-from-deck-or-extra'),
    source: { instanceId: source, location: faceUpExtra },
  };
  return { ...ready, state: { ...ready.state,
    window: { kind: 'link', id: 'window:recruit', chainId: link.chainId, linkId: link.id },
    chain: { id: link.chainId, links: [{ link, status: 'pending' }] },
  } };
}

it('[C86.22520.recruit-from-deck-or-extra.r2] [C86.22520.recruit-from-deck-or-extra.r2.clause:verify-recruit] [C86.22520.recruit-from-deck-or-extra.r2.clause:recruit-from-deck] [C86.22520.recruit-from-deck-or-extra.r2.clause:recruit-from-other] recruits only a different matching monster from the Deck or face-up Extra Deck', () => {
  for (const [cid, location, allowed] of [
    [beast, 'deck', true], [graflare, 'deck', true], [nervedo, 'deck', false], [ram, 'deck', false],
    [zegred, 'extra', true], [nervedo, 'extra', false], [oddEyes, 'extra', false], [diactorus, 'extra', false],
  ] as const) {
    const fromDeck = location === 'deck';
    const pending = prepareRecruit(fromDeck || cid === diactorus ? undefined : cid);
    const { state, catalog } = pending;
    const { link } = state.chain!.links[0];
    const origin = fromDeck ? 'deck' : 'other';
    const candidate = state.cards.find(card => card.identity.kind === 'known'
      && card.identity.konamiId === cid && card.location.zone === location
      && card.instanceId !== link.source.instanceId)!;
    const id = candidate.instanceId;
    const zone = fromDeck ? 'monster' : 'extraMonster';
    const { draft } = inspectAction(pending, resolution, question => {
      if (question.kind === 'cards') {
        const choice = question.candidates.find(row => row.card?.instanceId === id);
        return choice ? select(choice.id) : { kind: 'name', konamiId: cid };
      }
      if (question.kind === 'option') return select(origin);
      if (question.kind === 'slot') return select(question.candidates.find(row =>
        row.slot?.zone === zone)!.id);
      if (question.kind === 'position') return select('attack');
    });
    if (allowed) {
      const result = confirm(pending, draft);
      expect(result.state.cards.find(card => card.instanceId === id)?.location)
        .toMatchObject({ zone, face: 'up', position: 'attack' });
      const resolved = result.nodes[1];
      expect(resolved.executable.processing.mode).toBe('automatic');
      expect(resolved.historical.judgment.finding.code).toBe('binding-complete');
      expect(resolved.executable.clauses.find(row => row.clauseKey === 'verify-recruit'))
        .toMatchObject({ status: 'applied', choices: [{ cards: [id] }, { optionKey: origin }] });
      expect(resolved.executable.clauses.find(row => row.clauseKey === 'recruit-from-' + origin))
        .toMatchObject({ status: 'applied', operations: [{ kind: 'summon', card: { instanceId: id } }] });
      expect(replayAction(pending, result)).toEqual(result.state);
      expect(replayAction(pending, result, 'replay')).toEqual(result.state);
      continue;
    }
    expectDraftRefusal(pending, draft, 'selector-mismatch');
    const passed = valueOf(applyNode(state, directNode(state,
      { kind: 'pass', window: state.window! }, 'self'), catalog, 'commit'));
    const node = directNode(passed, { kind: 'resolve', chainId: link.chainId, linkId: link.id },
      'self', { rules: '1', evaluator: CURRENT_EVALUATOR_VERSION, definitions: [link.effect] },
      context.nodeId);
    const { player, ...field } = monster(candidate);
    const operation = summon(candidate, fromDeck ? { ...field, player }
      : { ...field, zone: 'extraMonster' }, 'special');
    node.clauses = [
      { ...clause('verify-recruit', 'resolution'), choices: [
        { kind: 'cards', choiceKey: 'monster', cards: [id] },
        { kind: 'option', choiceKey: 'origin', optionKey: origin },
      ] },
      fromDeck ? clause('recruit-from-deck', 'resolution', operation) : skip('recruit-from-deck'),
      fromDeck ? skip('recruit-from-other') : clause('recruit-from-other', 'resolution', operation),
      fromDeck ? clause('shuffle-after-recruit-from-deck', 'resolution',
        { kind: 'shuffle', player: 'self', outcome: 'unknown' }) : skip('shuffle-after-recruit-from-deck'),
    ];
    expectDirectRefusal({ ...pending, state: passed }, node, 'selector-mismatch');
  }
});
