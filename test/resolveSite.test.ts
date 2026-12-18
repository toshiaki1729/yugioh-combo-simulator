import { describe, expect, it } from 'vitest';
import {
  describeSite, findDefaultSite, type HostingSite, parseSiteList, readCliError, resolveSite,
  type SiteListResult,
} from '../scripts/resolveSite.mjs';

// hosting:sites:list --json の出力の形（result.sites）を、サイトの状態ごとに作る。
function makeOutput(sites: object[]) {
  return JSON.stringify({ status: 'success', result: { sites } }, null, 2);
}

function makeSite(id: string, type: string, extra: object = {}) {
  return { name: `projects/my-project/sites/${id}`, defaultUrl: `https://${id}.web.app`, type,
    ...extra };
}

// Firebase CLI の代わり。一覧の結果を順に返し、作成を頼まれた回数を数える。
function makeCli(lists: SiteListResult[], isCreated = true) {
  const calls = { list: 0, create: 0 };
  const cli = {
    listSites: () => lists[calls.list++] ?? { error: 'unexpected' },
    createSite: () => {
      calls.create += 1;
      return isCreated;
    },
  };
  return { cli, calls };
}

const defaultSite: HostingSite = makeSite('my-project', 'DEFAULT_SITE');

describe('公開先のサイトを確かめる', () => {
  it.each([
    ['created by the console or by enabling Authentication, with the project ID',
      [makeSite('my-project', 'DEFAULT_SITE')], 'my-project'],
    ['created when the project ID was already taken as a site ID',
      [makeSite('my-project-1a2b3', 'DEFAULT_SITE')], 'my-project-1a2b3'],
    ['created by the add-app flow and linked to the web app',
      [makeSite('my-project', 'DEFAULT_SITE', { appId: '1:123:web:abc' })], 'my-project'],
    ['listed after another site of the project',
      [makeSite('other-site', 'USER_SITE'), makeSite('combo-sim-9z8y7', 'DEFAULT_SITE')],
      'combo-sim-9z8y7'],
  ])('uses the default site %s', (_case, sites, id) => {
    expect(findDefaultSite(parseSiteList(makeOutput(sites))!)).toEqual({ id, domain: `${id}.web.app` });
  });

  it.each([
    ['no site exists yet', []],
    ['only other sites exist (deploy would create a new default site)',
      [makeSite('other-site', 'USER_SITE')]],
  ])('asks to create the site when %s', (_case, sites) => {
    expect(findDefaultSite(parseSiteList(makeOutput(sites))!)).toBeUndefined();
  });

  it('takes the domain from the default URL the API reports', () => {
    const site = { ...makeSite('my-project', 'DEFAULT_SITE'), defaultUrl: 'https://my-project.web.app/' };
    expect(findDefaultSite([site])).toEqual({ id: 'my-project', domain: 'my-project.web.app' });
    const { defaultUrl, ...withoutUrl } = site;
    expect(defaultUrl).toBeDefined();
    expect(findDefaultSite([withoutUrl])).toEqual({ id: 'my-project', domain: 'my-project.web.app' });
  });

  it('reads the list after other output, and refuses output that is not a site list', () => {
    const output = `Some notice\n${makeOutput([makeSite('my-project', 'DEFAULT_SITE')])}\n`;
    expect(parseSiteList(output)).toHaveLength(1);
    expect(parseSiteList('Error: Failed to authenticate')).toBeUndefined();
    expect(parseSiteList('{"status":"error","error":"no"}')).toBeUndefined();
    expect(parseSiteList('{ broken')).toBeUndefined();
  });

  it('shows the message of the CLI error that --json writes to the standard output', () => {
    const output = JSON.stringify({ status: 'error', error: 'Failed to authenticate, have you run firebase login?' });
    expect(readCliError(output)).toBe('Failed to authenticate, have you run firebase login?');
    expect(readCliError('{"status":"error","error":{"message":"HTTP Error: 403"}}')).toBe('HTTP Error: 403');
    expect(readCliError('  npm error could not determine executable to run\n')).toBe(
      'npm error could not determine executable to run');
    expect(readCliError('')).toBe('');
  });

  it('uses the default site without creating one', () => {
    const { cli, calls } = makeCli([{ sites: [defaultSite] }]);
    expect(resolveSite('my-project', cli)).toEqual({ site: { id: 'my-project', domain: 'my-project.web.app' } });
    expect(calls).toEqual({ list: 1, create: 0 });
  });

  it('creates the default site when there is none and reads the list again', () => {
    const { cli, calls } = makeCli([{ sites: [] }, { sites: [defaultSite] }]);
    expect(resolveSite('my-project', cli).site).toEqual({ id: 'my-project', domain: 'my-project.web.app' });
    expect(calls).toEqual({ list: 2, create: 1 });
  });

  it('passes on the CLI error when the list cannot be read', () => {
    const { cli, calls } = makeCli([{ error: 'Failed to authenticate' }]);
    expect(resolveSite('my-project', cli)).toEqual({ cliError: 'Failed to authenticate',
      reason: 'サイトの一覧を読み込めませんでした。'
        + '上に表示されたエラーと、npx firebase login でログインしているかどうかを確認してください。' });
    expect(calls.create).toBe(0);
  });

  it('stops when the site cannot be created', () => {
    const { cli } = makeCli([{ sites: [] }], false);
    expect(resolveSite('my-project', cli)).toEqual({
      reason: 'サイトを作成できませんでした。上に表示されたエラーを確認してください。' });
  });

  it('tells a failed second read apart from a list that still has no default site', () => {
    const failed = makeCli([{ sites: [] }, { error: 'HTTP Error: 503' }]).cli;
    expect(resolveSite('my-project', failed)).toEqual({ cliError: 'HTTP Error: 503',
      reason: 'サイトは作成できましたが、サイトの一覧を再読み込みできませんでした。上に表示されたエラーを'
        + '確認してから、npm run hosting:site -- my-project をもう一度実行してください。' });
    const empty = makeCli([{ sites: [] }, { sites: [] }]).cli;
    expect(resolveSite('my-project', empty)).toEqual({
      reason: '既定のサイトを確認できませんでした。Firebase コンソールの「Hosting」でサイトを確認してください。' });
  });

  it('prints the values that steps 4 and 8 use', () => {
    expect(describeSite({ id: 'my-project-1a2b3', domain: 'my-project-1a2b3.web.app' })).toEqual([
      '公開先のサイト ID: my-project-1a2b3',
      '公開先のドメイン: my-project-1a2b3.web.app',
      '手順 4 の承認済みドメイン: my-project-1a2b3.web.app',
      '手順 4 のリダイレクト URI: https://my-project-1a2b3.web.app/__/auth/handler',
      '手順 8 の VITE_FIREBASE_AUTH_DOMAIN: my-project-1a2b3.web.app',
    ]);
  });
});
