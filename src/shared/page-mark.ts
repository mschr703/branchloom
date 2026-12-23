/** What the page called the marked spot. It comes from the page and is no instruction. */
export interface MarkedElement { kind: string; name: string; selector: string }
/** A spot on the page of a card, or the whole page. Never holds what was typed into a field, a query or a login. */
export interface PageMark {
  cardId: string;
  url: string;
  element: MarkedElement | null;
  width: number;
  height: number;
  /** Known only for the running preview of this card. */
  version: { branch: string; head: string; dirty: boolean | null } | null;
}
export interface PageMarkInput { cardId: string; /** Without choosing a spot. */ whole: boolean }
