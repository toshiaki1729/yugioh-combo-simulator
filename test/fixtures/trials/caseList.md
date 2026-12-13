# T126 · Trial contract at 2ba1e41

This file is the test input and the row-by-row report. IDs include the trial number. Follow **Needs** backwards from a landing to reconstruct its actions. S = one recorded player action, W = response opportunity or an explicitly closed gap after that action, R = rule or control, Q = consumer check, U = screen, C = comparison. Shared steps have one ID. An S resolution includes the final close and cleanup when the last link resolves. Passes are implicit in the following action. All nodes including passes and closes are committed separately in the direct check.

**Evidence at acceptance** is cumulative with the expected column. D = draft and direct commit agree on the stated result, clauses and card positions, replay the result and refuse the nearest illegal input without mutation. W = independently verify the stated vector through warned and unwarned lists, eligibility, fork and direct commit, including absences. C = land both, reopen and extend the original, check interruptions, hand, follow-ups, zones and manual labels against the named revision. U = keyboard and mouse screen test and built PC run in both schemes. **Screen** gives T135's assertion, “result” means show the expected result in that row, “marks” means offer exactly the Y responses and no others as playable. “—” means no screen check. **Control** is the only permitted substitute until the named slice supplies the path. “—” requires the real path. **Goal** is the trial milestone, A = automatic, L = labeled manual followed by the later owner. A for a comparison or screen means the function works including any L rows. B followed by the fixing task means blocked at the milestone until that fix. No planned milestone blocker. L identifies an explicitly manual recording and its later owner. A screen row can require automatic presentation of 「自動判定未対応」 without claiming an automatic legality verdict. Recheck observations when implementing a row.

**Observed** codes are composer historical findings, verified against direct commit. UC = unnamed-cards, RU = responded-resolution-unknown, OK = binding-complete, NS = move-not-evaluated (no core judgment), TR = activation-not-evaluated, AC = activation-applicability-unsupported, FE = field-entry-unsupported, BU = binding-unsupported, PR = procedure-not-evaluated, PD = description-processed. OK is 「合法」 and RU and UC are 「情報不足」. The remaining action codes are 「自動判定未対応」. An asterisk means explicit 「手動処理」. Without an asterisk the record is automatic even when its judgment is unsupported. A bare code means the stated movement occurred. PD* supplies only the operations and notes stated, without a definition. A failed clause or a voluntarily skipped draw does not establish negation or prohibition. Screen observations come only from .haori/decisions.md, 2026-12-12 「試行 1 を組み立てた版で通した」 on the separate partial deck.

**Sources** are the local paper OCG snapshot ../Card MCP Server/data/cards.sqlite. Numbers are cards.id, card.text or pendulumText and supplement (rulings.id = negative CID for original supplement). Q numbers are rulings.id including question and body. B/P codes refer to the pinned test/rulesLedger snapshot. Hand = .haori/decisions.md 2026-12-05 「手札からもできる」, resolving the narrower wording of 22138's supplement. Memo = ../Combo Mockup/展開ルートメモ/展開ルートメモ_獄神アルトメギア_メディウス1枚＋魔法罠1枚初動.json and 展開ルート一覧_メディウス1枚＋魔法罠1枚初動.txt, item numbers. Concept = ../Combo Mockup/concept/メディウスと魔法罠の初動判定.md steps 1–7 and branches, and 展開ルート精査ツールの要件.md comparison examples. Author = .haori/decisions.md 2026-12-12, trial 1 decisions quoted below. Manual = Plan, player-described effects without a machine-readable resolution. Plan = .haori/project.md, Part R — trials first, and comparison contract. No MD ruling is inferred. Ledger IDs refer to test/rulesLedger/ledger.json, related cases only, no closure claimed.

**Windows.** Y = can, N = cannot, ? = undecidable, M = manual-only, X = no intervening opponent opportunity. For optional triggers the point before declaring them is a fork *declining* those triggers, never permission to interrupt an ordered trigger group. Vectors cover additional activations subject to the recorded costs, field and usage. After an opponent link they assume the author passes. The response query assumes the opponent holds each queried card, including a second copy. It does not validate an opponent deck (Plan, The opponent’s side). Droll2 = this explicit timing control assumes another copy at CL2 or CL3 after a pass, before the first Droll resolves. 9279 has no once-per-turn limit, and the addition is still in the preceding chain (9279 supplement, Q24256). The limit of one in data/deckRules.json, copyLimits 9279, effective 2026-10-01, constrains deck registration. A second copy would be unavailable in a deck registered under that list. Sources for every W include Q24174 and the listed trap texts and supplements, plus the cited originating S row. Ash needs the immediately preceding effect, including a possible draw but excluding a Set, a recovery from the GY or a summon from hand (12950, Q23996, Q24162). Ogre destroys without negating and needs a field source already in play (11708, Q15063). Impermanence from hand needs an empty field and a valid non-negated target (13631). Veiler needs an eligible opposing effect monster in Main Phase (8933). Droll needs an actual addition in the preceding chain, outside Draw Phase (9279, Q24256). A window on a later add is a new opportunity. X denotes absence of a window, not a vector. “archive blocked” means neither response list is readable after commit. W49 in trial 1 expects ? for Ash on a player description, although Ash matches the actual printed effect (defined control W63).

**Names.** M = メディウス 21419, B = 獄神獣 21423, D = ディアクトロス 21443, A = 学都 21465, G = グラフレア 21421, L = リテラ 21422, F = ファインメルト 21420, U = バーニッシュ 21469, C = メセナ 21486, J = アルトメギア・ヴァンダリズム－襲撃－ 21468, N = ネルヴェド 22520, H = 乙女 22138 (kana アルトメギア＝ノンフィニート), V = ヴィードリウム 22519, T = テルミナス 22565. GY = Graveyard. EX+ = face-up Extra Deck. All summons here are face-up attack, first vacant Main Monster Zone or the slot named. Set U face-down in slot 0. Reveal and shuffle after searches, shuffle after deck recruits and Sets. No opponent hand trap is registered.

**Decks and openings.** Trial 1 uses artmage-doomz revision trial-1, partial 40, one each M B A G U C L F N J, one anonymous Spell/Trap and 29 unregistered, Extra D H, no side. Only this trial replaces one unregistered slot of revision 1 with J. Opening M and that Spell/Trap available, three unregistered reserved. Trials 2 and 3 share artmage-terminus-vidrium, partial 40, one each M B A G U C L F N T V and 29 unregistered, Extra D H, no side. Only priority controls replace the fifth opening card with a synthetic Quick-Play Spell and register it instead of one unregistered slot.

**Trial 1 decisions.** Memo 39 — 「不明のまま (Recommended)」. Exclude items 40–44. Earlier example for Ash and Impermanence — 「召喚権を消費し、残りで使える手札が魔法罠1枚の想定なので、これ以上できる行動は素引きの無限泡影をセットしてエンドするくらいです。」 Keep the anonymous instance. Ogre — 「メモの別の箇所の形だと続くが弱くなるので、セットは学都にする必要があります。」 and 「獄神獣と学都の線を最後まで」. H① CL1 Sets A, N② CL2 recruits B. No ゼグレド line. Counting — 「ノンフィニートとリテラが盤面に残っている場合、相手ターンの融合で妨害が増えます」「リテラとノンフィニートもそれぞれ1妨害以上と数えてよいですし、墓地にあるメセナも非常に重要な妨害です」. The notes identify resources, without promising simultaneous use or an available Fusion target outside this fixture.

**Trial 1 final answer (2026-12-12).** 「1. 分岐については概ねこの案で良いです 2. 仮定は必要ないです。最初に捨てたものがメセナなら、適当にヴァンダリズムあたりをサーチすればよいです。ノンフィニート召喚や学都のコストは魔法罠なら何でも良いので。 3. 無限泡影は例として挙げただけなので、魔法罠の正体が確定していない場合の妨害は0ですね。」

**Trial 1 search order (2026-12-12).** 「4でメセナを加えてますが、実践ではヴァンダリズムのほうが良いですね。グラフレアからバーニッシュ、バーニッシュからメセナを加えることで、デッキが1枚圧縮されるので、最後のファインメルトのドローで手札誘発などテーマ外のカードを引き込みやすくなります」

The opening Spell/Trap stays anonymous on every line. S41 and S42 Set it for zero recorded disruptions. After H returns for M② and B + M fuse into D, the player manually checks the discarded card's name and chooses J for B③. No identity premise is recorded. S63 and R04 show why automatic verification fails. S51 discards J for G. G Sets U, which adds C. To keep existing IDs stable, S64–65 and their windows follow S56 before S57. Discard C for L, recover it at S58 and discard it again for F. The Deck goes from 35 to 26 before the unknown draw (remove N, B, A, J, G, U, C, L, F), then to 25. Searching L directly with U would leave 27 before the draw.

**Trials 2 and 3 settled by the author on 2026-12-12 (`.haori/decisions.md`).** Trial 2 uses T A C F available and B reserved, send N from Deck, retain M or V, activate A and discard C for G, summon F and draw L, or keep C and omit the draw after Droll. Stop on Ash. Trial 3 uses V C N available, M B reserved, discard C, use the left scale, summon N from hand, take T, use H then N as first field order and reverse it for the sibling. Recruit G and Set U. Try Impermanence and Veiler on hand-line H, Ash on V and separately on field-line N. The author also confirmed the landing notes for both trials on 2026-12-12 (`.haori/decisions.md`).

**Trial 1 landing notes.** Base1 = 「ディアクトロス②、グラフレア③、ファインメルト③、リテラ③、墓地のメセナ②」. Ogre1 = 「ディアクトロス②、グラフレア③、ファインメルト③、リテラ③、墓地のメセナ②（メディウスは除外）」. Set1 = 「なし（正体の分からない魔法・罠をセット）」.

**Trial 2 and 3 landing notes confirmed on 2026-12-12 (`.haori/decisions.md`).** Zero = 「なし」. Search2 = 「墓地のメセナ②」. Saved2 = 「なし（メセナを温存）」. Hand3 = 「ノンフィニート②、墓地のメセナ②」. Field3 = 「ノンフィニート②、墓地のメセナ②（グラフレアあり）」. NoSet3 = 「ノンフィニート②、墓地のメセナ②（セットなし）」. NoG3 = 「ノンフィニート②、墓地のメセナ②（グラフレアなし）」. C rows give parent → child, shared prefix through the anchor, first difference, and notes in that order. On child forks keep the baseline comparison as well. T136 must pin parent id, revision and tip, show a missing landing, and preserve the recorded comparison after correction.

**Needs slices.** Every R, Q and W row lists the slices supplying the mechanisms tested on its board. Each entry names the slice and the specific requirement. T127:responses covers the warned and unwarned lists, eligibility, forks and direct commits (W evidence), even when the result is absence. T127:costs covers refusals before payment. Existing draft, replay, archive and T55 comparison infrastructure needs no new slice. T135 supplies U evidence only. A single-card Q row can be accepted before the full W vector. A prepared prefix can supply a board or a link. Only a named substitute with the matching [slice:mechanism] tag in Control can replace a later mechanism. The arrow names when the actual path replaces that control. The no-add effect used before T133 requires T131's real no-add state. It substitutes only for the Droll definition.

**Controls and later work.** A control named “Prefix” uses the exact board through the specified Needs rows, with their card locations, pending links, usage and restrictions. Build that prefix using today's fixture or a prepared board. The arrow names the slice that replaces the control. S01 in trial 1 already commits, so T135 owns only how its unsupported result is presented. T1-S49–50 stay labeled manual under T108 because a note cannot establish the discarded card’s identity. T1-S63 and R04 check the defined alternative independently. T135 verifies the fully composed route in every case. A consumer test restricted to one trap needs only that trap’s verdict. The W row owns the complete vector. The ordinary and prohibiting Quick-Play controls require synthetic definitions at T130. T3 uses only V P① ●1. The alternative ●2 remains manual outside the trials (T128, 2026-12-12 PLAN 25 point 6). No row requests its implementation.

**Revived M (T1-S46–48).** The through route applies M②'s departure replacement at revival. The current B② uses that occurrence as Fusion Material automatically. `checkRevivedFusion` also tests the incorrect Graveyard destination directly.

**T134 trial clauses.** In trial 1 only S49–50 use manual processing. The baseline and both Set lines have no manual moves. G Sets U automatically on both lines that summon G, so Ash cannot respond at W12 or W53. The six FE entries (T1-S08/S43, T2-S03/S10/S21/S29) are automatic activations of A. Placement succeeds and A resolves face-up. The entry warning is for A①'s separate additional Normal Summon permission (T103), never used in these trials.

**T128 paths.** Trial 2 uses a resolution choice fork for V. The Ash sequences use the recorded definitions. T2-S44–46 and T3-S37–39 also retain separate manual controls in trialResponses.test.ts. There the described link leaves Ash timing undecidable (RU), and the skipped clause now replays. The synthetic send/search controls named for T130 have been replaced with the actual T effect. Trial 3 uses the defined scale, P effect and monster trigger. T136 forks both H and N trigger orders in the same route book.

**T137 regression controls.** R05 in trial 1 and R06 in trial 3 are additional manual inputs for the automatic H procedure. A in these rows refers to recognizing and checking the procedure. The player's description remains PD*. Both controls use the incremental manual questions, with discard and release entered separately as costs and no materials selected at the Special Summon prompt. `checkManualMaiden` checks the recorded material, events, usage, replay, undo and both trigger orders.

For this chainless procedure the manual cost answer corresponds to the definition's `rule` payment. An effect answer contradicts that procedure. The player can either release the card separately or select it once as the summon's material. Both inputs record a rule discard followed by a Special Summon with one material. The release event precedes the summon in a separate group. The material counts as a Fusion Material and the summon shares the usage limit with Fusion Summons, while its method stays `special`.

## 1 · メディウス · Ash / Impermanence / Ogre

| ID | Needs | Owner | Card / effect / clause | Expected | Source | Observed | Ledger | Evidence | Screen | Control | Goal | Needs slices |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| T1-S01 | — | T135 | 21419 normal | Record Normal Summon M slot 0 and offer ①. At milestone show 「自動判定未対応」 with checked facts until T94 judges Normal Summons | 21419 Concept 1 B07 | NS | — | U | Show M and 「自動判定未対応」 | — | A | — |
| T1-W01 | S01 | T127 | 21419 normal | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | Prefix T1-S01 → T135 | A | T127:responses |
| T1-S02 | S01 | T130 | 21419 on-summon | CL1 after summon, use once, choose at resolution | 21419 | OK | — | D | result | Prefix T1-S01 → T135 | A | — |
| T1-W02 | S02 | T130 | 21419 on-summon | YYY | 12950 13631 11708 Q24174 | YYY | — | W | marks | — | A | T127:responses T130:preceding |
| T1-S03 | S02 | T134 | 21419 select/summon | B from Deck slot 1 | 21419 21423 | OK | — | D | result | — | A | — |
| T1-W03 | S03 | T127 | 21419 select/summon | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | Prefix T1-S03 → T134 | A | T127:responses |
| T1-S04 | S03 | T129 | 21423 fusion-summon | ② with legal pair present | 21423 21443 Memo 9 corrected | OK | F-C86.21423.fusion-summon.r2.Materials | D | result | Prefix T1-S03 → T134 | A | — |
| T1-W04 | S04 | T129 | 21423 fusion-summon | NYY | 12950 13631 11708 Q24174 | NYY | — | W | marks | Prefix T1-S04 → T134 | A | T127:responses T129:fusion |
| T1-S05 | S04 | T129 | 21423 verify-materials/artmage-pair + 21443 fusion-materials | B + M to GY, Fusion Summon D slot 0 | 21423 21443 B09 | OK | F-C86.21443.fusion-materials.r1.ProcedureData | D | result | Prefix T1-S04 → T134 | A | — |
| T1-W05 | S05 | T127 | 21423 verify-materials/artmage-pair + 21443 fusion-materials | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | Prefix T1-S05 → T134 | A | T127:responses |
| T1-S06 | S05 | T130 | 21423 search-spell-trap | GY trigger ③ from field, not Deck | 21423 | OK | F-C86.21423.search-spell-trap.r2.Trigger | D | result | Prefix T1-S05 → T134 | A | — |
| T1-W06 | S06 | T127 | 21423 search-spell-trap | YYN | 12950 13631 11708 Q24174 | YYN | — | W | marks | Prefix T1-S06 → T134 | A | T127:responses |
| T1-S07 | S06 | T134 | 21423 check-graveyard-names/search | A to hand, no same name in GY | 21423 | OK | F-C86.21423.search-spell-trap.r2.GraveyardName | D | result | — | A | — |
| T1-W07 | S07 | T127 | 21423 check-graveyard-names/search | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | Prefix T1-S07 → T134 | A | T127:responses |
| T1-S08 | S07 | T134 | 21465 activate-field-spell | A to Field Zone | 21465 | FE | — | D | result | — | A | — |
| T1-W08 | S08 | T127 | 21465 activate-field-spell | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | Prefix T1-S08 → T134 | A | T127:responses |
| T1-S09 | S08 | T134 | 21465 activate-field-spell | A stays face up | 21465 | OK | — | D | result | — | A | — |
| T1-W09 | S09 | T127 | 21465 activate-field-spell | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | Prefix T1-S09 → T134 | A | T127:responses |
| T1-S10 | S09 | T134 | 21465 declare-and-search/discard/declare | Discard opening Spell/Trap, declare G | 21465 | OK | — | D | result | — | A | — |
| T1-W10 | S10 | T127 | 21465 declare-and-search/discard/declare | YYY | 12950 13631 11708 Q24174 | YYY | — | W | marks | Prefix T1-S10 → T134 | A | T127:responses |
| T1-S11 | S10 | T131 | 21465 search/summon-limit | Add G, restrict Special Summons from outside the Extra Deck to 「アルトメギア」 monsters and 無垢なる者 メディウス | 21465 | OK | — | D | result | Prefix T1-S10 → T134 | A | — |
| T1-W11 | S11 | T127 | 21465 search/summon-limit | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | Prefix T1-S11 → T134 | A | T127:responses |
| T1-S12 | S11 | T134 | 21421 summon-and-set | G in hand, A on field | 21421 | OK | — | D | result | — | A | — |
| T1-W12 | S12 | T134 | 21421 summon-and-set | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | — | A | T127:responses T134:clauses |
| T1-S13 | S12 | T134 | 21421 summon/select-set-zone/set-spell-trap | G slot 1, then Set U | 21421 | OK | F-C86.21421.summon-and-set.r4.Zone | D | result | — | A | — |
| T1-W13 | S13 | T127 | 21421 summon/select-set-zone/set-spell-trap | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | Prefix T1-S13 → T134 | A | T127:responses |
| T1-S14 | S13 | T134 | 21469 place-or-search/activate-from-set | Activate Set Normal Spell U | 21469 B16 | OK | — | D | result | — | A | — |
| T1-W14 | S14 | T127 | 21469 place-or-search/activate-from-set | YYN | 12950 13631 11708 Q24174 | YYN | — | W | marks | Prefix T1-S14 → T134 | A | T127:responses |
| T1-S15 | S14 | T134 | 21469 check-academy/search | A present, add C, U to GY | 21469 Q24162 | OK | F-C86.21469.place-or-search.r3.Branch | D | result | — | A | — |
| T1-W15 | S15 | T127 | 21469 check-academy/search | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | Prefix T1-S15 → T134 | A | T127:responses |
| T1-S16 | S15 | T134 | 21465 declare-and-search/discard/declare | Discard C, declare L | 21465 | OK | — | D | result | — | A | — |
| T1-W16 | S16 | T127 | 21465 declare-and-search/discard/declare | YYY | 12950 13631 11708 Q24174 | YYY | — | W | marks | Prefix T1-S16 → T134 | A | T127:responses |
| T1-S17 | S16 | T131 | 21465 search/summon-limit | Add L, restriction continues | 21465 | OK | — | D | result | Prefix T1-S16 → T134 | A | — |
| T1-W17 | S17 | T127 | 21465 search/summon-limit | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | Prefix T1-S17 → T134 | A | T127:responses |
| T1-S18 | S17 | T134 | 21422 summon-and-recover | L in hand with A | 21422 | OK | — | D | result | — | A | — |
| T1-W18 | S18 | T127 | 21422 summon-and-recover | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | Prefix T1-S18 → T134 | A | T127:responses |
| T1-S19 | S18 | T134 | 21422 summon/recover | L slot 2, then return C from GY | 21422 | OK | — | D | result | — | A | — |
| T1-W19 | S19 | T127 | 21422 summon/recover | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | Prefix T1-S19 → T134 | A | T127:responses |
| T1-S20 | S19 | T134 | 21465 declare-and-search/discard/declare | Discard recovered C, declare F | 21465 | OK | — | D | result | — | A | — |
| T1-W20 | S20 | T127 | 21465 declare-and-search/discard/declare | YYY | 12950 13631 11708 Q24174 | YYY | — | W | marks | Prefix T1-S20 → T134 | A | T127:responses |
| T1-S21 | S20 | T131 | 21465 search/summon-limit | Add F, restriction continues | 21465 | OK | — | D | result | Prefix T1-S20 → T134 | A | — |
| T1-W21 | S21 | T127 | 21465 search/summon-limit | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | Prefix T1-S21 → T134 | A | T127:responses |
| T1-S22 | S21 | T134 | 21420 summon-and-draw | F in hand with A | 21420 | OK | — | D | result | — | A | — |
| T1-W22 | S22 | T127 | 21420 summon-and-draw | YYN | 12950 13631 11708 Q24174 | YYN | — | W | marks | Prefix T1-S22 → T134 | A | T127:responses |
| T1-S23 | S22 | T134 | 21420 summon/draw | F slot 3, draw one unknown, A D G L F, Base1 | 21420 Concept 7 Memo 39 | OK | F-C86.21420.target-protection.r2.Protection | D | result | — | A | — |
| T1-W23 | S23 | T127 | 21420 summon/draw | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | Prefix T1-S23 → T134 | A | T127:responses |
| T1-S24 | S02 | T127 | 12950 quick-response/hand-cost | CL2 discard Ash | 12950 21419 | OK | — | D | result | Prefix T1-S02 → T130 | A | — |
| T1-W24 | S24 | T127 | 12950 quick-response/hand-cost | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | Prefix T1-S24 → T130 | A | T127:responses |
| T1-S25 | S24 | T127 | 12950 response | Negate CL1 effect only | 12950 | OK | — | D | result | Prefix T1-S24 → T130 | A | — |
| T1-W25 | S25 | T130 | 12950 response | X | 12950 13631 11708 Q24174 | X | — | W | no fork | — | A | T127:responses T130:events |
| T1-S26 | S25 | T130 | 21419 on-summon | No recruit, M stays, Spell/Trap retained | 12950 21419 | OK | — | D | result | — | A | — |
| T1-W26 | S26 | T127 | 21419 on-summon | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | Prefix T1-S26 → T130 | A | T127:responses |
| T1-S27 | S02 | T127 | 13631 negate-monster/activate-from-hand/target | CL2 place Trap targeting M | 13631 | OK | — | D | result | Prefix T1-S02 → T130 | A | — |
| T1-W27 | S27 | T127 | 13631 negate-monster/activate-from-hand/target | NNN | 12950 13631 11708 Q24174 | NNN | — | W | marks | Prefix T1-S27 → T130 | A | T127:responses |
| T1-S28 | S27 | T131 | 13631 negate | M effects negated this turn, no column | 13631 Q8398 | OK | — | D | result | — | A | — |
| T1-W28 | S28 | T130 | 13631 negate | X | 12950 13631 11708 Q24174 | X | — | W | no fork | Prefix T1-S28 → T131 | A | T127:responses T130:events |
| T1-S29 | S28 | T131 | 21419 on-summon | M stays negated, no recruit, Trap to GY | 13631 Q8398 | OK | — | D | result | — | A | — |
| T1-W29 | S29 | T127 | 21419 on-summon | NNN | 12950 13631 11708 Q24174 | NNN | — | W | marks | After S29, M in negatedEffects [T131:negation] → T131 | A | T127:responses T131:negation |
| T1-S30 | S02 | T127 | 11708 quick-response/hand-cost | CL2 send Ogre from hand | 11708 | OK | — | D | result | Prefix T1-S02 → T130 | A | — |
| T1-W30 | S30 | T127 | 11708 quick-response/hand-cost | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | Prefix T1-S30 → T130 | A | T127:responses |
| T1-S31 | S30 | T134 | 11708 identify-source/response | Destroy M to GY, no negation | 11708 21419 | OK | — | D | result | — | A | — |
| T1-W31 | S31 | T130 | 11708 identify-source/response | X | 12950 13631 11708 Q24174 | X | — | W | no fork | Prefix T1-S31 → T134 | A | T127:responses T130:events |
| T1-S32 | S31 | T130 | 21419 select/summon | CL1 summons N from Deck slot 0 | 21419 Memo 191 | OK | — | D | result | Prefix T1-S31 → T134 | A | — |
| T1-W32 | S32 | T127 | 21419 select/summon | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | Prefix T1-S32 → T134 | A | T127:responses |
| T1-S33 | S32 | T129 | 22138 discard-and-release/discard/special-summon (tribute) | Discard opening Spell/Trap, release N to EX+, then H slot 0, no chain, proper non-Fusion, material and shared limit | 22138 22520 Q24243 B13 Memo 192 | OK | F-C86.22138.discard-and-release.r1.ProcedureData F-C86.22138.fusion-materials.r1.SharedLimit | D | result | Prefix T1-S32 → T134 | A | — |
| T1-W33 | S33 | T130 | 22138 discard-and-release/discard/special-summon (tribute) | X | 12950 13631 11708 Q24174 | X | — | W | no fork | Prefix T1-S33 → T134 | A | T127:responses T129:maiden T130:order |
| T1-S34 | S33 | T130 | 22138 set-spell-trap | Order H① CL1, N② pending | 22138 Q24174 | OK | — | D | result | Prefix T1-S33 → T134 | A | — |
| T1-W34 | S34 | T130 | 22138 set-spell-trap | X | 12950 13631 11708 Q24174 | X | — | W | no fork | Prefix T1-S34 → T134 | A | T127:responses T129:maiden T130:order |
| T1-S35 | S34 | T130 | 22520 recruit-from-deck-or-extra | N② CL2 from EX+ | 22520 Q24174 | OK | F-C86.22520.recruit-from-deck-or-extra.r2.ExtraEntry | D | result | Prefix T1-S34 → T134 | A | — |
| T1-W35 | S35 | T130 | 22520 recruit-from-deck-or-extra | YYN | 12950 13631 11708 Q24174 | YYN | — | W | marks | Prefix T1-S35 → T134 | A | T127:responses T129:maiden T130:order T130:preceding |
| T1-S36 | S35 | T134 | 22520 verify-recruit/recruit-from-deck | B from Deck slot 1, N stays EX+ | 22520 21423 Author | OK | F-C86.22520.recruit-from-deck-or-extra.r2.Candidate | D | result | — | A | — |
| T1-W36 | S36 | T130 | 22520 verify-recruit/recruit-from-deck | X | 12950 13631 11708 Q24174 | X | — | W | no fork | Prefix T1-S36 → T134 | A | T127:responses T130:events |
| T1-S37 | S36 | T134 | 22138 select-set-zone/set-field | Set A face down in Field Zone, H B, N EX+, M and discard in GY | 22138 Author | OK | F-C86.22138.set-spell-trap.r3.SetType | D | result | — | A | — |
| T1-W37 | S37 | T127 | 22138 select-set-zone/set-field | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | Prefix T1-S37 → T134 | A | T127:responses |
| T1-S38 | S32 | T129 | 22138 discard-and-release | As S33 but order H alone, decline N | 22138 22520 Q24243 B13 | OK | — | D | — | Ogre spent after S32, H only → T134 | A | — |
| T1-W38 | S38 | T130 | H pending | X | Q24174 | X | — | W | — | Ogre spent after S32, H only → T134 | A | T127:responses T129:maiden T130:order |
| T1-S39 | S38 | T130 | 22138 set-spell-trap | H CL1 alone | 22138 Q24174 | OK | — | D | — | Ogre spent after S32, H only → T134 | A | — |
| T1-W39 | S39 | T127 | spent Ogre | NYN | 12950 13631 11708 Q24174 | NYN | — | W | — | Ogre spent after S32, H only → T134 | A | T127:responses |
| T1-S40 | S32 | T130 | 22138 set-spell-trap | Reject face-down H, no Special Summon event | 22138 | Refused before commitment, activation-condition-unmet | F-ACT-B17-TriggerEvent | D | reason before commit | Prefix T1-S32 → T134 | A | — |
| T1-W40 | S40 | T130 | Invalid H link | X | 22138 Q24174 | X | — | W | no fork | Prefix T1-S40 → T134 | A | T127:responses T130:events |
| T1-S41 | S26 | T135 | opening spellTrapSet | Set anonymous opening Spell/Trap face down slot 0, zero disruptions, Set1. Show 「自動判定未対応」 pending T94 | B16 Author | NS | — | U | result | — | A | — |
| T1-W41 | S41 | T127 | opening spellTrapSet | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | After S41, M face up and anonymous card Set → T135 | A | T127:responses |
| T1-S42 | S29 | T135 | opening spellTrapSet | Same anonymous Set, zero disruptions, M remains negated, Set1. Show 「自動判定未対応」 pending T94 | B16 Author 13631 | NS | — | U | result | — | A | — |
| T1-W42 | S42 | T127 | opening spellTrapSet | NNN | 12950 13631 11708 Q24174 | NNN | — | W | marks | After S42, anonymous card Set and M in negatedEffects [T131:negation] → T135 | A | T127:responses T131:negation |
| T1-S43 | S37 | T134 | 21465 activate-field-spell | Activate Set A in Field Zone | 21465 B16 | FE | — | D | result | — | A | — |
| T1-W43 | S43 | T134 | 21465 activate-field-spell | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | — | A | T127:responses T134:clauses |
| T1-S44 | S43 | T134 | 21465 activate-field-spell | A stays face up | 21465 | OK | — | D | result | — | A | — |
| T1-W44 | S44 | T134 | 21465 activate-field-spell | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | — | A | T127:responses |
| T1-S45 | S44 | T134 | 21419 return-and-revive | M② in GY, H can be returned | 21419 | OK | — | D | result | — | A | — |
| T1-W45 | S45 | T134 | 21419 return-and-revive | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | — | A | T127:responses T130:preceding T131:departure T134:clauses |
| T1-S46 | S45 | T131 | 21419 return-monster/revive/banish-on-departure | Return H face down to Extra Deck and revive M slot 0 simultaneously. Banish M on departure | 21419 supplement | OK departure replacement applied on revival | F-C86.21419.return-and-revive.r1.Departure | D | result | H and B on field, M in GY after S45 → T134 | A | — |
| T1-W46 | S46 | T134 | 21419 return-monster/revive/banish-on-departure | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | — | A | T127:responses T131:departure |
| T1-S47 | S46 | T129 | 21423 fusion-summon | B② with B and revived M | 21423 21443 | OK | F-C86.21423.fusion-summon.r2.Materials | D | result | Revived M with departure replacement and B after S46 → T134 | A | — |
| T1-W47 | S47 | T134 | 21423 fusion-summon | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | — | A | T127:responses T129:fusion T130:preceding T131:departure |
| T1-S48 | S47 | T129 | 21423 verify-materials/artmage-pair + 21443 fusion-materials | B to GY, M banished face up instead of GY, D Fusion Summoned slot 0 | 21419 21423 supplement 21443 B09 | OK automatic banishment | F-C86.21443.fusion-materials.r1.ProcedureData | D | result | Revived M with departure replacement and B after S46 → T134 | A | — |
| T1-W48 | S48 | T134 | 21423 verify-materials/artmage-pair + 21443 fusion-materials | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | — | A | T127:responses T129:fusion T131:departure |
| T1-S49 | S48 | T134 | 21423 search-spell-trap | B③ CL1 from GY, manual declaration for unnamed discard, see R04 | 21423 Author Manual | PD* | F-C86.21423.search-spell-trap.r2.Trigger | D | Show 手動処理, opening discard still unnamed | — | L T108 | — |
| T1-W49 | S49 | T134 | 21423 search-spell-trap | ?YN | 12950 13631 11708 Q24174 Manual | ?YN | — | W | marks | — | A | T127:responses T130:preceding T134:clauses |
| T1-S50 | S49 | T134 | 21423 check-graveyard-names/search | Player checks the chosen name differs from the discard. Add J, reveal that copy to the opponent and shuffle | 21423 21468 Author Manual | PD* add J, reveal, shuffle and record the manual name check. Discard remains anonymous | F-C86.21423.search-spell-trap.r2.GraveyardName | D | Show 手動処理, opening discard still unnamed | — | L T108 | — |
| T1-W50 | S50 | T134 | 21423 check-graveyard-names/search | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | — | A | T127:responses T134:clauses |
| T1-S51 | S50 | T134 | 21465 declare-and-search/discard/declare | Discard J and declare G | 21465 | OK | — | D | result | — | A | — |
| T1-W51 | S51 | T134 | 21465 declare-and-search/discard/declare | YYN | 12950 13631 11708 Q24174 | YYN | — | W | marks | — | A | T127:responses |
| T1-S52 | S51 | T131 | 21465 search/summon-limit | Add G, restrict Special Summons from outside the Extra Deck to 「アルトメギア」 monsters and 無垢なる者 メディウス | 21465 | OK | — | D | result | Prefix T1-S51 → T134 | A | — |
| T1-W52 | S52 | T134 | 21465 search/summon-limit | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | — | A | T127:responses |
| T1-S53 | S52 | T134 | 21421 summon-and-set | G① with A on field | 21421 | OK | — | D | result | — | A | — |
| T1-W53 | S53 | T134 | 21421 summon-and-set | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | — | A | T127:responses T130:preceding T134:clauses |
| T1-S54 | S53 | T134 | 21421 summon/select-set-zone/set-spell-trap | G slot 1 and Set U | 21421 | OK | F-C86.21421.summon-and-set.r4.Zone | D | result | — | A | — |
| T1-W54 | S54 | T134 | 21421 summon/select-set-zone/set-spell-trap | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | — | A | T127:responses T134:clauses |
| T1-S55 | S54 | T134 | 21469 place-or-search/activate-from-set | Activate Set U | 21469 B16 | OK | — | D | result | — | A | — |
| T1-W55 | S55 | T134 | 21469 place-or-search/activate-from-set | YYN | 12950 13631 11708 Q24174 | YYN | — | W | marks | — | A | T127:responses T134:clauses |
| T1-S56 | S55 | T134 | 21469 check-academy/search | A present, add C, U to GY | 21469 Q24162 Author | OK | — | D | result | — | A | — |
| T1-W56 | S56 | T134 | 21469 check-academy/search | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | — | A | T127:responses T134:clauses |
| T1-S64 | S56 | T134 | 21465 declare-and-search/discard/declare | Discard C and declare L | 21465 Author | OK | — | D | result | — | A | — |
| T1-W64 | S64 | T134 | 21465 declare-and-search/discard/declare | YYN | 12950 13631 11708 Q24174 | YYN | — | W | marks | — | A | T127:responses T134:clauses |
| T1-S65 | S64 | T131 | 21465 search/summon-limit | Add L, restriction continues | 21465 Author | OK | — | D | result | Prefix T1-S64 → T134 | A | — |
| T1-W65 | S65 | T134 | 21465 search/summon-limit | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | — | A | T127:responses T131:restrictions |
| T1-S57 | S65 | T134 | 21422 summon-and-recover | L① with A on field | 21422 | OK | — | D | result | — | A | — |
| T1-W57 | S57 | T134 | 21422 summon-and-recover | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | — | A | T127:responses T134:clauses |
| T1-S58 | S57 | T134 | 21422 summon/recover | L slot 2 and return C from GY | 21422 | OK | — | D | result | — | A | — |
| T1-W58 | S58 | T134 | 21422 summon/recover | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | — | A | T127:responses T134:clauses |
| T1-S59 | S58 | T134 | 21465 declare-and-search/discard/declare | Discard C again and declare F | 21465 | OK | — | D | result | — | A | — |
| T1-W59 | S59 | T134 | 21465 declare-and-search/discard/declare | YYN | 12950 13631 11708 Q24174 | YYN | — | W | marks | — | A | T127:responses |
| T1-S60 | S59 | T131 | 21465 search/summon-limit | Add F, restriction continues | 21465 | OK | — | D | result | Prefix T1-S59 → T134 | A | — |
| T1-W60 | S60 | T134 | 21465 search/summon-limit | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | — | A | T127:responses |
| T1-S61 | S60 | T134 | 21420 summon-and-draw | F① with A on field | 21420 | OK | — | D | result | — | A | — |
| T1-W61 | S61 | T134 | 21420 summon-and-draw | YYN | 12950 13631 11708 Q24174 | YYN | — | W | marks | — | A | T127:responses T134:clauses |
| T1-S62 | S61 | T134 | 21420 summon/draw | F slot 3, draw one unknown (26 → 25). A D G L F, M banished, N EX+, B J U C and opening Spell/Trap in GY, Ogre1 | 21420 Author | OK draw unknown, 25 left | — | D | result | — | A | — |
| T1-W62 | S62 | T134 | 21420 summon/draw | NYN | 12950 13631 11708 Q24174 | NYN | — | W | marks | — | A | T127:responses T134:clauses |
| T1-S63 | S48 | T130 | 21423 search-spell-trap | Defined B③ control, CL1 after Fusion, Ash can chain | 21423 12950 | UC activation commits, resolution blocked at R04 | — | D | result | B in GY after Fusion S48 → T134 | A | — |
| T1-W63 | S63 | T134 | 21423 search-spell-trap | YYN | 12950 13631 11708 Q24174 | YYN | — | W | marks | — | A | T127:responses T130:preceding T134:clauses |
| T1-R04 | S63 | T134 | 21423 check-graveyard-names | Refuse unproved J selection with unnamed discard, preserve J in Deck, offer manual S49–50 | 21423 Plan | Blocked at defined resolution after S63, draft and direct selector-fact-unknown, B and discard in GY, J in Deck | F-C86.21423.search-spell-trap.r2.GraveyardName | D | result | — | A | T130:events T134:clauses |
| T1-R05 | S32 | T137 | 22138 described procedure after Ogre | Discard unnamed Spell/Trap, release N to EX+, properly Special Summon H to Extra Monster Zone 1, reject missing discard | 22138 22520 Q24243 B13 Manual | PD* with one material and one use, no intervening response, Ash only on N at CL2 | — | D | — | — | A | T127:responses T129:maiden T130:events T130:order T130:preceding T137:manual-procedure |
| T1-R01 | S03 | T131 | 21423 fusion-only-from-extra/limit-extra-summons | Fusion monsters only while B face up and active, ends at S05 or negation | 21423 Q8398 | Fusion allowed, Link blocked until departure or negation | — | D | restriction | B active/negated after S03 → T134 | A | T129:fusion T131:extra-limit T131:negation |
| T1-R02 | S28 | T131 | 13631 negate | Later unused field effect pays cost and uses limit but resolves negated, prohibited variant refuses before cost | Q8398 13631 P25 | Paid field effect resolves negated, activation prohibition blocks payment | — | D | — | Paid field effect → T131 | A | T127:costs T131:negation T131:prohibition |
| T1-R03 | S33 | T129 | 22138 discard-and-release | Reject second H, face-down destination and revival even with unused allowance | 22138 Q24243 | Second summon, face-down placement and unused-limit revival refused | F-C86.22138.fusion-materials.r1.SummonPolicy | D | — | Unused H in GY → T129 | A | T129:maiden |
| T1-Q01 | W02 | T127 | M responses | All three marked, selectable and committed, no charge on refusal | 12950 13631 11708 | YYY, three legal CL2 forks. Invalid Deck target refused without charge | — | W | result | M CL1 after S02 → T130 | A | T127:responses |
| T1-Q02 | W04 W12 W45 W47 W53 | T134 | Ash | Prove cannot on B Fusion, G Set and M revival including its departure clause | 12950 21423 21421 21419 | W04, W12, W45, W47 and W53 cannot | — | W | result | — | A | T127:responses T129:fusion T130:preceding T131:departure T134:clauses |
| T1-Q03 | W29 | T127 | Impermanence | Only target already negated, refuse before placement | 13631 | Cannot, activation-condition-unmet before placement. Manual entry remains separate | — | W | result | After S29, M in negatedEffects [T131:negation] → T131 | A | T127:responses T131:negation |
| T1-Q04 | S30 W39 | T127 | Ogre usage | Decline N, H alone CL1 is a field source, second Ogre refused | 11708 22138 | Cannot, usage-limit-reached before cost on H alone after S30 | — | W | result | Ogre spent after S32, H only → T134 | A | T127:responses |
| T1-Q05 | S40 | T130 | 22138 set-spell-trap | Refuse H① in face-down Extra Deck before ● | 22138 | Refused in draft and direct commit, activation-condition-unmet | F-ACT-B17-TriggerEvent | D | result | Prefix T1-S40 → T134 | A | T130:events |
| T1-U01 | S33 | T135 | 22138 ● | Offer procedure, no cost/effect question for discard or release | 22138 Q24243 | Screen manual only, draft specialProcedure available | — | U | procedure | — | A | — |
| T1-U02 | S35 | T135 | 22520 verify-recruit | Exclude face-down D or explain refusal before commit | 22520 | Screen listed D and refused late | F-C86.22520.recruit-from-deck-or-extra.r2.Candidate | U | result | — | A | — |
| T1-U03 | S31 | T135 | 11708 response | Show resolution condition once | 11708 | Duplicated in screen preview | — | U | result | — | A | — |
| T1-U04 | Q05 | T135 | 22138 set-spell-trap | Show wrong-zone reason | 22138 | Screen did not refuse | — | U | result | — | A | — |
| T1-U05 | C01 C02 C03 | T135 | Trial 1 | Enter all three, show both opening Sets and manual B③, compare after landing including notes, M banished and N EX+ | Plan | Partial run only, no baseline landing | — | U | result | — | A | — |
| T1-C01 | S23 S41 | T134 | Base1 → Set1, M/Ash | Through S02, S24 instead of S03. M alone, opening Spell/Trap Set, no available hand | Plan Concept | T55 compares | — | C | result | Recorded opening Set after S41 before screen integration → T135 | A | — |
| T1-C02 | S23 S42 | T134 | Base1 → Set1, M/Impermanence | Through S02, S27 instead of S03. Negated M, opening Spell/Trap Set, no available hand | Plan Concept | T55 compares | — | C | result | Recorded opening Set after S42 before screen integration → T135 | A | — |
| T1-C03 | S23 S62 | T134 | Base1 → Ogre1, M/Ogre | Through S02, S30 instead of S03. Same A D G L F, separate unknown draws, M banished, N EX+, H face down in Extra Deck, J and C in GY, 25 in Deck on Ogre line | Plan Concept Author | T55 compares, including manual B③ and distinct unknown draw IDs | — | C | result | — | A | — |

## 2 · テルミナス · Ash / Droll

**T133 paths.** The defined Droll replaces the synthetic responder and no-add controls on both search lines and the two Quick-Play controls. S47 and S48 test requests to draw on the same links as S26 and S34. The draft omits the draw question and refuses a draft carrying the unrestricted answers. Direct commit refuses the draw. S42 and S43 create no nodes. T136 compares this fork with the V parent and the M baseline.

| ID | Needs | Owner | Card / effect / clause | Expected | Source | Observed | Ledger | Evidence | Screen | Control | Goal | Needs slices |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| T2-S01 | — | T128 | 22565 ① | Activate T slot 0 without declaring send or search target | 22565 | OK | — | D | result | — | A | — |
| T2-W01 | S01 | T133 | 22565 ① | YN | 12950 9279 Q24256 Q24174 | YN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T130:preceding |
| T2-S02 | S01 | T128 | 22565 ① M | Send N from Deck to GY then add M, T to GY, attack limit dormant | 22565 22520 21419 | OK | — | D | result | — | A | — |
| T2-W02 | S02 | T133 | 22565 ① M | NY | 12950 9279 Q24256 Q24174 | NY | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll |
| T2-S03 | S02 | T134 | 21465 activate-field-spell | Activate A after both pass | 21465 | FE | — | D | result | Prefix T2-S02 → T128 | A | — |
| T2-W03 | S03 | T133 | 21465 activate-field-spell | NN | 12950 9279 Q24256 Q24174 | NN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll |
| T2-S04 | S03 | T134 | 21465 activate-field-spell | A stays face up | 21465 | OK | — | D | result | Prefix T2-S03 → T128 | A | — |
| T2-W04 | S04 | T133 | 21465 activate-field-spell | NN | 12950 9279 Q24256 Q24174 | NN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll |
| T2-S05 | S04 | T134 | 21465 declare-and-search/discard/declare | Discard C, declare G | 21465 | OK | — | D | result | Prefix T2-S04 → T128 | A | — |
| T2-W05 | S05 | T133 | 21465 declare-and-search/discard/declare | YN | 12950 9279 Q24256 Q24174 | YN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T130:preceding T134:clauses |
| T2-S06 | S05 | T131 | 21465 search/summon-limit | Add G, restrict Special Summons from outside the Extra Deck to 「アルトメギア」 monsters and 無垢なる者 メディウス | 21465 | OK | — | D | result | Prefix T2-S05 → T128 | A | — |
| T2-W06 | S06 | T133 | 21465 search/summon-limit | NY | 12950 9279 Q24256 Q24174 | NY | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T134:clauses |
| T2-S07 | S06 | T134 | 21420 summon-and-draw | F in hand with A | 21420 | OK | — | D | result | Prefix T2-S06 → T128 | A | — |
| T2-W07 | S07 | T133 | 21420 summon-and-draw | YN | 12950 9279 Q24256 Q24174 | YN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T130:preceding T134:clauses |
| T2-S08 | S07 | T134 | 21420 summon/draw | F slot 0, draw L. Hand B M G L, Search2 | 21420 | OK | — | D | result | Prefix T2-S07 → T128 | A | — |
| T2-W08 | S08 | T133 | 21420 summon/draw | NY | 12950 9279 Q24256 Q24174 | NY | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T134:clauses |
| T2-S09 | S01 | T128 | 22565 ① V | Send N from Deck then add V, T to GY, attack limit dormant | 22565 22519 | OK | — | D | result | — | A | — |
| T2-W09 | S09 | T133 | 22565 ① V | NY | 12950 9279 Q24256 Q24174 | NY | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll |
| T2-S10 | S09 | T134 | 21465 activate-field-spell | Activate A after both pass | 21465 | FE | — | D | result | Prefix T2-S09 → T128 | A | — |
| T2-W10 | S10 | T133 | 21465 activate-field-spell | NN | 12950 9279 Q24256 Q24174 | NN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll |
| T2-S11 | S10 | T134 | 21465 activate-field-spell | A stays face up | 21465 | OK | — | D | result | Prefix T2-S10 → T128 | A | — |
| T2-W11 | S11 | T133 | 21465 activate-field-spell | NN | 12950 9279 Q24256 Q24174 | NN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll |
| T2-S12 | S11 | T134 | 21465 declare-and-search/discard/declare | Discard C, declare G | 21465 | OK | — | D | result | Prefix T2-S11 → T128 | A | — |
| T2-W12 | S12 | T133 | 21465 declare-and-search/discard/declare | YN | 12950 9279 Q24256 Q24174 | YN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T130:preceding T134:clauses |
| T2-S13 | S12 | T131 | 21465 search/summon-limit | Add G, restrict Special Summons from outside the Extra Deck to 「アルトメギア」 monsters and 無垢なる者 メディウス | 21465 | OK | — | D | result | Prefix T2-S12 → T128 | A | — |
| T2-W13 | S13 | T133 | 21465 search/summon-limit | NY | 12950 9279 Q24256 Q24174 | NY | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T134:clauses |
| T2-S14 | S13 | T134 | 21420 summon-and-draw | F in hand with A | 21420 | OK | — | D | result | Prefix T2-S13 → T128 | A | — |
| T2-W14 | S14 | T133 | 21420 summon-and-draw | YN | 12950 9279 Q24256 Q24174 | YN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T130:preceding T134:clauses |
| T2-S15 | S14 | T134 | 21420 summon/draw | F slot 0, draw L. Hand B V G L, Search2 | 21420 | OK | — | D | result | Prefix T2-S14 → T128 | A | — |
| T2-W15 | S15 | T133 | 21420 summon/draw | NY | 12950 9279 Q24256 Q24174 | NY | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T134:clauses |
| T2-S16 | S01 | T128 | 12950 quick-response/hand-cost | CL2 discard Ash before any target choice | 12950 22565 | OK | — | D | result | — | A | — |
| T2-W16 | S16 | T133 | 12950 quick-response/hand-cost | NN | 12950 9279 Q24256 Q24174 | NN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T130:preceding |
| T2-S17 | S16 | T128 | 12950 response | Negate entire T effect | 12950 | OK | F-C84-DESCRIBED-NEGATE-EFFECT | D | result | — | A | — |
| T2-W17 | S17 | T130 | 12950 response | X | 12950 9279 Q24256 Q24174 | X | — | W | no fork | Prefix T2-S17 → T128 | A | T127:responses T130:events |
| T2-S18 | S17 | T128 | 22565 ① | No send, no search, T to GY, hand B A C F, Zero | 22565 12950 | OK | — | D | result | — | A | — |
| T2-W18 | S18 | T133 | 22565 ① | NN | 12950 9279 Q24256 Q24174 | NN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll |
| T2-S19 | S02 | T133 | 9279 ① M | Yield, Droll CL1 send from hand to GY | 9279 Q24256 | OK | — | D | result | — | A | — |
| T2-W19 | S19 | T133 | 9279 ① M | NY | 12950 9279 Q24256 Q24174 Droll2 | NY | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll |
| T2-S20 | S19 | T131 | 9279 no-add | First M stands, both players cannot add from Deck this turn | 9279 | OK both restrictions start at resolution, M stays in hand | F-C84-DESCRIBED-RESTRICTION | D | result | No-add M → T133 | A | — |
| T2-W20 | S20 | T133 | 9279 no-add | NN | 12950 9279 Q24256 Q24174 | NN | — | W | marks | No-add M → T133 | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T131:no-add |
| T2-S21 | S20 | T134 | 21465 activate-field-spell | Activate A | 21465 | FE | — | D | result | Prefix T2-S20 → T133 | A | — |
| T2-W21 | S21 | T133 | 21465 activate-field-spell | NN | 12950 9279 Q24256 Q24174 | NN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T131:no-add |
| T2-S22 | S21 | T134 | 21465 activate-field-spell | A stays face up | 21465 | OK | — | D | result | Prefix T2-S21 → T133 | A | — |
| T2-W22 | S22 | T133 | 21465 activate-field-spell | NN | 12950 9279 Q24256 Q24174 | NN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T131:no-add |
| T2-S23 | S22 | T131 | 21465 declare-and-search/discard | Refuse before C or declaration, no new chain | 21465 9279 Q10803 | activation-applicability-unmet before discard or declaration | F-P81-DrawProhibition | D | result | No-add M → T133 | A | — |
| T2-W23 | S23 | T131 | 21465 declare-and-search/discard | X | 12950 9279 Q24256 Q24174 | X | — | W | no fork | A face up on M line, synthetic no-add effect [T133:droll] → T133 | A | T127:responses T130:events T131:no-add T133:droll |
| T2-S24 | S23 | T131 | 21465 search | No resolution or G | 21465 9279 Q10803 | No resolution or card added | — | D | result | No-add M → T133 | A | — |
| T2-W24 | S24 | T131 | 21465 search | X | 12950 9279 Q24256 Q24174 | X | — | W | no fork | A face up on M line, synthetic no-add effect [T133:droll] → T133 | A | T127:responses T130:events T131:no-add T133:droll |
| T2-S25 | S22 | T133 | 21420 summon-and-draw | F allowed, Ash still possible | 21420 Q15790 Q24162 | OK | — | D | result | — | A | — |
| T2-W25 | S25 | T133 | 21420 summon-and-draw | YN | 12950 9279 Q24256 Q24174 | YN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T130:preceding T134:clauses T131:no-add |
| T2-S26 | S25 | T133 | 21420 summon/draw | Summon F, cannot draw L. Hand B M C, Saved2 | 21420 9279 Q15790 | OK draw skipped by addition-prohibited, B M C in hand | F-P81-DrawProhibition | D | result | — | A | — |
| T2-W26 | S26 | T133 | 21420 summon/draw | NN | 12950 9279 Q24256 Q24174 | NN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T134:clauses T131:no-add |
| T2-S27 | S09 | T133 | 9279 ① V | Yield, Droll CL1 send from hand to GY | 9279 Q24256 | OK | — | D | result | — | A | — |
| T2-W27 | S27 | T133 | 9279 ① V | NY | 12950 9279 Q24256 Q24174 Droll2 | NY | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll |
| T2-S28 | S27 | T131 | 9279 no-add | V stays, neither player may add from Deck | 9279 | OK both restrictions start at resolution, V stays in hand | F-C84-DESCRIBED-RESTRICTION | D | result | No-add V → T133 | A | — |
| T2-W28 | S28 | T133 | 9279 no-add | NN | 12950 9279 Q24256 Q24174 | NN | — | W | marks | No-add V → T133 | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T131:no-add |
| T2-S29 | S28 | T134 | 21465 activate-field-spell | Activate A | 21465 | FE | — | D | result | Prefix T2-S28 → T133 | A | — |
| T2-W29 | S29 | T133 | 21465 activate-field-spell | NN | 12950 9279 Q24256 Q24174 | NN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T131:no-add |
| T2-S30 | S29 | T134 | 21465 activate-field-spell | A stays face up | 21465 | OK | — | D | result | Prefix T2-S29 → T133 | A | — |
| T2-W30 | S30 | T133 | 21465 activate-field-spell | NN | 12950 9279 Q24256 Q24174 | NN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T131:no-add |
| T2-S31 | S30 | T131 | 21465 declare-and-search/discard | Refuse before C or declaration | 21465 9279 Q10803 | activation-applicability-unmet before discard or declaration | — | D | result | No-add V → T133 | A | — |
| T2-W31 | S31 | T131 | 21465 declare-and-search/discard | X | 12950 9279 Q24256 Q24174 | X | — | W | no fork | A face up on V line, synthetic no-add effect [T133:droll] → T133 | A | T127:responses T130:events T131:no-add T133:droll |
| T2-S32 | S31 | T131 | 21465 search | No resolution or G | 21465 9279 Q10803 | No resolution or card added | — | D | result | No-add V → T133 | A | — |
| T2-W32 | S32 | T131 | 21465 search | X | 12950 9279 Q24256 Q24174 | X | — | W | no fork | A face up on V line, synthetic no-add effect [T133:droll] → T133 | A | T127:responses T130:events T131:no-add T133:droll |
| T2-S33 | S30 | T133 | 21420 summon-and-draw | F allowed | 21420 Q15790 | OK | — | D | result | — | A | — |
| T2-W33 | S33 | T133 | 21420 summon-and-draw | YN | 12950 9279 Q24256 Q24174 | YN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T130:preceding T134:clauses T131:no-add |
| T2-S34 | S33 | T133 | 21420 summon/draw | Summon F, cannot draw L. Hand B V C, Saved2 | 21420 9279 Q15790 | OK draw skipped by addition-prohibited, B V C in hand | — | D | result | — | A | — |
| T2-W34 | S34 | T133 | 21420 summon/draw | NN | 12950 9279 Q24256 Q24174 | NN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T134:clauses T131:no-add |
| T2-S35 | S01 | T128 | 22565 ① skip | Send N only, no add, T to GY | 22565 | OK | — | D | result | — | A | — |
| T2-W35 | S35 | T133 | 22565 ① skip | NN | 12950 9279 Q24256 Q24174 | NN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll |
| T2-S36 | S02 | T130 | 90001 ordinary | Author CL1 first after add, allow Droll CL2 | Q24256 Q24174 | OK | F-ACT-B20-InitialPriority | D | result | Ordinary → T133 | A | — |
| T2-W36 | S36 | T133 | 90001 ordinary | NY | 12950 9279 Q24256 Q24174 | NY | — | W | marks | Ordinary → T133 | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T130:preceding |
| T2-S37 | S36 | T130 | 90001 close | No fresh addition, prior opportunity expires | 9279 Q24256 | OK | — | D | result | Ordinary → T133 | A | — |
| T2-W37 | S37 | T133 | 90001 close | NN | 12950 9279 Q24256 Q24174 | NN | — | W | marks | Ordinary → T133 | A | T127:responses T130:addition T130:priority T128:terminus T133:droll |
| T2-S38 | S36 | T133 | 9279 ordinary CL2 | Droll sends itself on CL2 | 9279 Q24256 | OK | — | D | result | Ordinary → T133 | A | — |
| T2-W38 | S38 | T133 | 9279 ordinary CL2 | NY | 12950 9279 Q24256 Q24174 Droll2 | NY | — | W | marks | Ordinary → T133 | A | T127:responses T130:addition T130:priority T128:terminus T133:droll |
| T2-S39 | S38 | T133 | 9279 ordinary resolution | No-add before CL1 resolves | 9279 | OK both restrictions apply before CL1 resolves | — | D | result | Ordinary → T133 | A | — |
| T2-W39 | S39 | T130 | 9279 ordinary resolution | X | 12950 9279 Q24256 Q24174 | X | — | W | no fork | Ordinary → T133 | A | T127:responses T130:events |
| T2-S40 | S02 | T130 | 90002 prohibits | Author CL1 first, forbid monster responses | Q24256 | OK | F-ACT-B20-InitialPriority | D | result | Prohibiting → T133 | A | — |
| T2-W40 | S40 | T133 | 90002 prohibits | NN | 12950 9279 Q24256 Q24174 | NN | — | W | marks | Prohibiting → T133 | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T130:preceding T130:prohibition |
| T2-S41 | S40 | T130 | 90002 close | Opportunity expires | 9279 Q24256 | OK | — | D | result | Prohibiting → T133 | A | — |
| T2-W41 | S41 | T133 | 90002 close | NN | 12950 9279 Q24256 Q24174 | NN | — | W | marks | Prohibiting → T133 | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T130:prohibition |
| T2-S42 | S40 | T133 | 9279 forbidden CL2 | Refuse before sending, no new link | Q24256 | monster-response-forbidden before payment, CL1 only | — | D | result | Prohibiting → T133 | A | — |
| T2-W42 | S42 | T133 | 9279 forbidden CL2 | X | 12950 9279 Q24256 Q24174 | X | — | W | no fork | Prohibiting → T133 | A | T127:responses T130:events T130:prohibition T130:addition T133:droll |
| T2-S43 | S42 | T133 | 9279 forbidden resolution | No resolution | Q24256 | No Droll link to resolve | — | D | result | Prohibiting → T133 | A | — |
| T2-W43 | S43 | T133 | 9279 forbidden resolution | X | 12950 9279 Q24256 Q24174 | X | — | W | no fork | Prohibiting → T133 | A | T127:responses T130:events T130:prohibition T130:addition T133:droll |
| T2-S44 | S01 | T128 | 12950 quick-response/hand-cost | Discard defined Ash against manual T | 12950 22565 | OK against defined T, RU against the retained manual T control | — | D | result | — | A | — |
| T2-W44 | S44 | T133 | Ash CL2 | NN | 12950 9279 | NN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T130:preceding |
| T2-S45 | S44 | T128 | 12950 response | Negate T | 12950 | OK | — | D | result | — | A | — |
| T2-W45 | S45 | T130 | resolving | X | Q24174 | X | — | W | no fork | Prefix T2-S45 → T128 | A | T127:responses T130:events |
| T2-S46 | S45 | T128 | 22565 ① negated | T in GY, N M V in Deck, no search | 12950 22565 | OK | — | D | result | — | A | — |
| T2-W46 | S46 | T133 | T in GY, N M V in Deck | NN | 12950 9279 | NN | — | W | marks | — | A | T127:responses T130:addition T130:priority T128:terminus T133:droll |
| T2-S47 | S25 | T133 | 21420 summon/draw | Even on request F may not draw L after Droll on M | 9279 21420 Q15790 | OK draw unavailable, forced draw refused | F-P81-DrawProhibition | D | draw unavailable | No-add M → T133 | A | — |
| T2-W47 | S47 | T133 | no draw | NN | 12950 9279 Q24256 | NN | — | W | marks | No-add M → T133 | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T134:clauses T131:no-add |
| T2-S48 | S33 | T133 | 21420 summon/draw | Even on request F may not draw L after Droll on V | 9279 21420 Q15790 | OK draw unavailable, forced draw refused | F-P81-DrawProhibition | D | draw unavailable | No-add V → T133 | A | — |
| T2-W48 | S48 | T133 | no draw | NN | 12950 9279 Q24256 | NN | — | W | marks | No-add V → T133 | A | T127:responses T130:addition T130:priority T128:terminus T133:droll T134:clauses T131:no-add |
| T2-R08 | S46 | T128 | Negated T archive | Record landing and replay without diagnostic fields on skipped clause | Plan | Landing and both response lists reopen after Ash. T in GY and N M V in Deck | — | C | landing | — | A | T127:responses T128:terminus |
| T2-R01 | S02 S09 | T130 | afterChain event a | Yield preserves actual add and both targets qualify | 9279 Q24256 | Both additions retained, turn player first, implicit yield allows opponent CL1 | F-ACT-B20-InitialPriority | D | result | yield after M or V, synthetic send/search [T128:terminus] and synthetic add responder [T133:droll] → T133 | A | T130:addition T130:priority T128:terminus T133:droll |
| T2-R02 | S36 | T130 | ordinary b | Retain addition for CL2 | 9279 Q24256 | Ordinary 90001 preserves the previous addition at CL2 | — | D | result | ordinary CL1, synthetic send/search [T128:terminus] and synthetic add responder [T133:droll] → T133 | A | T130:addition T130:priority T128:terminus T133:droll |
| T2-R03 | S40 | T130 | prohibition c | Block response from definition, not from starting chain | Q24256 | 90002 refuses monster CL2 by its pinned definition | — | D | result | prohibiting CL1, synthetic send/search [T128:terminus] and synthetic add responder [T133:droll] → T133 | A | T130:addition T130:priority T130:prohibition T128:terminus T133:droll |
| T2-R04 | S35 S18 | T130 | no add d | No qualifying event even though effect includes add | 9279 | Send only and negated search create no add opportunity | — | D | result | send only or negated search, synthetic send/search [T128:terminus] and synthetic add responder [T133:droll] → T133 | A | T130:addition T128:terminus T133:droll |
| T2-R05 | S37 S41 | T130 | expired e | Forget old event after next chain | 9279 Q24256 | No prior addition remains after 90001 or 90002 resolves | — | D | result | expiry after next chain, synthetic send/search [T128:terminus] and synthetic add responder [T133:droll] → T133 | A | T130:addition T130:priority T128:terminus T133:droll |
| T2-Q01 | W01 | T128 | 12950 quick-response | Warn, fork and commit before send or search | 12950 22565 | Marked at T CL1 and accepted with no resolution choices yet | — | W | result | T CL1 after S01, Ash only → T133 | A | T127:responses T130:preceding T128:terminus |
| T2-Q02 | W02 W09 W36 W40 W35 W37 | T133 | 9279 | Mark and accept only a and b among timing controls | 9279 Q24256 | Y after either addition on yield or in response to ordinary CL1. N on prohibition, skipped or negated search and expiry | — | W | result | Ordinary and Prohibiting → T133 | A | T127:responses T130:addition T130:priority T130:prohibition T128:terminus T133:droll |
| T2-Q03 | S22 S30 | T131 | 21465 cost | Both drafts and core refuse before payment under no-add | 21465 9279 Q10803 | Both drafts and direct commits refuse before costs after Droll resolves on either line | — | D | result | A face up after either search, synthetic no-add effect [T133:droll] → T133 | A | T127:costs T131:no-add T133:droll |
| T2-R06 | S02 S09 | T128 | T resolution choice | Replace only the add while sharing the activation | 22565 Plan | Choice fork shares the activation and keeps the send of N while changing M to V | — | D | result | — | A | T128:terminus |
| T2-R07 | S09 S27 | T136 | V parent | Keep V search as parent of Droll and pin its landing | Plan | The Droll landing pins the V branch id, revision and tip. Reopening preserves the comparison with that revision after correction | — | D | result | — | A | T128:terminus T133:droll T136:parent |
| T2-U01 | C01 C02 C03 C04 C05 | T135 | Trial 2 | Offer fork before choosing, show cost refusal, disruptions first then hand and follow-ups | Plan | No screen run | — | U | result | — | A | — |
| T2-C01 | S08 S15 | T128 | M Search2 → V Search2 | Through S01, S09 replaces S02. V instead of M, same B G L and A F | Plan Concept | Only the hand differs (M → V). B G L remain in hand, A and F keep their positions and both restrictions are unchanged | — | C | result | — | A | — |
| T2-C02 | S08 S18 R08 | T128 | M Search2 → Ash Zero | Through S01, S44 instead of S02 (S16 control). A C F instead of M G L, B retained, no field | Plan Concept | T55 compares the defined Ash fork with the M baseline | — | C | result | — | A | — |
| T2-C03 | S08 S26 | T133 | M Search2 → M Droll Saved2 | Through S02, S19 instead of S03. Keep B M and C, lose G L | Plan Concept | T55 compares Search2 with Saved2 after the shared search. B M G L becomes B M C. C remains in hand instead of the GY, A and F stay on the field | — | C | result | — | A | — |
| T2-C04 | S15 S34 | T136 | V Search2 → V Droll Saved2 | Through S09, S27 instead of S10. Keep B V and C, lose G L | Plan Concept | Compared with the V parent. B V G L becomes B V C, with C in hand instead of the GY | — | C | result | — | A | — |
| T2-C05 | S08 S34 | T136 | M Search2 → V Droll Saved2 | Through S01, S09 replaces S02. B V C instead of B M G L | Plan | The same fork compared with the M baseline. B M G L becomes B V C | — | C | result | — | A | — |

## 3 · ヴィードリウム and ネルヴェド · Ash / Impermanence / Veiler

**T132 paths.** W19 allows Veiler while the opponent’s Trap is on the field. W22 permits a second Veiler before the first resolves. S40 attempts the Set that S24 prevents. R03 starts at the composed S22 and adds the test-only departure-control at CL3, releasing H as cost or destroying H at resolution. H has spent ① and has no further eligible field effect this turn. R04 therefore uses T131’s paid field effect control with the authored Veiler.

| ID | Needs | Owner | Card / effect / clause | Expected | Source | Observed | Ledger | Evidence | Screen | Control | Goal | Needs slices |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| T3-S01 | — | T129 | 22138 discard-and-release/discard/special-summon (tribute) | Discard C, release N from hand as material to GY, H slot 0, no N② | 22138 22520 Hand Q24243 B13 | OK N② absent from order candidates | F-C87.22138.HandRelease | D | result | — | A | — |
| T3-W01 | S01 | T130 | 22138 discard-and-release/discard/special-summon (tribute) | X | 12950 13631 8933 Q24174 | X | — | W | no fork | — | A | T127:responses T130:events T129:maiden T130:order |
| T3-S02 | S01 | T130 | 22138 set-spell-trap | H alone CL1, no Ash on Set | 22138 12950 | OK | — | D | result | — | A | — |
| T3-W02 | S02 | T132 | 22138 set-spell-trap | NYY | 12950 13631 8933 Q24174 | NYY | — | W | marks | — | A | T127:responses T130:preceding T132:veiler T129:maiden T130:order |
| T3-S03 | S02 | T134 | 22138 select-set-zone/set-spell-trap | Set U, H alone, N C in GY, V M B in hand, Hand3 | 22138 | OK | — | D | result | — | A | — |
| T3-W03 | S03 | T132 | 22138 select-set-zone/set-spell-trap | NYY | 12950 13631 8933 Q24174 | NYY | — | W | marks | — | A | T127:responses T130:preceding T132:veiler T134:clauses T129:maiden T130:order |
| T3-S04 | — | T128 | 22519 scale | Activate V from hand left P Zone | 22519 B13 B04 | OK | — | D | result | — | A | — |
| T3-W04 | S04 | T132 | 22519 scale | NNN | 12950 13631 8933 Q24174 | NNN | — | W | marks | — | A | T127:responses T130:preceding T132:veiler T128:vidrium |
| T3-S05 | S04 | T128 | 22519 scale close | V remains a scale, no monster target | 22519 B13 | OK | — | D | result | — | A | — |
| T3-W05 | S05 | T132 | 22519 scale close | NNN | 12950 13631 8933 Q24174 | NNN | — | W | marks | — | A | T127:responses T130:preceding T132:veiler T128:vidrium |
| T3-S06 | S05 | T128 | 22519 P① ●1 | Choose hand/GY summon option at activation, no Ash | 22519 12950 | OK | — | D | result | — | A | — |
| T3-W06 | S06 | T132 | 22519 P① ●1 | NNN | 12950 13631 8933 Q24174 | NNN | — | W | marks | — | A | T127:responses T130:preceding T132:veiler T128:vidrium |
| T3-S07 | S06 | T128 | 22519 P① destroy/summon | Destroy V to EX+ and summon N from hand slot 0 simultaneously | 22519 B13 | OK | — | D | result | — | A | — |
| T3-W07 | S07 | T132 | 22519 P① destroy/summon | NYY | 12950 13631 8933 Q24174 | NYY | — | W | marks | — | A | T127:responses T130:preceding T132:veiler T128:vidrium |
| T3-S08 | S07 | T128 | 22519 monster ① | V CL1 in EX+ before ●, Ash legal, target N with field negation only | 22519 12950 | OK | — | D | result | — | A | — |
| T3-W08 | S08 | T132 | 22519 monster ① | YYY | 12950 13631 8933 Q24174 | YYY | — | W | marks | — | A | T127:responses T130:preceding T132:veiler T128:vidrium |
| T3-S09 | S08 | T128 | 22519 monster ① search | Add T, leave V in EX+ | 22519 22565 | OK | — | D | result | — | A | — |
| T3-W09 | S09 | T132 | 22519 monster ① search | NYY | 12950 13631 8933 Q24174 | NYY | — | W | marks | — | A | T127:responses T130:preceding T132:veiler T128:vidrium |
| T3-S10 | S09 | T129 | 22138 discard-and-release/discard/special-summon (tribute) | Discard C, release N to EX+ as material, H slot 0 | 22138 Q24243 B13 | OK | F-C86.22138.discard-and-release.r1.ProcedureData | D | result | Prefix T3-S09 → T128 | A | — |
| T3-W10 | S10 | T130 | 22138 discard-and-release/discard/special-summon (tribute) | X | 12950 13631 8933 Q24174 | X | — | W | no fork | Prefix T3-S10 → T128 | A | T127:responses T130:events T129:maiden T130:order |
| T3-S11 | S10 | T130 | 22138 set-spell-trap | H① CL1, pending N② | 22138 Q24174 | OK | — | D | result | H then N → T135 | A | — |
| T3-W11 | S11 | T130 | 22138 set-spell-trap | X | 12950 13631 8933 Q24174 | X | — | W | no fork | H then N → T135 | A | T127:responses T130:events T129:maiden T130:order |
| T3-S12 | S11 | T130 | 22520 recruit-from-deck-or-extra | N② CL2, Ash legal, field negation targets H only | 22520 Q24174 | OK | F-C86.22520.recruit-from-deck-or-extra.r2.ExtraEntry | D | result | H then N → T135 | A | — |
| T3-W12 | S12 | T132 | 22520 recruit-from-deck-or-extra | YYY | 12950 13631 8933 Q24174 | YYY | — | W | marks | H then N → T135 | A | T127:responses T130:preceding T132:veiler T128:vidrium T129:maiden T130:order |
| T3-S13 | S12 | T134 | 22520 verify-recruit/recruit-from-deck | Summon G slot 1 | 22520 21421 | OK | — | D | result | H then N → T135 | A | — |
| T3-W13 | S13 | T130 | 22520 verify-recruit/recruit-from-deck | X | 12950 13631 8933 Q24174 | X | — | W | no fork | H then N → T135 | A | T127:responses T130:events |
| T3-S14 | S13 | T134 | 22138 select-set-zone/set-spell-trap | Set U, H G, V N EX+, T M B in hand, Field3 | 22138 | OK | — | D | result | H then N → T135 | A | — |
| T3-W14 | S14 | T132 | 22138 select-set-zone/set-spell-trap | NYY | 12950 13631 8933 Q24174 | NYY | — | W | marks | H then N → T135 | A | T127:responses T130:preceding T132:veiler T128:vidrium T134:clauses T129:maiden T130:order |
| T3-S15 | S10 | T130 | 22520 recruit-from-deck-or-extra | Reverse, N② CL1, H pending, no fast response yet | 22520 Q24174 | OK | — | D | result | N then H → T135 | A | — |
| T3-W15 | S15 | T130 | 22520 recruit-from-deck-or-extra | X | 12950 13631 8933 Q24174 | X | — | W | no fork | N then H → T135 | A | T127:responses T130:events T129:maiden T130:order |
| T3-S16 | S15 | T130 | 22138 set-spell-trap | H① CL2 prevents Ash, field negation targets H | 22138 12950 Q24174 | OK | — | D | result | N then H → T135 | A | — |
| T3-W16 | S16 | T132 | 22138 set-spell-trap | NYY | 12950 13631 8933 Q24174 | NYY | — | W | marks | N then H → T135 | A | T127:responses T130:preceding T132:veiler T128:vidrium T129:maiden T130:order |
| T3-S17 | S16 | T134 | 22138 select-set-zone/set-spell-trap | Set U before G | 22138 | OK | — | D | result | N then H → T135 | A | — |
| T3-W17 | S17 | T130 | 22138 select-set-zone/set-spell-trap | X | 12950 13631 8933 Q24174 | X | — | W | no fork | N then H → T135 | A | T127:responses T130:events |
| T3-S18 | S17 | T134 | 22520 verify-recruit/recruit-from-deck | G slot 1, same cards as S14, Field3 | 22520 21421 | OK | — | D | result | N then H → T135 | A | — |
| T3-W18 | S18 | T132 | 22520 verify-recruit/recruit-from-deck | NYY | 12950 13631 8933 Q24174 | NYY | — | W | marks | N then H → T135 | A | T127:responses T130:preceding T132:veiler T128:vidrium T134:clauses T129:maiden T130:order |
| T3-S19 | S02 | T127 | 13631 negate-monster/activate-from-hand/target | CL2 Impermanence on H | 13631 | OK | — | D | result | Prefix T3-S02 → T130 | A | — |
| T3-W19 | S19 | T132 | 13631 negate-monster/activate-from-hand/target | NNY | 12950 13631 8933 Q24174 | NNY | — | W | marks | — | A | T127:responses T130:preceding T132:veiler |
| T3-S20 | S19 | T131 | 13631 negate | Negate H on field this turn | 13631 Q8398 | OK | — | D | result | — | A | — |
| T3-W20 | S20 | T130 | 13631 negate | X | 12950 13631 8933 Q24174 | X | — | W | no fork | Prefix T3-S20 → T131 | A | T127:responses T130:events |
| T3-S21 | S20 | T131 | 22138 set-spell-trap | No U, Trap to GY, H remains, NoSet3 | 13631 22138 | OK | — | D | result | — | A | — |
| T3-W21 | S21 | T132 | 22138 set-spell-trap | NNN | 12950 13631 8933 Q24174 | NNN | — | W | marks | — | A | T127:responses T130:preceding T132:veiler T131:negation |
| T3-S22 | S02 | T132 | 8933 ① | CL2 send Veiler, target H | 8933 | OK send from hand as cost, target H at CL2 | — | D | result | — | A | — |
| T3-W22 | S22 | T132 | 8933 ① | NYY | 12950 13631 8933 Q24174 | NYY | — | W | marks | — | A | T127:responses T130:preceding T132:veiler |
| T3-S23 | S22 | T132 | 8933 ① negate | Negate H while face up through end of turn | 8933 Q8398 | OK H negated through end of turn | F-C84-DESCRIBED-NEGATE-INSTANCE | D | result | — | A | — |
| T3-W23 | S23 | T130 | 8933 ① negate | X | 12950 13631 8933 Q24174 | X | — | W | no fork | Prefix T3-S23 → T132 | A | T127:responses T130:events |
| T3-S24 | S23 | T132 | 22138 set-spell-trap | Negated, U stays in Deck, NoSet3 | 8933 Q8398 | OK instanceNegated, U remains in Deck | — | D | result | — | A | — |
| T3-W24 | S24 | T132 | 22138 set-spell-trap | NNN | 12950 13631 8933 Q24174 | NNN | — | W | marks | — | A | T127:responses T130:preceding T132:veiler T131:negation |
| T3-S25 | S12 | T130 | 12950 quick-response/hand-cost | Ash CL3 discard against N | 12950 22520 | OK | — | D | result | Prefix T3-S12 → T128 | A | — |
| T3-W25 | S25 | T132 | 12950 quick-response/hand-cost | NYY | 12950 13631 8933 Q24174 | NYY | — | W | marks | — | A | T127:responses T130:preceding T132:veiler T128:vidrium |
| T3-S26 | S25 | T130 | 12950 response | Negate only CL2 | 12950 | OK | — | D | result | Prefix T3-S25 → T128 | A | — |
| T3-W26 | S26 | T130 | 12950 response | X | 12950 13631 8933 Q24174 | X | — | W | no fork | Prefix T3-S26 → T128 | A | T127:responses T130:events |
| T3-S27 | S26 | T130 | 22520 recruit-from-deck-or-extra | No G, N remains EX+ | 12950 22520 | OK | — | D | result | Prefix T3-S26 → T128 | A | — |
| T3-W27 | S27 | T130 | 22520 recruit-from-deck-or-extra | X | 12950 13631 8933 Q24174 | X | — | W | no fork | Prefix T3-S27 → T128 | A | T127:responses T130:events |
| T3-S28 | S27 | T134 | 22138 set-spell-trap | Set U, keep T, NoG3 | 22138 | OK | — | D | result | Prefix T3-S27 → T128 | A | — |
| T3-W28 | S28 | T132 | 22138 set-spell-trap | NYY | 12950 13631 8933 Q24174 | NYY | — | W | marks | — | A | T127:responses T130:preceding T132:veiler T128:vidrium T134:clauses T129:maiden T130:order |
| T3-S29 | S08 | T128 | 12950 quick-response/hand-cost | Ash CL2 discard against V | 12950 22519 | OK | — | D | result | — | A | — |
| T3-W29 | S29 | T132 | 12950 quick-response/hand-cost | NYY | 12950 13631 8933 Q24174 | NYY | — | W | marks | — | A | T127:responses T130:preceding T132:veiler T128:vidrium |
| T3-S30 | S29 | T128 | 12950 response | Negate V search only | 12950 | OK | F-C84-DESCRIBED-NEGATE-EFFECT | D | result | — | A | — |
| T3-W30 | S30 | T130 | 12950 response | X | 12950 13631 8933 Q24174 | X | — | W | no fork | Prefix T3-S30 → T128 | A | T127:responses T130:events |
| T3-S31 | S30 | T128 | 22519 monster ① | No T, N remains, V EX+ | 22519 12950 | OK | — | D | result | — | A | — |
| T3-W31 | S31 | T132 | 22519 monster ① | NYY | 12950 13631 8933 Q24174 | NYY | — | W | marks | — | A | T127:responses T130:preceding T132:veiler T128:vidrium |
| T3-S32 | S31 | T129 | 22138 discard-and-release/discard/special-summon (tribute) | C to GY, N EX+, H slot 0 | 22138 B13 Q24243 | OK | — | D | result | Prefix T3-S31 → T128 | A | — |
| T3-W32 | S32 | T130 | 22138 discard-and-release/discard/special-summon (tribute) | X | 12950 13631 8933 Q24174 | X | — | W | no fork | Prefix T3-S32 → T128 | A | T127:responses T130:events T129:maiden T130:order |
| T3-S33 | S32 | T130 | 22138 set-spell-trap | H CL1, N pending | 22138 Q24174 | OK | — | D | result | Prefix T3-S32 → T128 | A | — |
| T3-W33 | S33 | T130 | 22138 set-spell-trap | X | 12950 13631 8933 Q24174 | X | — | W | no fork | Prefix T3-S33 → T128 | A | T127:responses T130:events T129:maiden T130:order |
| T3-S34 | S33 | T130 | 22520 recruit-from-deck-or-extra | N CL2, second Ash forbidden by usage | 22520 12950 | OK | — | D | result | Prefix T3-S33 → T128 | A | — |
| T3-W34 | S34 | T132 | 22520 recruit-from-deck-or-extra | NYY | 12950 13631 8933 Q24174 | NYY | — | W | marks | — | A | T127:responses T130:preceding T132:veiler T128:vidrium T129:maiden T130:order |
| T3-S35 | S34 | T134 | 22520 recruit-from-deck | G slot 1 | 22520 21421 | OK | — | D | result | Prefix T3-S34 → T128 | A | — |
| T3-W35 | S35 | T130 | 22520 recruit-from-deck | X | 12950 13631 8933 Q24174 | X | — | W | no fork | Prefix T3-S35 → T128 | A | T127:responses T130:events |
| T3-S36 | S35 | T134 | 22138 set-spell-trap | Set U, keep M B only, Field3 | 22138 | OK | — | D | result | Prefix T3-S35 → T128 | A | — |
| T3-W36 | S36 | T132 | 22138 set-spell-trap | NYY | 12950 13631 8933 Q24174 | NYY | — | W | marks | — | A | T127:responses T130:preceding T132:veiler T128:vidrium T134:clauses T129:maiden T130:order |
| T3-S37 | S08 | T128 | 12950 quick-response/hand-cost | Discard defined Ash on V | 12950 22519 | OK against defined V, RU against the retained manual V control | — | D | result | — | A | — |
| T3-W37 | S37 | T132 | Ash CL2 | NYY | 12950 13631 8933 | NYY | — | W | marks | — | A | T127:responses T130:preceding T132:veiler T128:vidrium |
| T3-S38 | S37 | T128 | 12950 response | Negate V search | 12950 | OK | — | D | result | — | A | — |
| T3-W38 | S38 | T130 | resolving | X | Q24174 | X | — | W | no fork | Prefix T3-S38 → T128 | A | T127:responses T130:events |
| T3-S39 | S38 | T128 | 22519 ① negated | V EX+, N in slot 0, T in Deck, can continue to ● | 12950 22519 | OK | — | D | result | — | A | — |
| T3-W39 | S39 | T132 | V EX+, N slot 0, T in Deck | NYY | 12950 13631 8933 | NYY | — | W | marks | — | A | T127:responses T130:preceding T132:veiler T128:vidrium |
| T3-S40 | S23 | T132 | 22138 set-spell-trap | Even on request cannot Set U under Veiler | 8933 Q8398 | OK no Set choice, forced Set refused | F-C84-DESCRIBED-NEGATE-INSTANCE | D | no Set | — | A | — |
| T3-W40 | S40 | T132 | negated H | NNN | 12950 13631 8933 | NNN | — | W | marks | — | A | T127:responses T130:preceding T132:veiler T131:negation |
| T3-R05 | S39 | T128 | Negated V archive | Record and replay this prefix before continuing | Plan | Landing and both response lists reopen after Ash. V EX+, N slot 0, T in Deck | — | C | landing | — | A | T127:responses T128:vidrium |
| T3-R06 | S09 | T137 | 22138 described procedure after V or at opening | Discard C, release N to EX+ from field or GY from hand, H in Extra Monster Zone 1, reject missing discard | 22138 22520 12950 Hand Q24243 B13 | PD* with H alone from hand, both orders from field, no intervening response, Ash only on N at CL2 | — | D | — | Prefix T3-S09 → T128 | A | T127:responses T129:maiden T130:events T130:order T130:preceding T137:manual-procedure |
| T3-R01 | S01 S04 | T136 | opening decision | Fork before first action, reject identical next action | Plan | The opening fork starts with the V scale and retains the hand release on the baseline. An identical first action is refused | — | D | result | — | A | T129:maiden T128:vidrium T136:decision |
| T3-R02 | S10 S15 | T136 | trigger decision | Share release and summon, replace trigger order, reject non-decision anchor | Plan Q24174 | Both branches share the release and summon. Correcting the summon updates both branches, preserving H then N on the field line and N then H on the child. A non-decision anchor is refused | — | D | result | — | A | T129:maiden T130:order T136:decision |
| T3-Q01 | W12 W16 | T130 | 12950 immediate link | Can only on N last, no earlier response between triggers | 12950 Q24174 | Ash only on N last, no window between ordered triggers | — | W | result | H then N and N then H after S10, Ash only → T132 | A | T127:responses T130:preceding T130:order |
| T3-Q02 | W04 W02 W24 | T132 | 8933 response | No target on scale, target H on CL1, no repeat on negated H | 8933 Q8398 | Mark and accept on H only before negation, refuse on scale and after negation | — | W | result | — | A | T127:responses T131:negation T128:vidrium T132:veiler |
| T3-Q03 | W34 | T127 | 12950 usage | Refuse second Ash before cost, even with valid preceding effect | 12950 | Cannot, usage-limit-reached before cost on the composed early Ash branch | F-C84-DESCRIBED-USAGE | W | result | Spent Ash after V, N CL2, Ash only → T132 | A | T127:responses |
| T3-Q04 | W08 | T128 | 12950 response | Mark and accept on earlier V trigger | 12950 22519 | Marked and accepted on V monster trigger at CL1 | — | W | result | V trigger after S08, Ash only → T132 | A | T127:responses T130:preceding T128:vidrium |
| T3-R03 | S22 | T132 | 8933 lost target | If H leaves before resolution apply no negation | 8933 supplement | H leaves at CL3 before Veiler resolves. No negation, H resolves normally | — | D | — | Departed H → T132 | A | T131:negation T132:veiler |
| T3-R04 | S23 | T131 | 8933 active state | H already used ①, no further eligible field effect in Main Phase 1 | 22138 8933 | T131 paid field effect control with defined Veiler. Discard and usage stand, the draw resolves negated. Self-release after negation also resolves negated | — | D | — | Paid field effect under synthetic targeted negation [T132:veiler] → T132 | A | T131:negation T132:veiler |
| T3-U01 | C01 C02 C03 C04 C05 C06 C07 C08 C09 | T135 | Trial 3 | Choose own action and order, show link numbers, hits, GY vs EX+, parent and baseline | Plan | No screen run, two missing fork operations | — | U | result | — | A | — |
| T3-C01 | S03 S14 | T136 | Hand3 → Field3 | Opening only, S04 instead of S01. V in hand becomes T, N in GY becomes EX+, gain G | Plan Concept | The field fork replaces V with T in hand, moves N from GY to EX+, adds V to EX+ and gains G | — | C | result | — | A | — |
| T3-C02 | S14 S18 | T136 | Field3 → reversed Field3 | Through S10 before order, S15 replaces S11. Same landing cards and hand, Ash window lost | Plan Concept | Both orders have the same landing cards and hand. Ash can answer the last trigger only on the parent | — | C | result | — | A | — |
| T3-C03 | S03 S21 | T134 | Hand3 → Impermanence NoSet3 | Through S02, S19 replaces S03. No U, same V M B | Plan | T55 compares | — | C | result | — | A | — |
| T3-C04 | S03 S24 | T132 | Hand3 → Veiler NoSet3 | Through S02, S22 replaces S03. No U, same V M B | Plan | Automatic NoSet3, U remains in Deck, Veiler in opposing GY, same V M B in hand | — | C | result | — | A | — |
| T3-C05 | S14 S28 | T136 | Field3 → Ash NoG3 | Through S12, S25 replaces S13. No G, same T M B | Plan | Compared with the field parent. Ash in the GY, G stays in the Deck, T M B in hand | — | C | result | — | A | — |
| T3-C06 | S14 S36 R05 | T136 | Field3 → early Ash Field3 | Through S08, S37 replaces S09 (S29 control). Lose T, keep G | Plan | Compared with the field parent. Ash in the GY, T stays in the Deck, G still in slot 1 | — | C | result | — | A | — |
| T3-C07 | S03 S18 | T136 | Hand3 → reversed Field3 | Opening only, S04 replaces S01. T replaces V, gain G and N EX+ | Plan | Compared with the hand baseline. T replaces V in hand, V and N in EX+, G in slot 1 | — | C | result | — | A | — |
| T3-C08 | S03 S28 | T136 | Hand3 → Ash NoG3 | Opening only, S04 replaces S01. T replaces V, N EX+, no G | Plan | Compared with the hand baseline. T replaces V in hand, V and N in EX+, G in the Deck | — | C | result | — | A | — |
| T3-C09 | S03 S36 | T136 | Hand3 → early Ash Field3 | Opening only, S04 replaces S01. Lose V, gain G and N EX+ | Plan | Compared with the hand baseline. V and N in EX+, M B in hand, G in slot 1 | — | C | result | — | A | — |
