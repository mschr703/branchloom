/** Page scripts that name an element the way a person would, without reading what is in a field. */
export const ELEMENT_NAMES = `
  const short = (value, length) => String(value ?? '').replace(/\\s+/g, ' ').trim().slice(0, length);
  const label = (element) => [...element.labels?.[0]?.childNodes ?? []].filter((part) => !part.contains(element)).map((part) => part.textContent).join(' ').trim();
  const kind = (element) => { const tag = element.localName; return element.getAttribute('role') || (tag === 'a' ? 'link' : tag === 'input' ? element.type : element.isContentEditable ? 'text' : tag); };
  const name = (element) => { const by = element.getAttribute('aria-labelledby'), named = by && by.split(/\\s+/).map((id) => document.getElementById(id)?.innerText).join(' ');
    const field = /^(input|textarea|select)$/.test(element.localName), button = /^(button|submit|reset)$/.test(element.type);
    return short(element.getAttribute('aria-label') || named || (field ? label(element) || (button ? element.value : '') || element.placeholder || element.name : element.innerText || element.alt || element.querySelector('img')?.alt) || element.title, 80); };`;

/** A short CSS path from the nearest id. */
export const ELEMENT_PATH = `
  const pathOf = (node) => {
    const path = [];
    for (let current = node, depth = 0; current && depth < 5; depth++, current = current.parentElement) {
      let part = current.tagName.toLowerCase();
      if (current.id) { path.unshift(part + '#' + CSS.escape(current.id.slice(0, 80))); break; }
      const siblings = [...current.parentElement?.children ?? []].filter((child) => child.tagName === current.tagName);
      if (siblings.length > 1) part += ':nth-of-type(' + (siblings.indexOf(current) + 1) + ')';
      path.unshift(part);
    }
    return path.join(' > ');
  };`;
