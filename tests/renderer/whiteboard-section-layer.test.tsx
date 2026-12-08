import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createWhiteboardSectionNodes, WhiteboardSectionSurface } from '../../src/renderer/components/WhiteboardSectionLayer';
import type { WhiteboardNode, WhiteboardSection } from '../../src/shared/types';

const section: WhiteboardSection = {
  id: 'group-one', projectId: 'project-one', title: 'Onboarding plan', x: 120, y: 80, width: 540, height: 360,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};
const member = { id: 'note-one', sectionId: section.id } as WhiteboardNode;

describe('whiteboard spatial sections', () => {
  it('renders a selected, movable section behind its member nodes', () => {
    const onResize = vi.fn();
    const [flowNode] = createWhiteboardSectionNodes({ sections: [section], nodes: [member], selectedSectionId: section.id, onResize });
    expect(flowNode).toMatchObject({
      id: 'whiteboard-section:group-one', type: 'whiteboardSection', position: { x: 120, y: 80 },
      style: { width: 540, height: 360 }, draggable: true, connectable: false, selectable: true,
      selected: true, zIndex: -1, ariaLabel: 'Bereich Onboarding plan, 1 Element, ausgewählt',
      data: { section, itemCount: 1, onResize },
    });
  });

  it('counts explicit membership instead of guessing from visual overlap', () => {
    const visualNeighbor = { id: 'note-two', x: 130, y: 90, sectionId: null } as WhiteboardNode;
    const [flowNode] = createWhiteboardSectionNodes({ sections: [section], nodes: [visualNeighbor], selectedSectionId: null, onResize: vi.fn() });
    expect(flowNode?.data.itemCount).toBe(0);
    expect(flowNode?.ariaLabel).toBe('Bereich Onboarding plan, 0 Elemente');
  });

  it('uses a compact title and count, with escaped user text', () => {
    const html = renderToStaticMarkup(createElement(WhiteboardSectionSurface, { title: '<Planning>', itemCount: 2 }));
    expect(html).toContain('&lt;Planning&gt;');
    expect(html).toContain('<span>2</span>');
    expect(html).not.toContain('Aufgabe');
  });
});
