import { describe, expect, it } from 'vitest';
import { CARD_DB_PATH, loadCardDb } from '../../src/carddb/loadCardDb';

const file = {
  version: 1,
  generatedAt: '2026-11-23T00:00:00Z',
  cards: [{ konamiId: 10, name: '試験用カード', kinds: ['monster'] }],
};

function respondWith(body: string, status = 200) {
  const requested: string[] = [];
  const fetchFile = async (url: string) => {
    requested.push(url);
    return new Response(body, { status });
  };
  return { fetchFile, requested };
}

describe('loadCardDb', () => {
  it('fetches the card data file and returns the decoded data', async () => {
    const { fetchFile, requested } = respondWith(JSON.stringify(file));
    expect(await loadCardDb(fetchFile)).toEqual({ ok: true, value: file });
    expect(requested).toEqual(['./data/cards.ja.json']);
    expect(CARD_DB_PATH).toBe('./data/cards.ja.json');
  });

  it('reports a network error in Japanese', async () => {
    const fetchFile = async () => {
      throw new TypeError('Failed to fetch');
    };
    expect(await loadCardDb(fetchFile)).toEqual({
      ok: false, code: 'card-db-network-error',
      reason: 'cards.ja.json を読み込めませんでした。通信の状態を確かめて、ページを開き直してください。',
    });
  });

  it('reports an HTTP error with its status', async () => {
    const { fetchFile } = respondWith('not found', 404);
    expect(await loadCardDb(fetchFile)).toEqual({
      ok: false, code: 'card-db-http-error',
      reason: 'cards.ja.json を読み込めませんでした（HTTP 404）。',
    });
  });

  it('reports a file that is not JSON', async () => {
    const { fetchFile } = respondWith('<!doctype html>');
    expect(await loadCardDb(fetchFile)).toEqual({
      ok: false, code: 'card-db-invalid-json',
      reason: 'cards.ja.json の内容を JSON として読み取れません。',
    });
  });

  it('passes through the decoder reason for a malformed file', async () => {
    const card = { ...file.cards[0], level: '4' };
    const { fetchFile } = respondWith(JSON.stringify({ ...file, cards: [card] }));
    expect(await loadCardDb(fetchFile)).toEqual({
      ok: false, code: 'invalid-card-field',
      reason: 'cards.ja.json のカード（CID 10）から「level」を読み取れません。',
    });
  });
});
