import type { ComparisonBlock, ComparisonSide } from './comparisonSides';

/** 比較の見出しごとの欄が受け取るもの。names は両側の列の名前（無誘発ルートと比べる枝）。 */
export interface ComparisonBlocksProps {
  blocks: readonly ComparisonBlock[];
  names: { before: string; after: string };
}

function SideContent({ side }: { side: ComparisonSide }) {
  if (side.kind === 'text') return <p className="GoalNotes-text">{side.text}</p>;
  if (side.kind === 'unknown') return <p className="Comparison-unknown">{side.text}</p>;
  return (
    <ul className="Comparison-lines">
      {side.lines.map((line, index) => <li key={index}>{line}</li>)}
    </ul>
  );
}

function Side({ name, side }: { name: string; side: ComparisonSide }) {
  return (
    <div className="Comparison-side">
      <p className="Comparison-sideName">{name}</p>
      <SideContent side={side} />
    </div>
  );
}

/**
 * 見出しの順に、無誘発ルートと枝の値を並べる。PC では左右に、幅の狭い画面では上下に並ぶ。
 * どちらの側の値かが分かるよう、各行の両側に枝の名前を添える。
 */
export function ComparisonBlocks({ blocks, names }: ComparisonBlocksProps) {
  return (
    <>
      {blocks.map(block => (
        <div className="Comparison-block" key={block.heading}>
          <h5 className="ZoneList-heading">{block.heading}</h5>
          {block.note && <p className="Comparison-unknown">{block.note}</p>}
          {block.rows.map((row, index) => (
            <div className="Comparison-row" key={index}>
              {row.label && <p className="Comparison-label">{row.label}</p>}
              <div className="Comparison-pair">
                <Side name={names.before} side={row.before} />
                <Side name={names.after} side={row.after} />
              </div>
            </div>
          ))}
        </div>
      ))}
    </>
  );
}
