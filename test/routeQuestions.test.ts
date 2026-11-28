import { describe, expect, it } from 'vitest';
import { findEffectDefinition, type EffectReference } from '../src/core';
import { startRouteSession, type DraftQuestion, type RouteSession } from '../src/moves';
import type { QuestionContext } from '../src/ui/route/actionWords';
import { listCandidateRows } from '../src/ui/route/candidateRows';
import { idleForm, readOpenQuestion } from '../src/ui/route/moveFormState';
import { describeQuestion } from '../src/ui/route/questionLegends';
import { reduceRoute, type RouteAction, type RouteWorkspace } from '../src/ui/route/routeWorkspace';
import { readMoveDraft } from '../src/moves';
import { valueOf } from './core/helpers/branchRoute';
import { catalog as zoodiac, effects, rat } from './fixtures/routes/zoodiacScenario';
import { buildZoodiacSuenRoute } from './fixtures/routes/zoodiacSuen';
import { definition, withEffects } from './moves/draftScene';
import { db, scene } from './moves/scene';

function startWorkspace(session: RouteSession): RouteWorkspace {
  return { session, startProblem: '', form: idleForm, notice: '', landingProblem: '',
    focus: undefined, serial: 0, searchCards: db.search };
}

function dispatch(route: RouteWorkspace, ...actions: RouteAction[]) {
  return actions.reduce(reduceRoute, route);
}

function readQuestion(route: RouteWorkspace) {
  const { form, session } = route;
  if (form.stage !== 'draft' || !session) throw Error('Expected a draft');
  const question = readOpenQuestion(readMoveDraft(session, form.draft, route.searchCards));
  if (!question) throw Error('Expected a question');
  return question;
}

function contextOf(route: RouteWorkspace, question: DraftQuestion):
  QuestionContext & { canGroup: boolean } {
  const session = route.session!;
  const definitionFound = question.effect && findEffectDefinition(session.catalog, question.effect);
  const form = route.form;
  return { phase: form.stage === 'draft' ? form.draft.request.kind : 'procedure',
    clause: definitionFound?.clauses.find(entry => entry.key === question.clauseKey),
    getName: id => {
      const card = session.state.cards.find(row => row.instanceId === id);
      return card && (card.identity.kind === 'known' ? String(card.identity.konamiId) : undefined);
    }, canGroup: false };
}

const select = (...ids: string[]): RouteAction => ({ type: 'select', ids });
const next: RouteAction = { type: 'next' };

// 十二獣モルモラット A を通常召喚し、①を発動したところ（チェーン 1 が残っている）。
function startZoodiacChain() {
  const archive = buildZoodiacSuenRoute();
  const session = valueOf(startRouteSession(archive.decks[0], archive.openings[0], zoodiac,
    () => undefined));
  const ratA = session.opening.hand[0].card.instanceId;
  let route = dispatch(startWorkspace(session), { type: 'start', entry: 'normalOrSet' },
    select('normal'), next, select(ratA), next, select('monster/self/0'), next);
  const trigger = readQuestion(route).candidates.find(row => row.card?.instanceId === ratA)!;
  route = dispatch(route, select(trigger.id), next, { type: 'commit' },
    { type: 'start', entry: 'activation' }, { type: 'commit' });
  return route;
}

describe('effect and chain entry state', () => {
  it('starts the resolution with 適用した selected and records the second deck copy chosen', () => {
    let route = startZoodiacChain();
    expect(route.session!.state.chain?.links).toHaveLength(1);
    route = dispatch(route, { type: 'start', entry: 'resolution' });
    expect(route.form).toMatchObject({ stage: 'draft', selection: ['apply'] });
    route = dispatch(route, next);
    const question = readQuestion(route);
    const rows = listCandidateRows(question, contextOf(route, question));
    const second = rows.find(row => row.note === 'デッキ・2 枚目')!;
    const copies = question.candidates.filter(row => row.card?.location.zone === 'deck'
      && row.label === '十二獣モルモラット');
    expect(second.id).toBe(copies[1].id);
    route = dispatch(route, select(second.id), next, select(), next, { type: 'commit' });
    const graveyard = route.session!.state.cards.filter(row => row.location.zone === 'graveyard');
    expect(graveyard.map(row => row.instanceId)).toEqual([copies[1].id]);
    expect(route.form).toBe(idleForm);
    expect(route.session!.state.chain).toBeNull();
  });

  it('answers a deck name row with the card name and explains a wrong count', () => {
    let route = dispatch(startZoodiacChain(), { type: 'start', entry: 'resolution' }, next);
    const before = route.form;
    route = dispatch(route, select(), next);
    expect(route.form).toMatchObject({ problem: 'どれか 1 つを選んでください。' });
    route = dispatch(route, select('12753'), next);
    expect(route.form.stage === 'draft' && route.form.draft.answers.at(-1))
      .toEqual({ kind: 'name', konamiId: 12753 });
    route = dispatch(route, { type: 'back' });
    expect(route.form).toMatchObject({ selection: ['12753'], searchText: '' });
    expect(before.stage === 'draft' && before.draft).toEqual(route.form.stage === 'draft'
      && route.form.draft);
  });

  it('keeps the trigger order the user submitted', () => {
    const trigger = definition([], { timing: { phases: ['main1'], opportunity: 'trigger' } });
    const start = withEffects(scene(), trigger);
    const [summoned, other] = start.opening.hand.map(row => row.card.instanceId);
    let route = dispatch(startWorkspace(start), { type: 'start', entry: 'normalOrSet' },
      select('normal'), next, select(summoned), next, select('monster/self/0'), next);
    expect(readQuestion(route).candidates.map(row => row.card?.instanceId)).toEqual([summoned, undefined]);
    route = dispatch(route, select('other-triggers'), next);
    const question = readQuestion(route);
    expect(question.kind).toBe('triggerOrder');
    const idOf = (source: string) => question.candidates.find(row =>
      row.card?.instanceId === source)!.id;
    route = dispatch(route, select(idOf(other), idOf(summoned)), next, { type: 'commit' });
    expect(route.session!.state.pendingTriggers.map(row => row.source.instanceId))
      .toEqual([other, summoned]);
  });

  it('asks the window timing plainly when both points are valid', () => {
    const flexible = definition([], { timing: { phases: ['main1'],
      opportunity: ['response', 'open'] } });
    const start = withEffects(scene(), flexible);
    const source = start.opening.hand[0].card.instanceId;
    let route = dispatch(startWorkspace(start), { type: 'start', entry: 'normalOrSet' },
      select('normal'), next, select(source), next, select('monster/self/0'), next,
      { type: 'commit' }, { type: 'start', entry: 'activation' }, select(source), next);
    const effect = readQuestion(route);
    route = dispatch(route, select(effect.candidates[0].id), next);
    const question = readQuestion(route);
    expect(describeQuestion(question, contextOf(route, question))).toBe('発動するタイミングを選んでください');
    expect(listCandidateRows(question, contextOf(route, question)).map(row => row.text))
      .toEqual(['この機会に発動する', '両者がパスした後に発動する']);
  });
});

describe('question legends and candidate texts', () => {
  const base = { getName: () => undefined, canGroup: false };
  const clauseOf = (effect: EffectReference, key: string) =>
    findEffectDefinition(zoodiac, effect)!.clauses.find(entry => entry.key === key);

  it('names a detach cost and a deck search from the clause, not from the card', () => {
    const cost: DraftQuestion = { kind: 'cards', minimum: 1, maximum: 1, candidates: [],
      action: 'detach', zones: ['material'], effect: effects.search, clauseKey: 'detach-cost' };
    expect(describeQuestion(cost, { ...base, phase: 'activation',
      clause: clauseOf(effects.search, 'detach-cost') })).toBe('コストとして取り除く素材を選んでください');
    const add: DraftQuestion = { kind: 'searchName', minimum: 1, maximum: 1, candidates: [],
      action: 'move', zones: ['deck'], destination: 'hand', effect: effects.search, clauseKey: 'add' };
    expect(describeQuestion(add, { ...base, phase: 'resolution',
      clause: clauseOf(effects.search, 'add') })).toBe('デッキから手札に加えるカードを選んでください');
    const summon: DraftQuestion = { kind: 'cards', minimum: 1, maximum: 2, candidates: [],
      action: 'summon', zones: ['deck'], effect: effects.grant, clauseKey: 'summon-from-deck' };
    expect(describeQuestion(summon, { ...base, phase: 'resolution',
      clause: clauseOf(effects.grant, 'summon-from-deck') }))
      .toBe('デッキから特殊召喚するモンスターを 1〜2 枚選んでください');
  });

  it('describes options by their label or by what they do', () => {
    const question: DraftQuestion = { kind: 'option', minimum: 1, maximum: 1, candidates: [
      { id: 'deck', description: [{ action: 'summon', method: 'special',
        choices: [{ selector: { side: 'actor', zones: ['deck'] }, minimum: 1, maximum: 1 }] }] },
      { id: 'hand', description: [{ action: 'summon', method: 'special',
        choices: [{ selector: { side: 'actor', zones: ['hand'] }, minimum: 1, maximum: 1 }] }] },
      { id: 'pair', label: '2 体を素材にする' },
    ] };
    expect(listCandidateRows(question, base).map(row => row.text))
      .toEqual(['デッキから特殊召喚する', '手札から特殊召喚する', '2 体を素材にする']);
    expect(describeQuestion(question, { ...base, phase: 'resolution', clause: undefined }))
      .toBe('行う処理を選んでください');
  });

  it('describes an auxiliary check with its card, effect and conditions', () => {
    const card = { instanceId: 'instance:fusion', location: { zone: 'extra', player: 'self',
      face: 'down' } } as const;
    const notice = '召喚するカードの条件を確認する場合は、使う定義を選んでください';
    const question: DraftQuestion = { kind: 'auxiliaryEffect', minimum: 0, maximum: 1, notice,
      candidates: [{ id: 'check', card, label: '融合体', effect: { konamiId: 90103,
        effectKey: 'materials', revision: '1', printedLabel: null, domain: 'procedure' },
      description: [{ action: 'manual', sourceText: '「A」＋「B」' }] }] };
    expect(describeQuestion(question, { ...base, phase: 'resolution', clause: undefined }))
      .toBe(notice);
    expect(listCandidateRows(question, base)).toMatchObject([
      { text: '融合体の効果', note: 'エクストラデッキ・裏側・「A」＋「B」' }]);
  });

  it('labels a granted effect and a chain link with the card names', () => {
    const material = { instanceId: 'instance:rat', location: { zone: 'material',
      host: { instanceId: 'instance:bow', occurrenceId: 'occurrence:bow' } } } as const;
    const effect: DraftQuestion = { kind: 'effect', minimum: 1, maximum: 1, candidates: [
      { id: 'grant', label: '十二獣モルモラット', effect: effects.grant, grantSource: material,
        effectLabel: '付与された効果' }] };
    expect(listCandidateRows(effect, base)[0].text).toBe('十二獣モルモラットから付与された効果');
    const link: DraftQuestion = { kind: 'link', minimum: 1, maximum: 1, candidates: [
      { id: 'link', number: 2, effect: effects.send, card: material }] };
    expect(listCandidateRows(link, { ...base, getName: () => '十二獣モルモラット' })[0].text)
      .toBe(`チェーン 2: 十二獣モルモラットの①の効果`);
    expect(rat).toBe(12749);
  });

  it('labels a card activation from the draft’s flag, with or without a printed label', () => {
    const card = { instanceId: 'instance:spell', location: { zone: 'hand', player: 'self' } } as const;
    const reference = { konamiId: 90002, effectKey: 'activate', revision: '1', domain: 'spellTrap' } as const;
    const effect: DraftQuestion = { kind: 'effect', minimum: 1, maximum: 1, candidates: [
      { id: 'plain', card, label: '試験の魔法', isCardActivation: true,
        effect: { ...reference, printedLabel: null } },
      { id: 'labelled', card, label: '試験の魔法', isCardActivation: true, effectLabel: '①',
        effect: { ...reference, printedLabel: '①' } },
      { id: 'effect', card, label: '試験の魔法', isCardActivation: false, effectLabel: '②',
        effect: { ...reference, effectKey: 'second', printedLabel: '②' } },
      { id: 'unlabelled', card, label: '試験の魔法', effect: { ...reference, printedLabel: null } },
    ] };
    expect(listCandidateRows(effect, base).map(row => row.text)).toEqual(['試験の魔法を発動する',
      '試験の魔法を発動する（①の効果）', '試験の魔法の②の効果', '試験の魔法の効果']);
  });
});
