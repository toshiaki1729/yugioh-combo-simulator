import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { BASELINE_BRANCH_ID, compareBookBranch, getBookBranchName, getBookRevision,
  listBookChoices, listBookResponsePoints,
  openBookBranch, type BookEditor } from '../../src/moves';
import { valueOf } from '../core/helpers/branchRoute';
import { academy, beast, burnish, diactorus, fineMelt, graflare, litera, maecenas, medius } from '../fixtures/routes/artmageScenario';
import { checkNegatedSearch, checkPath, rows } from '../fixtures/trials/caseList';
import { checkManualMaiden } from '../fixtures/trials/manualMaiden';
import { runMedius, vandalism } from '../fixtures/trials/medius';
import { placeAcademy, runTerminus } from '../fixtures/trials/terminus';
import { activateScale, runVidrium } from '../fixtures/trials/vidrium';
import { activate, droll, findCard, maiden, openTrial, nervedo, terminus, vidrium } from '../fixtures/trials/trialBook';
import { inspectAction } from './chainScene';
import { select } from './draftScene';
import { instance } from './routeChoices';
import { checkMediusResponses, checkRevivedFusion, checkVidriumResponses } from './trialControls';
import { checkMediusTriggers, checkVidriumTriggers } from './trialTriggers';
import { checkNoAddControl, checkOptionalAddition } from './trialNoAdd';
import { commitDraft, playBook } from './windowForkScene';

it('T126 gives each step a window and each contract row an owner, source, evidence and reachable prerequisites', () => {
  const ledger = JSON.parse(readFileSync(new URL('../rulesLedger/ledger.json', import.meta.url), 'utf8'));
  const findings = new Set(ledger.findings.map((finding: { id: string }) => finding.id));
  const cases = new Map(rows.map(row => [row.id, row]));
  const order = ['T127', 'T129', 'T130', 'T131', 'T134', 'T137', 'T128', 'T133', 'T136', 'T132', 'T135'];
  // 盤面を用意するだけでは、未実装の判定や状態を代替できない。
  const substitutes = [
    'negatedEffects [T131:negation]',
    'synthetic send/search [T128:terminus]',
    'synthetic add responder [T133:droll]',
    'synthetic no-add effect [T133:droll]',
    'synthetic targeted negation [T132:veiler]',
  ];
  expect(cases.size).toBe(rows.length);
  for (const row of rows) {
    expect(row.id).toMatch(/^T[123]-[SWQRUC]\d{2}$/);
    expect(order, row.id).toContain(row.owner);
    expect(row.goal, row.id).toMatch(/^(A|[LB] T\d+)$/);
    expect(row.evidence).toMatch(/^[DWCU]$/);
    expect(row.owner === 'T135', row.id).toBe(row.evidence === 'U');
    if (row.control !== '—') expect(row.control).toMatch(/→ T\d+$/);
    for (const field of Object.values(row)) expect(field, row.id).toBeTruthy();
    const stage = order.indexOf(row.owner);
    const replacement = order.indexOf(row.control.split(' → ')[1]);
    for (const id of row.prerequisites) {
      const prerequisite = cases.get(id);
      expect(prerequisite, row.id).toBeDefined();
      const needed = order.indexOf(prerequisite!.owner);
      if (needed > stage) expect(replacement, row.id).toBeGreaterThanOrEqual(needed);
    }
    if (/^[^-]+-[RQW]/.test(row.id)) {
      const mechanisms = row.needsSlices.split(' ');
      if (row.evidence === 'W') expect(mechanisms, row.id).toContain('T127:responses');
      const later = [];
      for (const mechanism of mechanisms) {
        expect(mechanism, row.id).toMatch(/^T\d+:[a-z-]+$/);
        const needed = order.indexOf(mechanism.split(':')[0]);
        expect(needed, row.id).toBeGreaterThanOrEqual(0);
        if (needed <= stage) continue;
        expect(replacement, row.id).toBeGreaterThanOrEqual(needed);
        const tag = '[' + mechanism + ']';
        const named = substitutes.some(name => name.endsWith(tag) && row.control.includes(name));
        expect(named, row.id + ' ' + mechanism).toBe(true);
        later.push(tag);
      }
      expect(row.control.match(/\[[^\]]+\]/g) ?? [], row.id).toEqual(later);
    }
    if (row.id.includes('-W')) {
      const vector = row.trial === 'T2' ? /^[YN?M]{2}$/ : /^[YN?M]{3}$/;
      if (row.expected !== 'X') {
        expect(row.expected, row.id).toMatch(vector);
        const required = { T1: 'T127', T2: 'T133', T3: 'T132' }[row.trial]!;
        expect(stage, row.id).toBeGreaterThanOrEqual(order.indexOf(required));
      }
      if (row.observed !== 'X' && row.observed !== 'archive blocked') {
        expect(row.observed, row.id).toMatch(vector);
        if (row.expected !== 'X') expect(row.observed, row.id).toHaveLength(row.expected.length);
      }
    }
    if (row.ledger !== '—') {
      for (const finding of row.ledger.split(' ')) expect(findings.has(finding), row.id).toBe(true);
    }
    if (row.id.includes('-S')) expect(cases.has(row.id.replace('-S', '-W'))).toBe(true);
  }
});

function checkFork(original: BookEditor, reply: BookEditor, zones: string[], removed: (string | number)[],
  added: (string | number)[], interruptions: string[]) {
  const { catalog, getCard } = original.session;
  const reopened = valueOf(openBookBranch(reply.book, original.ref.id, catalog, getCard));
  expect(reopened.session.state).toEqual(original.session.state);
  expect(reply.ref.id).not.toBe(original.ref.id);
  const against = original.ref.id === BASELINE_BRANCH_ID ? 'baseline' : 'parent';
  const model = valueOf(compareBookBranch(reply.book, reply.ref.id, against));
  expect(model.interruptions).toEqual({ before: interruptions[0], after: interruptions[1] });
  const pin = { ...original.ref, tip: original.session.nodes.at(-1)!.executable.id };
  expect(model.baseline).toEqual(pin);
  expect(model.after.landing?.[against]).toEqual(pin);
  expect(model.before?.ref).toEqual(original.ref);
  expect(model.before?.name).toBe(getBookBranchName(valueOf(getBookRevision(original.book, original.ref))));
  expect(model.differences?.zones.map(row => row.zone).sort()).toEqual(zones.sort());
  expect(model.hand?.reserved).toEqual({ added: [], removed: [] });
  for (const key of ['removed', 'added'] as const) {
    expect(model.hand?.available[key].map(({ identity }) =>
      identity.kind === 'known' ? identity.konamiId : identity.kind)).toEqual(key === 'removed' ? removed : added);
  }
  for (const [side, editor] of [['before', original], ['after', reply]] as const) {
    const manual = editor.session.nodes.flatMap(({ executable }) =>
      executable.processing.mode === 'manual' ? [executable.id] : []);
    expect(model[side]?.landing?.manualNodeIds).toEqual(manual);
    expect(editor.session.nodes.at(-1)!.historical.labels.includes('手動処理を含む')).toBe(manual.length > 0);
    const resources = model.followUps[side]!.cards;
    const available = model[side]!.landing!.cards.filter(card => card.owner === 'self' && card.use !== 'reserved');
    expect(resources).toEqual(available);
  }
  const before = model.before!.landing!.manualNodeIds, after = model.after.landing!.manualNodeIds;
  expect(model.differences?.manualNodeIds).toEqual({
    removed: before.filter(id => !after.includes(id)), added: after.filter(id => !before.includes(id)),
  });
  return reopened;
}

function checkExtension(original: BookEditor, advanced: BookEditor, reply: BookEditor) {
  expect(advanced.session.actions).toHaveLength(original.session.actions.length + 1);
  const { catalog, getCard } = advanced.session;
  expect(valueOf(openBookBranch(advanced.book, reply.ref.id, catalog, getCard)).session.state)
    .toEqual(reply.session.state);
}

it('T1 reproduces the baseline and three Medius forks with manual S49–50 only (R04, Q03–05, C01–03)', () => {
  const trial = runMedius();
  checkRevivedFusion(trial.revived);
  checkMediusResponses(trial);
  checkPath(trial.baseline, 'T1-S23');
  checkPath(trial.ash, 'T1-S41');
  checkPath(trial.impermanence, 'T1-S42');
  checkPath(trial.ogre, 'T1-S62');
  checkPath(trial.defined, 'T1-S63');
  checkPath(trial.spent, 'T1-S39');
  checkMediusTriggers(trial);
  const drawIds = [trial.baseline, trial.ogre].map(line => {
    expect(findCard(line, academy).location).toMatchObject({ zone: 'fieldSpell', face: 'up' });
    for (const [slot, cid] of [diactorus, graflare, litera, fineMelt].entries()) {
      expect(findCard(line, cid).location).toMatchObject({ zone: 'monster', slot, face: 'up', position: 'attack' });
    }
    const manual = line.session.nodes.filter(({ executable }) => executable.processing.mode === 'manual');
    expect(manual.map(({ executable }) => executable.lifecycle.kind), 'T1-C03')
      .toEqual(line === trial.ogre ? ['activate', 'resolve'] : []);
    const draw = line.session.nodes.at(-2)!.executable.clauses.flatMap(clause => clause.operations)
      .find(operation => operation.kind === 'draw');
    const result = draw?.results[0];
    if (result?.kind !== 'unknown') throw Error('Expected unknown draw');
    expect(result.candidates).toHaveLength(line === trial.baseline ? 28 : 26);
    expect(result.candidates.includes(instance(line.session, vandalism))).toBe(line === trial.baseline);
    return result.resultId;
  });
  expect(drawIds[0], 'T1-C03').not.toBe(drawIds[1]);
  for (const reply of [trial.ash, trial.impermanence, trial.ogre]) {
    const destroyed = reply === trial.ogre;
    const opening = reply.session.opening.hand[1].card;
    const discard = reply.session.state.cards.find(card => card.instanceId === opening.instanceId)!;
    expect(discard.identity).toEqual(opening.identity);
    if (destroyed) {
      expect(discard.location.zone).toBe('graveyard');
      expect(findCard(reply, nervedo).location).toMatchObject({ zone: 'extra', face: 'up' });
      expect(findCard(reply, medius).location).toMatchObject({ zone: 'banished', face: 'up' });
      expect(findCard(reply, maiden).location).toMatchObject({ zone: 'extra', face: 'down' });
      for (const cid of [beast, vandalism, burnish, maecenas]) {
        expect(findCard(reply, cid).location.zone).toBe('graveyard');
      }
    } else {
      expect(discard.location).toMatchObject({ zone: 'spellTrap', slot: 0, face: 'down' });
      expect(findCard(reply, medius).location.zone).toBe('monster');
      expect(findCard(reply, beast).location.zone).toBe('deck');
    }
    const original = checkFork(trial.baseline, reply,
      destroyed ? ['graveyard', 'banished', 'extra', 'hand'] : ['graveyard', 'fieldSpell', 'monster', 'hand', 'spellTrap'],
      ['unresolved'], destroyed ? ['unresolved'] : [],
      ['ディアクトロス②、グラフレア③、ファインメルト③、リテラ③、墓地のメセナ②', destroyed ? 'ディアクトロス②、グラフレア③、ファインメルト③、リテラ③、墓地のメセナ②（メディウスは除外）' : 'なし（正体の分からない魔法・罠をセット）']);
    const source = instance(original.session, diactorus);
    const next = inspectAction(original.session, { kind: 'activation', source }, question => {
      if (question.kind === 'effect') return select(question.candidates.find(c => c.effect?.effectKey === 'change-position')!.id);
      if (question.kind === 'windowTiming') return select('pass');
      if (question.kind === 'targets') return select(source);
    });
    checkExtension(original, commitDraft(original, next.draft), reply);
  }
}, 15000);

it('T2-S01–02/S09/S16–18/S35/S44–46, R06/R08, C01–03, S06/S13/S19–20/S25–28/S33–34/S47–48, S23–24/S31–32, W23–24/W31–32 and Q03 preserve the first search and refuse the second before costs', () => {
  const { first, second, skipped, ash } = runTerminus();
  checkPath(skipped, 'T2-S35');
  checkPath(ash, 'T2-S18');
  checkNegatedSearch(ash, 'T2-S46');
  const continued = placeAcademy(ash);
  expect(findCard(continued, academy).location.zone).toBe('fieldSpell');
  expect(findCard(ash, terminus).location.zone).toBe('graveyard');
  expect(findCard(ash, nervedo).location.zone).toBe('deck');
  for (const cid of [medius, vidrium]) {
    expect(findCard(ash, cid).location.zone).toBe('deck');
    expect(findCard(skipped, cid).location.zone).toBe('deck');
  }
  const ashParent = checkFork(first.baseline, ash, ['fieldSpell', 'graveyard', 'monster', 'hand'], [medius, graflare, litera],
    [academy, maecenas, fineMelt], ['墓地のメセナ②', 'なし']);
  const choiceParent = checkFork(first.baseline, second.baseline, ['hand'], [medius], [vidrium],
    ['墓地のメセナ②', '墓地のメセナ②']);
  const choice = valueOf(compareBookBranch(second.baseline.book, second.baseline.ref.id));
  expect(choice.before?.landing?.restrictions).toHaveLength(2);
  expect(choice.differences?.restrictions, 'T2-C01').toEqual({ removed: [], added: [] });
  for (const [parent, reply] of [[ashParent, ash], [choiceParent, second.baseline]]) {
    const advanced = playBook(parent, { kind: 'procedure', procedure: 'normal' },
      { source: instance(parent.session, medius), slot: 1 });
    checkExtension(parent, advanced, reply);
  }
  for (const { baseline, droll, field, summoning } of [first, second]) {
    const isFirst = baseline === first.baseline;
    checkPath(baseline, isFirst ? 'T2-S08' : 'T2-S15');
    checkPath(droll, isFirst ? 'T2-S26' : 'T2-S34');
    checkNoAddControl(field, summoning, droll);
    checkPath(droll, isFirst ? 'T2-S47' : 'T2-S48');
    expect(findCard(droll, maecenas).location.zone).toBe('hand');
    expect(findCard(baseline, maecenas).location.zone).toBe('graveyard');
    expect(findCard(droll, isFirst ? medius : vidrium).location.zone).toBe('hand');
    checkFork(first.baseline, droll, ['graveyard', 'hand'],
      isFirst ? [graflare, litera] : [medius, graflare, litera],
      isFirst ? [maecenas] : [maecenas, vidrium], ['墓地のメセナ②', 'なし（メセナを温存）']);
    const original = valueOf(openBookBranch(droll.book, baseline.ref.id, baseline.session.catalog,
      baseline.session.getCard));
    expect(original.session.state).toEqual(baseline.session.state);
    const advanced = isFirst
      ? playBook(original, { kind: 'procedure', procedure: 'normal' }, { source: instance(original.session, medius), slot: 1 })
      : activateScale(original);
    checkExtension(original, advanced, droll);
  }
  const comparison = valueOf(compareBookBranch(first.droll.book, first.droll.ref));
  expect(first.droll.session.opening).toEqual(first.baseline.session.opening);
  expect(comparison.after.reply).toMatchObject({
    nodeId: first.baseline.session.actions[1].nodeIds.at(-1), konamiId: droll,
  });
  for (const side of ['before', 'after'] as const) {
    const hand = comparison[side]!.landing!.cards.filter(card => card.location.zone === 'hand');
    const expected = side === 'before' ? [beast, medius, graflare, litera] : [beast, medius, maecenas];
    expect(hand.map(card => card.identity), 'T2-C03').toEqual(expect.arrayContaining(
      expected.map(konamiId => ({ kind: 'known', konamiId }))));
    expect(hand).toHaveLength(expected.length);
    const resources = comparison.followUps[side]!;
    const saved = resources.cards.find(card => card.instanceId === instance(first.baseline.session, maecenas));
    expect(saved?.location.zone).toBe(side === 'before' ? 'graveyard' : 'hand');
    const isSearchUnused = resources.unusedEffects!.some(row =>
      row.effect.konamiId === academy && row.effect.effectKey === 'declare-and-search');
    expect(isSearchUnused).toBe(side === 'after');
  }
  expect(second.baseline.ref.id).not.toBe(BASELINE_BRANCH_ID);
  expect(valueOf(compareBookBranch(second.droll.book, second.droll.ref.id)).before?.ref.id).toBe(BASELINE_BRANCH_ID);
});

it('T1-R05 recognizes the described procedure after Ogre with an anonymous Spell/Trap', () => {
  const { recruited } = runMedius();
  checkPath(recruited, 'T1-S32');
  expect(recruited.session.opening.hand[1].card.identity).toMatchObject({
    kind: 'anonymous', attributes: { kinds: ['spell', 'trap'] },
  });
  checkManualMaiden(recruited, 'extra');
}, 15000);

it('T3-R06 distinguishes both trigger orders and the hand release after a described procedure', () => {
  const { start, prefix } = runVidrium();
  checkPath(prefix, 'T3-S09');
  checkManualMaiden(prefix, 'extra');
  checkManualMaiden(start, 'graveyard');
}, 15000);

it('T2 no-add permits a send with an optional search but blocks only the addition', checkOptionalAddition);

it('T3-R01/R02, C01/C02/C05–09 keep the opening and trigger forks in one book and compare both parents and the baseline', () => {
  const { hand, prefix, field, reverse, ash, earlyAsh } = runVidrium();
  const lines = [hand, field, reverse, earlyAsh, ash];
  const book = JSON.parse(JSON.stringify(ash.book));
  expect(Object.keys(book.heads).sort()).toEqual(lines.map(row => row.ref.id).sort());
  for (const { ref, session } of lines) {
    const reopened = valueOf(openBookBranch(book, ref.id, session.catalog, session.getCard));
    expect(reopened.ref).toEqual(ref);
    expect(reopened.session.state).toEqual(session.state);
  }
  expect(hand.session.nodes[0].executable.lifecycle.kind).toBe('procedure');
  expect(field.session.nodes[0].executable.lifecycle).toMatchObject({
    kind: 'activate', link: { effect: { konamiId: vidrium } },
  });
  expect(reverse.session.nodes.slice(0, prefix.session.nodes.length)).toEqual(prefix.session.nodes);
  const fieldNote = 'ノンフィニート②、墓地のメセナ②（グラフレアあり）';
  const handNote = 'ノンフィニート②、墓地のメセナ②';
  const noRecruit = 'ノンフィニート②、墓地のメセナ②（グラフレアなし）';
  const original = checkFork(field, reverse, [], [], [], [fieldNote, fieldNote]);
  checkExtension(original, activate(original, burnish, 'place-or-search'), reverse);
  for (const line of [field, reverse, ash, earlyAsh]) {
    const parent = valueOf(getBookRevision(book, line.ref)).parent;
    expect(parent).toEqual(line === field ? hand.ref : field.ref);
    expect(findCard(line, nervedo).location).toMatchObject({ zone: 'extra', face: 'up' });
    expect(findCard(line, vidrium).location).toMatchObject({ zone: 'extra', face: 'up' });
    expect(findCard(line, graflare).location.zone).toBe(line === ash ? 'deck' : 'monster');
    const zones = ['extra', 'graveyard', 'hand'];
    if (line !== ash) zones.push('monster');
    const baseline = checkFork(hand, line, zones, [vidrium], line === earlyAsh ? [] : [terminus],
      [handNote, line === ash ? noRecruit : fieldNote]);
    checkExtension(baseline, activate(baseline, burnish, 'place-or-search'), line);
  }
  for (const reply of [ash, earlyAsh]) {
    const early = reply === earlyAsh;
    expect(findCard(reply, terminus).location.zone).toBe(early ? 'deck' : 'hand');
    const original = checkFork(field, reply,
      early ? ['graveyard', 'hand'] : ['monster', 'graveyard'], early ? [terminus] : [], [],
      [fieldNote, early ? fieldNote : noRecruit]);
    checkExtension(original, activate(original, burnish, 'place-or-search'), reply);
  }
}, 15000);

it('T3-S04–09/S22–24/S29–31/S37–39, C04 and R05 distinguish both release zones, both trigger orders and responses (S02, S11–12, S15–16, S19, S25–27, S33–34, Q01, Q03)', () => {
  const trial = runVidrium();
  checkPath(trial.hand, 'T3-S03');
  checkPath(trial.field, 'T3-S14');
  checkPath(trial.reverse, 'T3-S18');
  checkPath(trial.impermanence, 'T3-S21');
  checkPath(trial.veiler, 'T3-S24');
  checkPath(trial.veiler, 'T3-S40');
  checkPath(trial.ash, 'T3-S28');
  checkPath(trial.earlyAsh, 'T3-S36');
  checkPath(trial.missed, 'T3-S31');
  checkNegatedSearch(trial.missed, 'T3-S39');
  checkVidriumResponses(trial);
  checkVidriumTriggers(trial);
  expect(findCard(trial.missed, vidrium).location).toMatchObject({ zone: 'extra', face: 'up' });
  expect(findCard(trial.missed, nervedo).location).toMatchObject({ zone: 'monster', slot: 0 });
  expect(findCard(trial.missed, terminus).location.zone).toBe('deck');
  expect(trial.hand.session.opening).toEqual(trial.field.session.opening);
  expect(valueOf(listBookResponsePoints(openTrial([vidrium, maecenas, nervedo], [medius, beast])))).toEqual([]);
  for (const line of [trial.field, trial.reverse]) {
    expect(line.ref.id).not.toBe(BASELINE_BRANCH_ID);
    const procedure = line.session.nodes.find(row => row.executable.lifecycle.kind === 'procedure')!.executable;
    const choices = valueOf(listBookChoices(line, procedure.id));
    expect(choices.map(row => row.choiceKey)).toEqual(['tribute']);
    if (procedure.lifecycle.kind !== 'procedure') throw Error('Missing procedure');
    expect(procedure.lifecycle.triggerOrder?.map(row => row.effect.konamiId))
      .toEqual(line === trial.field ? [maiden, nervedo] : [nervedo, maiden]);
    expect(findCard(line, terminus).location.zone).toBe('hand');
  }
  for (const reply of [trial.impermanence, trial.veiler]) {
    expect(findCard(reply, burnish).location.zone).toBe('deck');
    const original = checkFork(trial.hand, reply, ['spellTrap', 'graveyard'], [], [], ['ノンフィニート②、墓地のメセナ②', 'ノンフィニート②、墓地のメセナ②（セットなし）']);
    checkExtension(original, activate(original, burnish, 'place-or-search'), reply);
  }
}, 15000);
