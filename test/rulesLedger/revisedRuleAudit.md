# 2026 年 12 月 4 日版の差分監査（T118）

基準の更新前は `03af631d1e5ec3773b164692745d6df5318f045f` の `ruleSnapshot.json` です。更新に使った `../OCG Rules/ocg-rules.json` の SHA-256 は `5b9914fab0115fb647ba5c63cb05d48d83faa52b3d6096ccacab6d5f8ebbb2e5` です。全 65 件を比較し、追加・削除は 0 件でした。

| ID | 旧 digest | 新 digest |
| --- | --- | --- |
| B09 | `793543a2354d0b22d12fec15e9e2facdf900fa0d6eca4bff156a3b761588529c` | `2eb33c8483ccafebccce7daa4d90c30aeed06b45d000a7dd770c14fcb74f8c79` |
| B21 | `09a7b0912d2d092c206a7ef3f3853fc549a79f3676a59366a917983b99494b2b` | `6e99353b498521ff1b2384a4af8db4db4a87934f5c48c52497a1026b4147df91` |
| P15 | `36bec7f5fd338b7b42359611cf1805c858f3a6e26630136e5a0b9604d4849c69` | `63998ef92c7413ea6fcc694b5296b52fd25b5f3eac98d19935a3b2482fd6f37d` |

旧版の `get_rule` 応答は T77・T78・T81 の実行記録で確認しました。[新旧の例、出典、関連項目](revisedRuleSources.json) に採録箇所と本文を残しました。

- B09 に機械天使の絶対儀式の例が加わりました。素材の行き先が効果による点は旧版の適用限界にもあります。公式ルールブックと Q&A 6283 を保持し、融合、機械天使の絶対儀式、サラマンドラ・フュージョンの補足の 3 件と関連 P15 が加わりました。
- B21 にサージ自身の特殊召喚と破壊が同時の場合、ウィスカでサージを出してから別のカードを破壊した場合の対照が加わりました。旧版の出典 2 件に、サージとウィスカの補足、Q&A 12153、公式の参考デッキの 4 件が加わりました。関連項目は同じです。
- P15 の旧例 4 件は烙印追放、蘇りし天空神、地獄の暴走召喚、亜空間バトルです。すべて保持し、地獄の暴走召喚に裏側表示の例を加えました。シェイレーン①②、キャトルミューティレーションとヴァリウス、ハルモニアと雪風、揺れる眼差しとライオウ、モンスターレリーフ、メセナ②とデス・クラーケンの例が加わりました。既存の補足 4 件を保持し、19 件の出典と関連 B09 が加わりました。

## 公式資料で確認した範囲

| 例 | 確認した処理 |
| --- | --- |
| モンスターレリーフ | 手札には発動時からレベル 4 が必要。手札に戻った同一個体も選べる。融合モンスター等を選べるが、「手札に戻っていませんので」後段の特殊召喚は行わない。Q&A 11359 のトークン消滅は同じ成功条件の別例で、この監査の融合モンスターの再現には含めない。[本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=5497&request_locale=ja)・[補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=5497&request_locale=ja)・[Q&A 14027](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=14027&request_locale=ja)・[Q&A 10101](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=10101&request_locale=ja)・[Q&A 11359](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=11359&request_locale=ja) |
| キャトルミューティレーションとＶＳ 龍帝ヴァリウス① | 前者の補足は「同時に行われる扱いではありません」。後者の補足は「手札に戻すことに成功した場合」と「同時に行われたことになります」。縮退回路で除外になる後者の発動は Q&A 17188 で可能、後段の特殊召喚は行わない。置換と発動時の対象選択は別の事例として扱う。[キャトル本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=6281&request_locale=ja)・[補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=6281&request_locale=ja)・[ヴァリウス本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=18732&request_locale=ja)・[補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=18732&request_locale=ja)・[Q&A 17188](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=17188&request_locale=ja) |
| 手札への帰還を指定する「手札に戻し、」 | 公式 Q&A 22767 は「融合モンスターである「ドラゴンメイド・ハスキー」を選択する事はできます。」とし、EX デッキに戻った場合は後段を行いません。補足は「手札に戻すことに成功した場合」と同時扱いを明示しています。グランデューク①の Q&A 23611 も「カードを手札に戻せていませんので」と、EX デッキに戻った場合の後段の不適用を説明します。これを受け、2026 年 12 月 4 日に本人は「「発動できる」が「後段の効果は適用できない」に改めます。」と裁定しました。EX モンスターだけでも、メインデッキ由来の対象が他にいても、EX モンスターを選んで発動できます。解決では EX デッキへ戻し、後段を適用しません。旧裁定「フィールドがEXモンスターのみのときには発動できません」と当時の出典は、台帳の `rulingRevision.previous` に残しました。[リラクゼーション本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=14769&request_locale=ja)・[補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=14769&request_locale=ja)・[Q&A 22767](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=22767&request_locale=ja)・[グランデューク本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=17356&request_locale=ja)・[補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=17356&request_locale=ja)・[Q&A 23611](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=23611&request_locale=ja) |
| アルトメギア・メセナ－覚醒－② | 日本語本文は「手札・ＥＸデッキに戻し」。日本語補足の成功条件は「手札に戻すことに成功した場合」で、手札と破壊の同時扱いを明示。アジア英語版本文は “return that monster to the hand/Extra Deck, and if you do, destroy 1 card your opponent controls.” 本人の裁定「メセナは同時です。」に従い、本文が指定するどちらへの帰還でも破壊と同時。ペリペティア①の同種の補足は両方の戻し先を明示する。[日本語本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=21486&request_locale=ja)・[日本語補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=21486&request_locale=ja)・[アジア英語本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=21486&request_locale=ae)・[ペリペティア補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=21841&request_locale=ja) |
| メセナ②の対象消失と相手の場が空になる場合 | デス・クラーケン①の補足は帰還成功を破壊の前提とする。Q&A 23423 は、自分の対象が消えたときは帰還を行えず「そこで処理を完了」、相手の対象が消えたときは帰還まで行う。ドラゴンメイド・リラクゼーションの Q&A 23331 も、対象が先に場を離れたときは「『対象のモンスターを持ち主の手札に戻し』の処理を行えませんので」と説明し、どちらの「●」でも後段を行わない。メセナの破壊先は解決時に選ぶため、解決時に相手の場が空の対照に後者の処理原則を当てはめた。発動前から相手の場が空なら P21・P24 およびイグナイト・バーストの Q&A 15748 が根拠。15748 はメセナの個別 Q&A ではない。メセナの CID で取得できる個別 Q&A は 0 件だった。[デス・クラーケン本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=17048&request_locale=ja)・[補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=17048&request_locale=ja)・[Q&A 23423](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=23423&request_locale=ja)・[Q&A 23331](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=23331&request_locale=ja)・[Q&A 15748](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=15748&request_locale=ja) |
| ティアラメンツ・シェイレーン①② | ①の特殊召喚と手札から墓地への移動は「同時に行われます」。デッキから 3 枚を送る処理はその後。Q&A 23915 は置換で手札の札が除外されたとき、特殊召喚を維持し「デッキの上からカードを3枚墓地へ送る」処理を行わない。②は素材を戻した後、融合召喚し、「これらの処理は同時に行われません」。[本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=17415&request_locale=ja)・[補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=17415&request_locale=ja)・[Q&A 23915](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=23915&request_locale=ja)・[ディメンション・アトラクター補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=14740&request_locale=ja) |
| 調和ノ天救竜、ＶＳ 裏螺旋流雪風① | Q&A 24286 は 6 体を見せてハルモニアが手札から離れたときも「●4体以上」「●6体」を適用。雪風の補足は「上に記載された●から順に」、不能なら次へ進む。1 つ目の「●」内では「ダメージを与えることに成功した場合」に特殊召喚を選べる。ティエラとサプライズ・チェーンの補足も独立した「●」の順序と不能時の扱いを確認する出典。[ハルモニア本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=22533&request_locale=ja)・[補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=22533&request_locale=ja)・[Q&A 24286](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=24286&request_locale=ja)・[雪風本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=19220&request_locale=ja)・[補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=19220&request_locale=ja) |
| 揺れる眼差しとライオウ | Q&A 15561 では 4 枚破壊しても、ライオウが残る間は 2 枚・4 枚のサーチが禁止される。「●3枚以上」でライオウを除外した場合は「●4枚」のサーチが可能。テストの準備盤面は 4 枚の破壊の後からで、数の判定、ダメージ、両プレイヤーの P ゾーンの移動は検査していない。[本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=11850&request_locale=ja)・[補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=11850&request_locale=ja)・[ライオウ補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=7397&request_locale=ja)・[Q&A 15561](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=15561&request_locale=ja) |
| 融合、機械天使の絶対儀式 | 融合の「素材とする処理と融合召喚する処理は同時に行われません」。機械天使の絶対儀式も「同時に行われる扱いではありません」。Q&A 20162 は選択を移動前に行うこと、20163 は EX デッキに戻る墓地の融合・S 素材もリリースの代わりになることを確認する。Q&A 6283 の召喚無効の機会は既存 B09.ResolutionWindow が保持する。[融合本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=4837&request_locale=ja)・[補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=4837&request_locale=ja)・[機械天使の絶対儀式本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=12790&request_locale=ja)・[補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=12790&request_locale=ja)・[Q&A 20162](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=20162&request_locale=ja)・[Q&A 20163](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=20163&request_locale=ja)・[Q&A 6283](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=6283&request_locale=ja) |
| 闇・道化師のペーテン | 補足の「墓地へ送られた時に任意に発動する事ができる効果」を、B09 の素材と召喚の別時点を識別する対照に使った。フィールドから墓地に行っても後の召喚が最後なら発動できない。Q&A 18753 も墓地への移動の後に別の処理がある例を扱う。[本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=6085&request_locale=ja)・[補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=6085&request_locale=ja)・[Q&A 18753](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=18753&request_locale=ja) |
| サラマンドラ・フュージョン③ | 「両方のカードを墓地へ送ることに成功した場合」に「融合召喚扱いで」特殊召喚する。「墓地へ送る処理とエクストラデッキから特殊召喚する処理は同時」。Q&A 17672 と 24071 は②の破壊の代わりの適用に関するため、③の根拠は補足。[本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=19730&request_locale=ja)・[補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=19730&request_locale=ja) |
| サージ②、ウィスカ①、オシリス④ | サージ①の破壊と特殊召喚は同時。②の本文は「このカードがモンスターゾーンに存在する状態で」。ウィスカ①の特殊召喚と破壊は同時でない。Q&A 12153 は別のカードの所在条件の公式例で、「既にモンスターゾーンに表側表示で存在する状態で」出来事が必要。サージ①で自身が出た場合とウィスカ①で先にサージが出た場合の対照は、これらと参考デッキに基づく。[サージ本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=22960&request_locale=ja)・[補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=22960&request_locale=ja)・[ウィスカ本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=22959&request_locale=ja)・[補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=22959&request_locale=ja)・[Q&A 12153](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=12153&request_locale=ja)・[公式参考デッキ](https://www.db.yugioh-card.com/yugiohdb/member_deck.action?cgid=fabfd353f95aa46ee9bcec94df573a88&dno=121&request_locale=en) |
| 烙印追放、蘇りし天空神、地獄の暴走召喚、亜空間バトル | 烙印追放では特殊召喚成功後の融合が任意で別時点。蘇りし天空神①では両者が手札 6 枚まで引く後段が必須で別時点。地獄の暴走召喚では双方同時だが、Q&A 11364 では自分のモンスターを裏側にすると相手側のみ可能な場合がある。亜空間バトルでは「それぞれの『●』の処理は同時に行われません」が、各回の手札・破壊・ダメージは同時。各個別処理の既存の証拠と指摘は P15、P15.OptionalTail、P15.Simultaneous に保持した。[烙印追放補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=17183&request_locale=ja)・[蘇りし天空神補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=17741&request_locale=ja)・[地獄の暴走召喚補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=6542&request_locale=ja)・[Q&A 11364](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=5&fid=11364&request_locale=ja)・[亜空間バトル補足](https://www.db.yugioh-card.com/yugiohdb/faq_search.action?ope=4&cid=22687&request_locale=ja) |

## 既存の行と指摘

| 行 | 2026 年 12 月 4 日版での扱い |
| --- | --- |
| P15 | 後段の適用条件と蘇りし天空神①の必須ドローを保持。前段の処理順と戻し先の成否は独立した行を追加。 |
| P15.OptionalTail | 任意の後段を選ばない対照と、前段が失敗した場合の対照を保持。 |
| P15.Atomic | 処理の途中に発動できない規定と両経路の引用を保持。 |
| P15.Simultaneous | 同時扱いの個別判断と既存の指摘を保持。「し、」「その後」の対照、素材後の召喚、メセナの時点を別行に追加。 |
| P24.Mesena | 発動時から相手の場が空の場合の結論と F-APP-P24-Mesena を保持。Q&A 15748 は必須処理の類例。 |
| C86.21486.recruit-and-protect.r2、同 activation、同 clause:activate-card、同 clause:check-face-up-activation、同 clause:recruit、同 clause:protect-fusion、同 clause:shuffle-after-recruit | ①の 7 行はそれぞれ保持。①の補足はリクルート不成功でも保護が適用されると明記。融合召喚成功直後の保護の期待も保持。 |
| C86.21486.return-and-destroy.r1 | ②全体の発動・解決を保持。P15 の新しい戻し先・同時扱い・対象消失の証拠を接続。 |
| C86.21486.return-and-destroy.r1.activation | 発動要件と F-APP-P24-Mesena、ExtraTargetEmptyField、OpenFastEffect を保持。仮定の手札のみの効果は別行。 |
| C86.21486.return-and-destroy.r1.condition:1 | 墓地で発動する既存の引用を保持。 |
| C86.21486.return-and-destroy.r1.clause:banish | 発動が許される場合の除外と、拒否時に除外しない期待を保持。 |
| C86.21486.return-and-destroy.r1.clause:target | 発動時は自分側だけを対象とし、相手側の破壊先は解決時に選ぶ証拠を保持。 |
| C86.21486.return-and-destroy.r1.clause:return-and-destroy | 返す先がどちらでも同時に破壊する既存期待を保持。消失・偽の不発・相手側の候補消失の差分は既存指摘へ接続。 |
| B09、B09.RitualTribute、B09.FusionRecipe、B09.MaterialLocations、B09.ProperRitualSource、B09.ResolutionWindow、B09.FusionSource | すべての ID と従来の出典・引用・指摘を保持。今回の材料処理順、別時点、融合召喚扱いは追加行。 |
| B21、B21.WhenEvent、B21.Simultaneous、B21.MandatoryWhen | 任意の「時」、任意の「場合」、最後の同時処理、強制の「時」と直接チェーンの区別を保持。出来事発生時の所在を追加行。 |

退役は 0 件。発動時の空の相手フィールドと、適法な発動後に相手の場が空になった解決は別の盤面で確認した。

## 第 2 回の確認

| 指摘 | 変更と証拠 |
| --- | --- |
| 1 | モンスターレリーフはメインモンスターゾーンをすべて埋め、帰還で空いた枠だけに特殊召喚しました。揺れる眼差しで除外と最後のサーチの順により結果が変わる試行を `P15.BlockOrder` にも引用しました。ハルモニアは S モンスター 6 体を用意し、手札から離れた本人に特殊召喚を適用する入力を両経路で拒否することを確認しました。 |
| 2 | サラマンドラ・フュージョン③は炎の剣士に装備済みの準備盤面で、融合素材に「炎の剣士」と記す極炎の剣士（19727）を使用しました。融合扱いの指定の省略を拒否する試行を保持し、引用行の期待をこの区別に絞りました。[極炎の剣士本文](https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=19727&request_locale=ja) |
| 3 | `B09.RitualEventTiming` はリリースの実行時点に絞りました。サラマンドラ・フュージョン③は `B09.TreatedAsFusionSendRequirement` の独立した試験で、装備魔法が先に除外された場合と、禁じられた聖槍が装備先に適用された場合を確認しました。墓地送りを失敗と記録すると特殊召喚は提示されず、失敗のまま特殊召喚を直接記録すると拒否されました。準備盤面は③による移動だけを制限し、装備処理や聖槍の発動は試験範囲に含めません。同時扱いの指摘は T102 に残しました。 |
| 4 | サージ②にサーチ節とデッキのウィスカを用意しました。ウィスカ①の発動に先立つ破壊は再現せず、縮小した①の解決の出来事に対する②の扱いを調べたと再現手順に明記しました。 |
| 5 | ＶＳ 裏螺旋流雪風①でラゼンを見せ、400 ダメージの節を操作なしで applied とした記録に絞りました。双方で相手 LP が変わらずラゼンが特殊召喚されました。 |
| 6 | EX のみと混在の両盤面でハスキーを選んだ発動が、下書きと直接確定で「合法」でした。既存 T90 指摘の ID は保持し、新しい引用テストで閉じました。後段を行わずハスキーを EX デッキへ戻す解決は両経路が拒否するため、既存 T107 指摘 `F-R118-RedirectedReturn` に追加しました。 |
| 7 | シェイレーンは置換なしの入力と、同じ盤面で未定義の行き先を指定した直接記録を検証しました。アトラクター適用中の盤面を表現できず、その比較は実行していません。 |
| 8 | モンスターレリーフの必須召喚を省く記録を双方が受理する試行を `F-APP-P26-OutcomeGrounding` に追加しました。 |
| 9 | メセナ②の発動前から、各応答者の強制脱出装置をセットしました。発動後にセットを追加せず、強制脱出装置をチェーン 2 として確定しました。 |
| 10 | `P15.MesenaLostTarget` と `F-C86.21486.return-and-destroy.r1.HandReturn` に公式 Q&A 23331 を追加しました。 |

## 再実行

`npx vitest run test/rulesLedger/revisedProcessing.test.ts --configLoader runner --maxWorkers=4` は引用する正しい動作を実行する。`npx vitest run --config test/rulesLedger/revisedResolution.config.mts --configLoader runner --maxWorkers=4 --reporter verbose` は未解決の指摘の現状を表示する。後者の設定は通常の Vitest の収集とは独立している。

いずれも準備盤面と定義済みの発動・解決を使う。メセナの手札・EX デッキへの帰還、対象が先に場を離れた場合の不適用、相手のカードだけが消えた場合の帰還は、適切に記録しても双方で「自動判定未対応」になった。有効な破壊を省略する節と、帰還を行わず破壊だけを行う節も同じ判定で通った。これらの現在値は正しい裁定の引用テストに数えない。

支配側や手札枚数の違いで発動が先に拒否されない盤面を使い、手順を開始する前の状態が拒否で変化しないことも調べた。`fillMonsters` は使っていない。

## 判定を外した対照

作業ツリーを変更せず、一度に 1 か所を Vitest の変換時に変更して対象の引用テストを実行した。

| 変更 | 引用テストで確認した差 |
| --- | --- |
| `applyClauses.ts` で節の照合順を維持し、解決の実行順だけを逆にする | P15.TextOrder は特殊召喚先が埋まったままで `field-slot-occupied`、P15.BlockOrder と P15.BlockReevaluation の共通テストはライオウが残ったままで `restriction-violated` になり、2 件とも失敗。 |
| `bindClauses.ts` で節の並び順を検査しない | P15.BlockOrder の逆順の記録を受理して失敗。 |
| `applySummon.ts` で素材移動より先に召喚先へ置く | B09.FusionMaterialOrder と B09.RitualMaterialOrder がいずれも `field-slot-occupied` になって失敗。 |
| `relocateCard.ts` で移動制限を検査しない | P15.BlockReevaluation のライオウが残る対照でサーチを確定して失敗。 |
| `bindActions.ts` で `treatedAs` の一致を検査しない | B09.TreatedAsFusion の融合扱いを削った記録を受理して失敗。 |
