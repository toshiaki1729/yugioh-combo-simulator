import { isObject, type Decoder } from '../decoding/decoder';
import { fail } from '../decoding/messages';

/** キーをデータとして扱い、空欄の表示名は入力時点で報告する。 */
export const decodeOptionLabels: Decoder<Record<string, string>> = (input, path = []) => {
  if (!isObject(input)) return fail('invalid-object', path);
  const labels: [string, string][] = [];
  for (const [key, label] of Object.entries(input)) {
    if (typeof label !== 'string') return fail('invalid-string', [...path, key]);
    if (!label.trim()) return fail('blank-description', [...path, key]);
    labels.push([key, label]);
  }
  return { ok: true, value: Object.fromEntries(labels) };
};
