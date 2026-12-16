import { useId, useLayoutEffect, useRef, useState } from 'react';
import { assembleCatalog } from '../../catalog/assembleCatalog';
import type { BranchId, Catalog, DecodeResult } from '../../core';
import { rejudgeSavedRevision, type LibraryRoute } from '../../library';
import type { CardDb } from '../cards/useCardDb';
import { listRejudgmentLines } from './rejudgmentRows';
import { viewerMessages as words } from './viewerMessages';

interface Props {
  route: LibraryRoute;
  id: BranchId;
  cardDb: CardDb;
  authored: DecodeResult<Catalog>;
}

// 今のカードデータと定義で組み立てたカタログで確かめ直す。保存した記録は書き換えない。
function rejudge({ route, id, cardDb, authored }: Props): string[] {
  if (!authored.ok) return [words.rejudgeFailed(authored.diagnostic.reason)];
  const cardIds = route.catalog.cards.map(card => card.konamiId);
  const { catalog } = assembleCatalog(cardIds, cardDb, authored.value);
  const report = rejudgeSavedRevision(route, id, catalog, cardDb.getCard);
  if (!report.ok) return [words.rejudgeFailed(report.diagnostic.reason)];
  const lines = listRejudgmentLines(route, id, report.value, catalog);
  return lines.length ? lines : [words.noChanges];
}

/** 記録した判定とは分けて、今の判定で変わる手を、押したときだけ確かめて読むだけで出す。 */
export function ViewerRejudgment(props: Props) {
  const headingId = useId();
  const [lines, setLines] = useState<string[]>();
  const result = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (lines) result.current?.focus();
  }, [lines]);
  return (
    <section className="Viewer-block" aria-labelledby={headingId}>
      <h3 className="RouteSection-subheading" id={headingId}>{words.rejudgeHeading}</h3>
      <p className="Viewer-note">{words.rejudgeNote}</p>
      {lines ? (
        <div className="Viewer-block" ref={result} tabIndex={-1}>
          <ul className="Viewer-lines">
            {lines.map((line, index) => <li key={index}>{line}</li>)}
          </ul>
        </div>
      ) : (
        <button type="button" className="Viewer-action" onClick={() => setLines(rejudge(props))}>
          {words.rejudge}
        </button>
      )}
    </section>
  );
}
