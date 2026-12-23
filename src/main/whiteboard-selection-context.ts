// Preserve the full selection for freshness checks and citations, but bound text sent to the model.
type Box = { id: string; title: string; description: string; planState: string; cardStatus?: string | null; place?: number[]; subBoard?: true };
type Link = { sourceId: string; targetId: string; label: string };
export function selectionContext(sources: Box[], connections: Link[]) {
  const overview = sources.length > 12;
  const ids = new Map(sources.map((source, i) => [source.id, 'B' + (i + 1)]));
  const resolve = (id: unknown): unknown => {
    if (!overview || typeof id !== 'string' || !/^B[1-9]\d{0,2}$/.test(id)) return id;
    return sources[Number(id.slice(1)) - 1]?.id ?? id;
  };
  if (!overview) return { boxes: sources, links: connections, resolve, alias: (id: string) => id, guide: '' };
  const perBox = Math.min(480, Math.floor(20000 / sources.length));
  const clip = (value: string, limit: number) => value.length <= limit ? value : value.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '') + '…';
  const boxes = sources.map(item => {
    const title = clip(item.title, Math.min(120, perBox));
    const remaining = perBox - title.length;
    return [ids.get(item.id), item.planState, title,
      ...(remaining > 8 && item.description ? [clip(item.description, remaining)] : []),
      ...(item.cardStatus ? [{ column: clip(item.cardStatus, 60) }] : []), ...(item.place ? [item.place] : []),
      ...(item.subBoard ? ['subBoard'] : [])];
  });
  const links = connections.map(edge => [ids.get(edge.sourceId), ids.get(edge.targetId), edge.label]);
  return { boxes, links, resolve, alias: (id: string) => ids.get(id) ?? id, guide: 'Compact overview. Rows are [box ID, planState, title, optional excerpt, optional card status, optional place, optional "subBoard"]. Use B1, B2, etc. as IDs. Ellipses indicate truncation. Links are [from, to, label], at most 24. Never infer missing detail or dependencies.' };
}
