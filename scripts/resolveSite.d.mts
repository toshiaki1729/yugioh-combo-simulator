/** Firebase Hosting の API が返すサイト（使う項目だけ）。 */
export interface HostingSite {
  name?: unknown;
  defaultUrl?: unknown;
  type?: unknown;
  appId?: unknown;
}

/** `firebase hosting:sites:list --json` の出力から、サイトの一覧を取り出す。読めなければ undefined。 */
export function parseSiteList(output: string): HostingSite[] | undefined;

/** 既定のサイトの ID と公開先のドメイン。既定のサイトがなければ undefined（作る必要がある）。 */
export function findDefaultSite(sites: readonly HostingSite[]):
  { id: string; domain: string } | undefined;

/** 手順 4 と手順 8 で使う値を、画面に出す行にする。 */
export function describeSite(site: { id: string; domain: string }): string[];

/** `--json` の出力から Firebase CLI のエラーの文を取り出す。JSON のエラーでなければ、出力をそのまま返す。 */
export function readCliError(output: string): string;

/** サイトの一覧を読んだ結果。読めなければ Firebase CLI のエラーの文を持つ。 */
export type SiteListResult =
  | { sites: HostingSite[]; error?: undefined }
  | { sites?: undefined; error: string };

/** Firebase CLI の呼び出し。 */
export interface HostingCli {
  listSites(projectId: string): SiteListResult;
  createSite(projectId: string): boolean;
}

/**
 * 既定のサイトを確かめ、なければ作成する。cli は Firebase CLI の呼び出し（テストでは差し替える）。
 * 失敗したときは、理由と、Firebase CLI のエラーの文（あれば）を返す。
 */
export function resolveSite(projectId: string, cli: HostingCli):
  { site?: { id: string; domain: string }; reason?: string; cliError?: string };
