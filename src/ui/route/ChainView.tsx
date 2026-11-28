import type { RouteSession } from '../../moves';
import { listChainRows, listTriggerRows } from './chainRows';
import { routeScreenMessages as messages } from './routeScreenMessages';

/** 組んでいるチェーンと、発動順を指定してまだ発動していない誘発効果を出す。どちらも無ければ出さない。 */
export function ChainView({ session }: { session: RouteSession }) {
  const links = listChainRows(session);
  const triggers = listTriggerRows(session);
  if (!links.length && !triggers.length) return null;
  return (
    <div className="ChainView">
      {links.length > 0 && (
        <>
          <h3 className="RouteSection-subheading">{messages.chainHeading}</h3>
          <ol className="ChainView-rows">
            {links.map(row => (
              <li className="ChainView-row" key={row.id}>
                <span>{row.text}</span>
                {row.status && <span className="ChainView-status">{row.status}</span>}
              </li>
            ))}
          </ol>
        </>
      )}
      {triggers.length > 0 && (
        <>
          <h3 className="RouteSection-subheading">{messages.triggersHeading}</h3>
          <ol className="ChainView-rows ChainView-triggers">
            {triggers.map(row => <li className="ChainView-row" key={row.id}>{row.text}</li>)}
          </ol>
        </>
      )}
    </div>
  );
}
