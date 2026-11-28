import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { decodeSpecialSummonList, fetchSpecialSummonList, specialSummonPath } from '../../scripts/specialSummonList.mjs';

const source = 'https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=1&request_locale=ja&other=16&rp=100';
let directory: string;
let target: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'combo-special-'));
  await mkdir(join(directory, 'data-src'));
  target = join(directory, specialSummonPath);
  await writeFile(target, 'previous snapshot');
});
afterEach(() => rm(directory, { recursive: true }));

it.each(['http-error', 'network-error'])('stops before fetching the list on yaml-yugi %s', async mode => {
  const cardsPath = join(directory, 'data-src', 'cards.json');
  await writeFile(cardsPath, 'previous card data');
  const script = new URL('../../scripts/fetch-cards.mjs', import.meta.url);
  const run = spawnSync(process.execPath, ['--input-type=module', '--eval', `
    globalThis.fetch = async url => {
      console.log(url);
      if (process.argv[2] === 'network-error') throw new Error('offline');
      return new Response(null, { status: 503 });
    };
    await import(process.argv[1]);
  `, script.href, mode], { cwd: directory, encoding: 'utf8' });
  expect(run.status).toBe(1);
  expect(run.stdout.trim().split(/\r?\n/)).toEqual(['https://dawnbrandbots.github.io/yaml-yugi/cards.json']);
  expect(await readFile(target, 'utf8')).toBe('previous snapshot');
  expect(await readFile(cardsPath, 'utf8')).toBe('previous card data');
});

async function fetchSamples(lastPage: string) {
  let page = 0;
  return fetchSpecialSummonList(target, async (url, options) => {
    page++;
    expect(page).toBeLessThanOrEqual(2);
    expect(url).toBe(source + '&page=' + page);
    expect(options?.signal).toBeInstanceOf(AbortSignal);
    const sample = page === 1 ? 'consistent' : lastPage;
    return new Response(await readFile(new URL(`./samples/${sample}.html`, import.meta.url), 'utf8'));
  });
}

it('saves sorted CIDs and provenance after checking every page', async () => {
  expect(await fetchSamples('lastPage')).toEqual({ ok: true, pages: 2, total: 3 });
  const list = JSON.parse(await readFile(target, 'utf8'));
  expect(list).toEqual({ source, checkedAt: expect.any(String), pages: 2, total: 3, cids: [90001, 90002, 90003] });
  expect(new Date(list.checkedAt).toISOString()).toBe(list.checkedAt);
  expect(decodeSpecialSummonList(list)).toEqual({ ok: true, value: { checkedAt: list.checkedAt, cids: list.cids } });
});

it.each([
  ['missingLabel', 'list-card-count'],
  ['rangeMismatch', 'list-range-mismatch'],
  ['duplicate', 'list-duplicate-cid'],
])('rejects %s and preserves the previous snapshot', async (sample, code) => {
  expect(await fetchSamples(sample)).toMatchObject({ ok: false, code });
  expect(await readFile(target, 'utf8')).toBe('previous snapshot');
});

it('rejects a damaged saved list before conversion', () => {
  const list = { source, checkedAt: '2026-11-23T00:00:00Z', total: 2, pages: 1, cids: [1, 2] };
  for (const changes of [{ source: '' }, { checkedAt: 'unknown' }, { pages: 0 }, { total: 1 },
    { cids: [2, 2] }, { cids: [2, 1] }, { cids: [1, null] }]) {
    expect(decodeSpecialSummonList({ ...list, ...changes })).toMatchObject({ ok: false, code: 'list-invalid-file' });
  }
});
