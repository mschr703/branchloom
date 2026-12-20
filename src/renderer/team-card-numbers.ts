/** Use six characters where possible. Only sorted neighbours can share a longer prefix.
 * The display number is not an identifier. All actions keep the full card ID. */
export function teamCardNumbers(cards: readonly { id: string }[]) {
  const ids = cards.map(card => card.id).sort();
  return new Map(ids.map((id, i) => {
    let length = 6;
    while (length < id.length && (ids[i - 1]?.startsWith(id.slice(0, length)) ||
      ids[i + 1]?.startsWith(id.slice(0, length)))) length++;
    return [id, '#' + id.slice(0, length)];
  }));
}
