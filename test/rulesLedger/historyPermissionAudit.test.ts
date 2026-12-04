import { expect, it } from 'vitest';
import { applyNode, type Condition, type GameState } from '../../src/core';
import { bindPermissionSource } from '../../src/core/history/checkSource';
import { checkPermissionConditions } from '../../src/core/history/permissionConditions';
import { valueOf } from '../core/helpers/branchRoute';
import { clause as outcome } from '../core/helpers/historyNodes';
import { at, clause, definition, reference, withEffects } from '../moves/draftScene';
import { paperScene as scene } from './historyAuditScene';
import { directActivation, fieldSpellTrap, prepareCard, spellTrapActivation } from './activationAuditScene';

const evidence = { id: 'audit-permission', context: { format: 'OCG' }, capturedOn: '2026-12-04',
  kind: 'application', isUnconfirmed: false, derivedFrom: [], premises: [],
  url: 'https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=17381&request_locale=ja',
} as const;

it('separates automatic, uncertain and manual hand-activation permission [V83.permissionConditions.checkPermissionConditions.wrapper.S5f561499db77012e] [V83.permissionConditions.checkPermissionConditions.failNode.1] [V83.permissionConditions.checkPermissionConditions.failNode.2] [V83.permissionConditions.checkPermissionConditions.failNode.3] [V83.permissionConditions.checkPermissionConditions.object.1] [V83.applyClauses.prepareClauses.object.2]', () => {
  const selector = { zones: ['fieldSpell'], side: 'actor', relation: 'effectSource' } as const;
  const present = { kind: 'present', minimum: 1, selector } as const;
  const absent = { kind: 'absent', selector } as const;
  const hand = { kind: 'absent', selector: { side: 'other', zones: ['hand'] } } as const;
  const fact = { ...present, selector: { ...selector, attributes: { archetypes: ['test'] } } };
  const unread = { kind: 'unsupported', sourceText: '試験用の未確認条件', evidenceId: evidence.id } as const;
  const cases: readonly [Condition | undefined, string | undefined, string, phase?: 'main1' | 'battle'][] = [
    [undefined, undefined, '合法'], [present, undefined, '合法'],
    [absent, 'permission-condition-unmet', '条件を満たさない'],
    [hand, 'permission-zone-unknown', '情報不足'],
    [fact, 'selector-fact-unknown', '情報不足'],
    [{ kind: 'present', minimum: 1,
      selector: { zones: ['deck'], side: 'other', konamiIds: [90001] } },
    'deck-presence-unknown', '情報不足'],
    [unread, 'permission-condition-manual', '自動判定未対応'],
    [{ kind: 'outsideDamageStep' }, 'battle-step-unknown', '情報不足', 'battle'],
    [{ kind: 'outsideCounterTrapResponse' }, 'trap-subtype-unknown', '情報不足'],
    [{ kind: 'respondedResolution', actions: [{ kind: 'draw' }] },
      'responded-resolution-unknown', '情報不足'],
  ];
  for (const [condition, code, status, phase = 'main1'] of cases) {
    const base = scene();
    const [, , source, precedingTrap, provider] = base.opening.hand.map(entry => entry.card.instanceId);
    const responds = code === 'trap-subtype-unknown' || code === 'responded-resolution-unknown';
    const prior = { ...spellTrapActivation(90003, 'spellTrap', 'open'), canActivateOnSetTurn: true };
    const priorDef = code !== 'responded-resolution-unknown' ? prior : { ...prior, clauses: [...prior.clauses, {
      key: 'unread', phase: 'resolution', isMandatory: true, capability: 'unsupported',
      choices: [], sourceText: unread.sourceText, evidenceId: evidence.id,
    } as const] };
    const spell = { ...spellTrapActivation(90002, 'hand', 'open'),
      timing: { opportunity: responds ? 'linkResponse' : 'open', phases: [phase] } } as const;
    const grant = definition([], { konamiId: 90004, domain: 'spellTrap',
      timing: { opportunity: 'continuous', phases: [phase] },
      evidenceIds: [evidence.id], conditions: condition ? [condition] : [],
      permitsQuickPlayFromHand: { sourceZones: ['fieldSpell'], selector: { side: 'actor', zones: ['hand'] } },
    });
    const field = { ...fieldSpellTrap(0, 'up'), zone: 'fieldSpell',
      occurrenceId: 'occurrence:permission' } as const;
    const prepared = prepareCard(base, provider, field);
    const route = withEffects(responds
      ? prepareCard(prepared, precedingTrap, fieldSpellTrap(0, 'down', 'opponent'), 1)
      : prepared, spell, grant, priorDef);
    const catalog = { ...route.catalog, evidence: [evidence], cards: route.catalog.cards.map(card => {
      if (card.konamiId === spell.konamiId) return { ...card, isQuickPlaySpell: true };
      if (card.konamiId === prior.konamiId && responds) return { ...card, isCounterTrap: undefined };
      return card;
    }) };
    let state: GameState = { ...route.state, phase, turnPlayer: 'opponent' };
    if (responds) {
      const from = at(state.cards.find(card => card.instanceId === precedingTrap)!);
      const priorNode = directActivation(state, precedingTrap, priorDef, 'opponent', [
        outcome('place', 'activation', { kind: 'move', card: from, reason: 'place', cause: 'rule',
          to: fieldSpellTrap(0, 'up', 'opponent') }),
      ], 'preceding-trap');
      state = valueOf(applyNode(state, priorNode, catalog));
    }
    const sourceCard = state.cards.find(card => card.instanceId === source)!;
    const node = directActivation(state, source, spell, 'self', [
      outcome('place', 'activation', { kind: 'move', card: at(sourceCard), to: fieldSpellTrap(0, 'up'),
        reason: 'place', cause: 'rule' }),
    ]);
    if (node.lifecycle.kind !== 'activate') throw new Error('Expected activation');
    const link = { ...node.lifecycle.link, handActivationPermission: {
      source: { instanceId: provider, occurrenceId: field.occurrenceId }, effect: reference(grant),
    } };
    const recorded = { ...node, lifecycle: { ...node.lifecycle, link } };
    const bound = bindPermissionSource(state, link);
    const before = structuredClone(state);
    expect(checkPermissionConditions(state, recorded, undefined, catalog)).toBeUndefined();
    const issue = checkPermissionConditions(state, recorded, bound, catalog);
    if (responds) {
      const known = { ...catalog, cards: catalog.cards.map(card => card.konamiId === prior.konamiId
        ? { ...card, isCounterTrap: false, effects: [code === 'trap-subtype-unknown' ? prior : {
          ...prior, clauses: [...prior.clauses, clause('draw', { kind: 'draw', count: 1 }, { phase: 'resolution' })],
        }] } : card) };
      expect(applyNode(state, recorded, known)).toMatchObject({ ok: true, judgment: { status: '合法' } });
    }
    const manual = { ...recorded, processing: { mode: 'manual', committedAt: node.id,
      playerChoice: '手札から発動します。', evidenceNote: '許可の根拠を記録しました。',
      evidenceIds: [evidence.id], remainingUnknowns: [],
    } } as const;
    if (!code) {
      expect(issue).toBeUndefined();
      expect(applyNode(state, recorded, catalog)).toMatchObject({ ok: true, judgment: { status } });
    } else if (condition === unread) {
      expect(issue).toMatchObject({ ok: false, status, diagnostic: { code } });
      expect(applyNode(state, recorded, catalog)).toMatchObject({ ok: false, status,
        diagnostic: { code: 'manual-required' },
      });
      const accepted = applyNode(state, manual, catalog);
      expect(accepted).toMatchObject({ ok: true, judgment: { status, finding: { code },
        evidenceIds: [evidence.id] }, value: { manualNodeIds: [node.id] } });
      if (!accepted.ok) throw new Error(accepted.diagnostic.reason);
      expect(applyNode(state, accepted.executable, catalog, 'replay')).toEqual(accepted);
    } else {
      expect(issue).toMatchObject({ ok: false, status, diagnostic: { code } });
      for (const input of [recorded, manual]) {
        expect(applyNode(state, input, catalog)).toMatchObject({ ok: false, status,
          diagnostic: { code },
        });
      }
    }
    expect(state).toEqual(before);
    if (!code) expect(valueOf(applyNode(state, recorded, catalog)).cards
      .find(card => card.instanceId === source)?.location.zone).toBe('spellTrap');
  }
});
