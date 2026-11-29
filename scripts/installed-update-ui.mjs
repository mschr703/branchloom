/** Return a point only for an enabled, visible control in the current renderer. */
export function clickablePoint(doc, selector, exactText = null) {
  const element = [...doc.querySelectorAll(selector)]
    .find((candidate) => exactText === null || candidate.textContent?.trim() === exactText);
  if (!element || element.disabled) return null;
  const style = doc.defaultView?.getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  if (style?.display === 'none' || style?.visibility === 'hidden' || style?.opacity === '0' ||
    rect.width <= 0 || rect.height <= 0 || rect.right <= 0 || rect.bottom <= 0 ||
    rect.left >= doc.defaultView.innerWidth || rect.top >= doc.defaultView.innerHeight) return null;
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const hit = typeof doc.elementFromPoint === 'function' ? doc.elementFromPoint(x, y) : null;
  if (hit && !element.contains(hit)) return null;
  return { x, y };
}
