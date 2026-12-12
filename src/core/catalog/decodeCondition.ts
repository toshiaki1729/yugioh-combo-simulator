import { array, literals, readCount, readString, variants } from '../decoding/decoder';
import type { Decoder, RecordPath } from '../decoding/decoder';
import { fail } from '../decoding/messages';
import { summonMethod } from '../decoding/vocabulary';
import { zone } from '../state/decodeCards';
import { decodeSelector } from './decodeSelector';
import { responseConditions } from './decodeTiming';
import type { Condition } from './definitions';

const actionKind = literals('move', 'summon', 'attach', 'detach', 'reveal', 'draw', 'banishTop',
  'choose', 'declareName', 'shuffle', 'negateActivation', 'negateEffect', 'checkPresence',
  'negateInstance', 'payLifePoints', 'restrict');
const selected = { selector: decodeSelector };
const childInputs: Decoder<unknown[]> = (input, path = []) =>
  Array.isArray(input) ? { ok: true, value: input } : fail('invalid-array', path);
const group = { conditions: childInputs };
const condition = variants('kind', {}, {
  present: { ...selected, minimum: readCount },
  absent: selected, outsideDamageStep: {},
  distinctRaces: { ...selected, minimum: readCount },
  turnPlayer: { side: literals('actor', 'other') },
  controlsNoCards: {}, targetAvailable: { clauseKey: readString, choiceKey: readString },
  ...responseConditions,
  summoned: { ...selected, methods: array(summonMethod) },
  moved: { from: array(zone), to: decodeSelector },
  addedFromDeckToHand: { side: literals('actor', 'other') },
  respondsTo: { operations: array(actionKind) }, all: group, any: group,
  unsupported: { sourceText: readString, evidenceId: readString },
});

type ConditionWork = { input: unknown; path: RecordPath; output: Condition[] } | { leave: unknown };

/** 入れ子の条件を呼び出しスタックの深さに依存せずに読む。 */
export const decodeCondition: Decoder<Condition> = (input, path = []) => {
  const roots: Condition[] = [];
  const work: ConditionWork[] = [{ input, path, output: roots }];
  const ancestors = new Set<unknown>();
  while (work.length) {
    const entry = work.pop()!;
    if ('leave' in entry) {
      ancestors.delete(entry.leave);
      continue;
    }
    if (ancestors.has(entry.input)) return fail('cyclic-condition', entry.path);
    const result = condition(entry.input, entry.path);
    if (!result.ok) return result;
    const value = result.value;
    if (value.kind !== 'all' && value.kind !== 'any') {
      entry.output.push(value);
      continue;
    }
    const children: Condition[] = [];
    entry.output.push({ kind: value.kind, conditions: children });
    ancestors.add(entry.input);
    work.push({ leave: entry.input });
    for (let i = value.conditions.length - 1; i >= 0; i--) {
      work.push({ input: value.conditions[i], path: [...entry.path, 'conditions', i],
        output: children });
    }
  }
  return { ok: true, value: roots[0] };
};

