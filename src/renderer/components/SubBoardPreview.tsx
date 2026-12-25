import { useMemo } from 'react';
import { PREVIEW_HEIGHT, PREVIEW_WIDTH, whiteboardPreview } from '../whiteboard-preview';

/** The inside of a whiteboard on its tile, as small as a stamp. The count below says the same in words. */
export function SubBoardPreview({ whole, boardId }: { whole: Parameters<typeof whiteboardPreview>[0]; boardId: string }) {
  const { boxes, areas, lines } = useMemo(() => whiteboardPreview(whole, boardId), [whole, boardId]);
  return <svg className={'wb-sub-board-map' + (boxes.length + areas.length + lines.length ? '' : ' is-empty')} viewBox={`0 0 ${PREVIEW_WIDTH} ${PREVIEW_HEIGHT}`} aria-hidden="true">
    {areas.map(item => <rect key={item.id} className="is-area" x={item.x} y={item.y} width={item.width} height={item.height} rx="2" />)}
    {lines.map(item => <line key={item.id} x1={item.x1} y1={item.y1} x2={item.x2} y2={item.y2} />)}
    {boxes.map(item => <rect key={item.id} className={'is-' + item.kind} x={item.x} y={item.y} width={item.width} height={item.height} rx="1.5" />)}
  </svg>;
}
