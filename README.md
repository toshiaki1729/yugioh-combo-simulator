# 展開ルート精査ツール

知っている遊戯王の先攻展開を一手ずつ入力し、手札誘発をどこで受けると何を失うかを比べるツールです。PC で入力し、スマートフォンで閲覧できます。

試験的な開発段階のため、更新すると保存したデータや書き出したファイルを読み込めなくなったり、判定が変わったりすることがあります。

## 始め方

公開版を使うときは、公開先の URL（`https://<site>.web.app`）を開きます。

ローカルで起動するとき（Node.js は 22.22.2 以降の 22 系、24.15.0 以降の 24 系、または 26 系）:

1. 依存パッケージをインストールします。

   ```powershell
   npm ci
   ```

2. 起動して、表示された URL（`http://localhost:5173/`）を開きます。

   ```powershell
   npm run dev
   ```

## ドキュメント

- [使い方と仕組み](docs/how-it-works.md)
- [公開と運用の手順](docs/setup.md)（Firebase への公開、更新、巻き戻し、データの復元）
- [Firestore storage protocol](docs/firestore.md)（開発者向け、英語）

## 出典とライセンス

カードデータ: [yaml-yugi](https://github.com/DawnbrandBots/yaml-yugi)（AGPL-3.0）。カードテキスト © Studio Dice/SHUEISHA, TV TOKYO, KONAMI。本アプリは非公式のファンメイドツールです。

本アプリのライセンスは **AGPL-3.0-or-later** です。ライセンス本文は [LICENSE](LICENSE) を参照してください。
