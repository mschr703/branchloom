import { createContext, useContext, useMemo } from 'react';
import { Layers2 } from 'lucide-react';
import type { WhiteboardSnapshot } from '../../shared/types';
import { whiteboardInside } from '../../shared/whiteboard-levels';
import { PREVIEW_HEIGHT, PREVIEW_WIDTH, whiteboardPreview } from '../whiteboard-preview';
import { useWhiteboardLevelText } from './whiteboard-level-language';

/** The whole whiteboard as a proposal would leave it. While it is compared, the tiles draw this one. */
export const ProposedWhole = createContext<WhiteboardSnapshot | null>(null);

/** The inside of a whiteboard on its tile, as small as a stamp. The count below says the same in words. */
export function SubBoardPreview({ whole, boardId }: { whole: Parameters<typeof whiteboardPreview>[0]; boardId: string }) {
  const shown = useContext(ProposedWhole) ?? whole;
  const { boxes, areas, lines } = useMemo(() => whiteboardPreview(shown, boardId), [shown, boardId]);
  return <svg className={'wb-sub-board-map' + (boxes.length + areas.length + lines.length ? '' : ' is-empty')} viewBox={`0 0 ${PREVIEW_WIDTH} ${PREVIEW_HEIGHT}`} aria-hidden="true">
    {areas.map(item => <rect key={item.id} className="is-area" x={item.x} y={item.y} width={item.width} height={item.height} rx="2" />)}
    {lines.map(item => <line key={item.id} x1={item.x1} y1={item.y1} x2={item.x2} y2={item.y2} />)}
    {boxes.map(item => <rect key={item.id} className={'is-' + item.kind} x={item.x} y={item.y} width={item.width} height={item.height} rx="1.5" />)}
  </svg>;
}

/** The tile of a whiteboard that is only proposed. It opens once it is saved. */
export function ProposedBoardTile({ title, description, boardId, kind = true }: { title: string; description: string; boardId: string; /** The shared Whiteboard does not write on its boxes what they are. */ kind?: boolean }) {
  const text = useWhiteboardLevelText(), whole = useContext(ProposedWhole);
  return <>{whole && <SubBoardPreview whole={whole} boardId={boardId} />}{kind && <span className="wb-node-kind"><Layers2 size={13} aria-hidden="true" />{text.board}</span>}<strong>{title}</strong>
    {description && <span className="wb-node-description">{description}</span>}
    {whole && <div className="wb-sub-board-foot"><span>{text.count(whiteboardInside(whole, boardId))}</span></div>}</>;
}
