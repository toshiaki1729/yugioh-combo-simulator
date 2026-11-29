import { expect, it } from 'vitest';
import type { InstanceId } from '../../src/core';
import { answerMoveDraft, backMoveDraft, commitMoveDraft, isCardActivationLink, readMoveDraft,
  startMoveDraft, type RouteSession } from '../../src/moves';
import { moveMessages } from '../../src/moves/moveMessages';
import { catalog } from '../core/helpers/artmageScene';
import { academy, burnish, medius } from '../fixtures/routes/artmageScenario';
import { clause, definition, question, select, withEffects } from './draftScene';
import { instance, play } from './routeChoices';
import { scene } from './scene';

const academyFaceUp = { code: 'card-activation-face-up', status: 'ルール上不可能',
  reason: '「神芸学都アルトメギア」はすでに場に表側表示で存在するため、発動できません。' };

// 学都 2 枚・バーニッシュ・メディウスと、名前だけのカード 1 枚の初手。カタログはアルトメギアの定義。
function artmageRoute() {
  return { ...scene([academy, academy, burnish, medius, 90001]), catalog };
}

function chooseEffect(route: RouteSession, source: InstanceId, effectKey: string) {
  const draft = startMoveDraft({ kind: 'activation', source });
  const candidate = question(route, draft).candidates
    .find(row => row.effect?.effectKey === effectKey)!;
  return { candidate, draft: answerMoveDraft(draft, select(candidate.id)) };
}

function activateAcademy(route: RouteSession, source: InstanceId) {
  const active = play(route, { kind: 'activation', source }, { effect: 'activate-field-spell',
    cards: { 'check-face-up-activation': source } });
  return { active, ready: play(active, { kind: 'resolution' }) };
}

it('applies Academy’s single placement in the preview and keeps its recorded source choice', () => {
  const start = artmageRoute();
  const source = instance(start, academy);
  const { draft } = chooseEffect(start, source, 'activate-field-spell');
  const read = readMoveDraft(start, draft);
  expect(read).toMatchObject({ kind: 'complete', preview: {
    automaticPlacement: moveMessages.automaticPlacement('神芸学都アルトメギア', 'フィールドゾーン'),
    operations: [{ kind: 'move', card: { instanceId: source }, to: { zone: 'fieldSpell', face: 'up' } }]
  } });
  expect(commitMoveDraft(start, draft)).toMatchObject({ kind: 'complete', result: { clauses: [
    { clauseKey: 'activate-card' }, { choices: [{ kind: 'cards', cards: [source] }] }
  ] } });
  const burnishDraft = chooseEffect(start, instance(start, burnish), 'place-or-search').draft;
  expect(question(start, burnishDraft)).toMatchObject({ kind: 'slot',
    legendText: moveMessages.placementQuestion('アルトメギア・バーニッシュ－改変－') });
});

it('refuses the card activation of Academy face-up in the Field Zone before any question', () => {
  const start = artmageRoute();
  const source = instance(start, academy);
  const { active, ready } = activateAcademy(start, source);
  expect(isCardActivationLink(active, active.state.chain!.links[0].link)).toBe(true);
  expect(ready.state.cards.find(card => card.instanceId === source)?.location)
    .toMatchObject({ zone: 'fieldSpell', face: 'up' });
  const before = structuredClone(ready.state);
  const nodes = [...ready.nodes];
  const { candidate, draft } = chooseEffect(ready, source, 'activate-field-spell');
  expect(candidate).toMatchObject({ isCardActivation: true, diagnostic: academyFaceUp });
  for (const read of [readMoveDraft, commitMoveDraft]) {
    expect(read(ready, draft)).toMatchObject({ kind: 'refusal', diagnostic: academyFaceUp, draft });
  }
  expect(ready.state).toEqual(before);
  expect(ready.nodes).toEqual(nodes);
  // 戻ると、同じ効果の問いに戻る。②の効果はこのカードの所在で発動できる。
  const effects = question(ready, backMoveDraft(draft));
  expect(effects.kind).toBe('effect');
  expect(effects.candidates.find(row => row.effect?.effectKey === 'declare-and-search')?.diagnostic)
    .toBeUndefined();
});

it('does not refuse another copy in the hand while one is face-up on the field', () => {
  const start = artmageRoute();
  const { ready } = activateAcademy(start, instance(start, academy, 1));
  const other = instance(ready, academy, 2);
  const { candidate, draft } = chooseEffect(ready, other, 'activate-field-spell');
  expect(candidate.isCardActivation).toBe(true);
  expect(candidate.diagnostic).toBeUndefined();
  const read = readMoveDraft(ready, draft);
  if (read.kind === 'refusal') expect(read.diagnostic.code).not.toBe('card-activation-face-up');
});

it('activates a Set Burnish from the Set and refuses it once it is face-up', () => {
  const start = artmageRoute();
  const source = instance(start, burnish);
  const set = play(start, { kind: 'procedure', procedure: 'spellTrapSet' }, { source, slot: 0 });
  expect(set.state.cards.find(card => card.instanceId === source)?.location)
    .toMatchObject({ zone: 'spellTrap', face: 'down' });
  expect(chooseEffect(set, source, 'place-or-search').candidate.diagnostic).toBeUndefined();
  const active = play(set, { kind: 'activation', source }, { effect: 'place-or-search',
    options: { origin: 'set' }, cards: { 'check-face-up-activation': source } });
  expect(active.nodes.at(-1)!.historical.summary)
    .toBe('アルトメギア・バーニッシュ－改変－を発動しました（①の効果）。');
  expect(isCardActivationLink(active, active.state.chain!.links[0].link)).toBe(true);
  expect(chooseEffect(active, source, 'place-or-search').candidate.diagnostic).toMatchObject({
    code: 'card-activation-face-up',
    reason: '「アルトメギア・バーニッシュ－改変－」はすでに場に表側表示で存在するため、発動できません。' });
});

it('does not flag an effect of a face-up card that is not its card activation', () => {
  const start = artmageRoute();
  const { ready } = activateAcademy(start, instance(start, academy));
  const academySource = instance(ready, academy);
  const declare = chooseEffect(ready, academySource, 'declare-and-search');
  expect(declare.candidate).toMatchObject({ isCardActivation: false });
  expect(declare.candidate.diagnostic?.code).not.toBe('card-activation-face-up');
});

// 定義の形だけで決まる。CID とキーを変えても同じ。永続魔法を表側で置く発動を例にする。
it.each([[90002, 'first'], [90003, 'second']] as const)(
  'refuses a face-up card activation by its definition only (%s/%s)', (konamiId, effectKey) => {
    const place = clause('place', { kind: 'move', reason: 'place', cause: 'rule', to: 'spellTrap',
      selector: { side: 'actor', zones: ['hand', 'spellTrap'], relation: 'effectSource' } });
    const effect = definition([place], { konamiId, effectKey, domain: 'spellTrap',
      printedLabel: null });
    const ability = definition([], { effectKey: 'other' });
    const start = withEffects(scene([90001, 90002, 90003, 90004, 90001]), effect, ability);
    const source = instance(start, konamiId);
    const active = play(start, { kind: 'activation', source }, { effect: effectKey, slot: 0 });
    expect(isCardActivationLink(active, active.state.chain!.links[0].link)).toBe(true);
    const ready = play(active, { kind: 'resolution' });
    const { candidate, draft } = chooseEffect(ready, source, effectKey);
    expect(candidate.diagnostic).toMatchObject({ code: 'card-activation-face-up' });
    expect(readMoveDraft(ready, draft)).toMatchObject({ kind: 'refusal',
      diagnostic: { code: 'card-activation-face-up' } });
    const monster = play(ready, { kind: 'activation', source: instance(ready, 90001) },
      { effect: 'other' });
    expect(isCardActivationLink(monster, monster.state.chain!.links[0].link)).toBe(false);
  });
