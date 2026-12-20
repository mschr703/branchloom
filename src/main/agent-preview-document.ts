/** The isolated reader owns its document. No markup supplied by the page becomes a live element. */
export function mountOfflineDocument(doc: Document, source: string) {
  const view = doc.defaultView;
  if (!view || !source || source.length > 500_000) throw new Error('unsupported');
  const template = doc.createElement('template');
  template.innerHTML = source;
  const inert = template.content;
  // A login, form, application shell or embedded document is not a supported offline preview.
  if (inert.querySelector('form, input, select, textarea, iframe, frame, object, embed, [contenteditable], [role="textbox"], [role="form"]'))
    throw new Error('unsupported');
  if (inert.querySelectorAll('*').length > 4000) throw new Error('too-large');
  const excluded = 'script, style, noscript, template, title, head, svg, math, audio, video, canvas, picture, button, [hidden], [inert], [aria-hidden=true]';
  const passive = new Set(['article','section','header','footer','main','nav','aside','div','span','p','em','strong','i','b','u',
    'code','pre','blockquote','ul','ol','li','br','hr','mark','small','table','tbody','thead','tr','th','td','h1','h2','h3','h4','h5','h6']);
  const items: { node: HTMLDetailsElement; trigger: HTMLElement; label: string }[] = [];
  let nodes = 0;
  let chars = 0;
  function collectText(node: Node, out: Node, depth: number, inline: boolean): void {
    if (++nodes > 8000 || depth > 64) throw new Error('too-large');
    if (node.nodeType === 3) {
      const text = (node.nodeValue ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/gu, '');
      chars += text.length;
      if (chars > 120_000) throw new Error('too-large');
      out.appendChild(doc.createTextNode(text));
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml' || element.matches(excluded)) return;
    const style = (element as HTMLElement).style;
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return;
    if (!inline && element.localName === 'details') {
      const summary = element.firstElementChild;
      if (!summary || summary.localName !== 'summary' || summary.matches(excluded) || items.length >= 30) return;
      const node = doc.createElement('details');
      const trigger = doc.createElement('summary');
      for (const child of Array.from(summary.childNodes)) collectText(child, trigger, depth + 1, true);
      const label = (trigger.textContent ?? '').replace(/\s+/gu, ' ').trim();
      if (!label || label.length > 90) return;
      trigger.textContent = label;
      node.appendChild(trigger);
      node.open = element.hasAttribute('open');
      items.push({ node, trigger, label });
      for (const child of Array.from(element.childNodes)) {
        if (child !== summary) collectText(child, node, depth + 1, false);
      }
      out.appendChild(node);
      return;
    }
    const parent = !inline && passive.has(element.localName) ? out.appendChild(doc.createElement(element.localName)) : out;
    for (const child of Array.from(element.childNodes)) collectText(child, parent, depth + 1, inline);
  }
  const main = doc.createElement('main');
  for (const child of Array.from(inert.childNodes)) collectText(child, main, 0, false);
  if (!main.textContent?.trim()) throw new Error('unsupported');
  doc.body.replaceChildren(main);
  const win = view;
  function visible(element: HTMLElement): boolean {
    const rect = element.getBoundingClientRect();
    const x = Math.floor(rect.left + rect.width / 2);
    const y = Math.floor(rect.top + rect.height / 2);
    if (!rect.width || !rect.height || y < 0 || y >= win.innerHeight || x < 0 || x >= win.innerWidth) return false;
    return doc.elementFromPoint(x, y) === element;
  }
  function observe() {
    if (!main.isConnected || items.some(({ node, trigger, label }) => !main.contains(node) ||
        node.firstElementChild !== trigger || trigger.textContent !== label)) throw new Error('target-unavailable');
    return {
      y: Math.round(win.scrollY), height: win.innerHeight, total: doc.documentElement.scrollHeight,
      sections: items.map(({ node, trigger, label }, index) => ({ index, label, open: node.open, visible: visible(trigger) })),
    };
  }
  // Keep the only possible reset target inside this isolated document, including fractional scroll positions.
  let start: { y: number; opened: boolean[] } | undefined;
  function mark(keep: boolean) {
    const page = observe();
    start = keep ? { y: win.scrollY, opened: items.map(item => item.node.open) } : undefined;
    return page;
  }
  function restore() {
    const target = start;
    if (!target) throw new Error('unavailable');
    start = undefined;
    observe();
    items.forEach((item, index) => { item.node.open = target.opened[index]!; });
    win.scrollTo(0, target.y);
    return observe();
  }
  function act(direction: 'up' | 'down' | 'toggle', index?: number) {
    if (direction === 'up' || direction === 'down') {
      const y = win.scrollY;
      win.scrollBy(0, (direction === 'up' ? -1 : 1) * Math.floor(win.innerHeight * 0.8));
      if (win.scrollY === y) throw new Error('unchanged');
    } else {
      const item = index !== undefined && Number.isInteger(index) ? items[index] : undefined;
      if (direction !== 'toggle' || !item || !item.trigger.isConnected || item.trigger.parentElement !== item.node ||
          item.node.firstElementChild !== item.trigger || item.trigger.textContent !== item.label || !visible(item.trigger))
        throw new Error('target-unavailable');
      const previous = item.node.open;
      // Only a freshly constructed native summary can be activated. No pointer coordinates leave this world.
      item.trigger.click();
      if (item.node.open === previous) throw new Error('unchanged');
    }
    return observe();
  }
  return { observe, act, mark, restore };
}
