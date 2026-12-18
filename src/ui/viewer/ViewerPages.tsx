import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { BranchId, Catalog, DecodeResult } from '../../core';
import type { ReadLibrary } from '../../library';
import type { CardDb } from '../cards/useCardDb';
import { getDeckWarnings } from '../deck/warningWorkspace';
import { getWarningWorkspace } from '../editorPage';
import { getBranchName } from '../route/branchRows';
import { ViewerBranch } from './ViewerBranch';
import { DeckList, RouteList, RouteOverview } from './ViewerLevels';
import { viewerMessages as words } from './viewerMessages';

/** 開いている段。上の段の ID ほど先に決まる。 */
interface Place {
  deckId?: string;
  routeId?: string;
  branchId?: BranchId;
}

interface PagesProps {
  library: ReadLibrary;
  cardDb: CardDb;
  authored: DecodeResult<Catalog>;
}

interface LevelProps {
  heading: string;
  back?: { label: string; onClick: () => void };
  headingRef: RefObject<HTMLHeadingElement>;
  children: ReactNode;
}

function Level({ heading, back, headingRef, children }: LevelProps) {
  return (
    <div className="Viewer-level">
      {back && <button type="button" className="Viewer-back" onClick={back.onClick}>
        {back.label}
      </button>}
      <h2 className="Viewer-heading" ref={headingRef} tabIndex={-1}>{heading}</h2>
      {children}
    </div>
  );
}

// 読み取れない記録の理由は、同じ文を 1 回だけ出す。ほかの記録はそのまま開ける。
function Problems({ library }: { library: ReadLibrary }) {
  const reasons = [...new Set(library.problems.map(row => row.reason))];
  return reasons.map(reason => <p className="MoveForm-problem" key={reason}>{reason}</p>);
}

/**
 * デッキの一覧 → デッキ（ルート）→ ルート（枝の一覧）→ 枝 の順にたどる。開く段は画面の中だけで
 * 覚え、保存先には書かない。段を移ったら、その段の見出しへフォーカスを移す。
 */
export function ViewerPages({ library, cardDb, authored }: PagesProps) {
  const [place, setPlace] = useState<Place>({});
  const headingRef = useRef<HTMLHeadingElement>(null);
  const hasMoved = useRef(false);
  useLayoutEffect(() => {
    if (hasMoved.current) headingRef.current?.focus();
  }, [place]);
  function go(next: Place) {
    hasMoved.current = true;
    setPlace(next);
  }
  const { deckId, routeId, branchId } = place;
  const deck = library.decks.find(row => row.draft.deckId === deckId);
  const route = library.routes.find(row => row.id === routeId);
  const level = { headingRef };
  if (deckId === undefined || !deck) {
    return (
      <Level {...level} heading={words.deckListHeading}>
        {deckId !== undefined && <p className="MoveForm-problem">{words.missingDeck}</p>}
        <Problems library={library} />
        <DeckList library={library} onOpen={id => go({ deckId: id })} />
      </Level>
    );
  }
  if (routeId === undefined || !route) {
    return (
      <Level {...level} heading={deck.name}
        back={{ label: words.toDecks, onClick: () => go({}) }}>
        {routeId !== undefined && <p className="MoveForm-problem">{words.missingRoute}</p>}
        <RouteList library={library} deckId={deckId} cardDb={cardDb}
          onOpen={id => go({ deckId, routeId: id })} />
      </Level>
    );
  }
  if (branchId === undefined) {
    return (
      <Level {...level} heading={route.title}
        back={{ label: words.toRoutes, onClick: () => go({ deckId }) }}>
        <RouteOverview route={route} onOpen={id => go({ deckId, routeId, branchId: id })} />
      </Level>
    );
  }
  const warned = getDeckWarnings(getWarningWorkspace(library), route.book.deck.deckId);
  return (
    <Level {...level} heading={getBranchName(route.book, branchId)}
      back={{ label: words.toBranches, onClick: () => go({ deckId, routeId }) }}>
      <ViewerBranch key={branchId} route={route} id={branchId} cardDb={cardDb}
        authored={authored} warned={warned} />
    </Level>
  );
}
