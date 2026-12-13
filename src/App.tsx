import { loadCardDb } from './carddb/loadCardDb';
import { loadAuthoredCatalog } from './catalog/loadAuthoredCatalog';
import type { RandomSource } from './core';
import type { CardSearchProps } from './ui/cards/CardSearch';
import { EditorWorkspace, type EditorStorageProps } from './ui/EditorWorkspace';
import './App.css';

const APP_NAME = "展開ルート精査ツール";
const APP_DESCRIPTION = "知っている遊戯王の先攻展開を一手ずつ入力し、手札誘発をどこで受けると何を失うかを比べられるツールです。";
const CARD_DATA_URL = 'https://github.com/DawnbrandBots/yaml-yugi';
const CARD_TEXT_NOTICE =
  'カードテキスト © Studio Dice/SHUEISHA, TV TOKYO, KONAMI。本アプリは非公式のファンメイドツールです。';
const VERSION_PATTERN = /^v\d+\.\d+\.\d+(?:\+\d+)?$/u;

/** 読み込み処理と初手の乱数。省けば本番のものを使う。 */
export type AppProps = Partial<CardSearchProps> & EditorStorageProps & { random?: RandomSource };

/** アプリ全体の枠（見出し・本文・フッター）を描く。読み込み処理と乱数はテストで差し替えられる。 */
export default function App({
  loadCards = loadCardDb, loadAuthored = loadAuthoredCatalog, random, ...storage
}: AppProps) {
  const version = getAppVersion(import.meta.env.VITE_APP_VERSION);
  const sourceUrl = getSourceUrl(import.meta.env.VITE_SOURCE_URL);
  return (
    <div className="App">
      <header className="App-header">
        <h1>{APP_NAME}</h1>
      </header>
      <main className="App-main">
        <p>{APP_DESCRIPTION}</p>
        <EditorWorkspace {...storage} loadCards={loadCards} loadAuthored={loadAuthored}
          random={random} />
      </main>
      <footer className="App-footer">
        <p>
          カードデータ: <a href={CARD_DATA_URL}>yaml-yugi</a>（AGPL-3.0）。
          {CARD_TEXT_NOTICE}
        </p>
        {version && <p>バージョン: {version}</p>}
        <p>{sourceUrl
          ? <a href={sourceUrl}>本アプリのソースコード（AGPL-3.0-or-later）</a>
          : '本アプリのライセンス: AGPL-3.0-or-later'}</p>
      </footer>
    </div>
  );
}

function getAppVersion(value: string | undefined): string | undefined {
  return value && VERSION_PATTERN.test(value) ? value : undefined;
}

function getSourceUrl(value: string | undefined): string | undefined {
  return value?.startsWith('https://') ? value : undefined;
}
