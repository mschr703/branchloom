// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { clickablePoint } from '../../scripts/installed-update-ui.mjs';

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

function place(element: Element, left = 20, top = 20) {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    left, top, right: left + 80, bottom: top + 30, width: 80, height: 30,
    x: left, y: top, toJSON: () => ({}),
  });
}

it('finds the bell while the update action is inside a closed notification panel', () => {
  document.body.innerHTML = '<button class="notification-trigger" aria-expanded="false" aria-label="Mitteilungen"></button>';
  const bell = document.querySelector('button')!;
  place(bell);
  expect(clickablePoint(document, '.release-update-notice .release-update-actions button', 'Später')).toBeNull();
  expect(clickablePoint(document, '.notification-trigger[aria-expanded="false"]')).toEqual({ x: 60, y: 35 });
  bell.setAttribute('aria-expanded', 'true');
  document.body.insertAdjacentHTML('beforeend', '<aside class="release-update-notice"><div class="release-update-actions"><button>Später</button><button>Aktualisieren</button></div></aside>');
  const later = document.querySelector('.release-update-actions button')!;
  place(later, 40, 60);
  expect(clickablePoint(document, '.release-update-notice .release-update-actions button', 'Später'))
    .toEqual({ x: 80, y: 75 });
  expect(clickablePoint(document, '.notification-trigger[aria-expanded="false"]')).toBeNull();
});

it('refuses disabled, hidden, offscreen or covered update controls', () => {
  document.body.innerHTML = '<aside class="release-update-notice"><div class="release-update-actions"><button>Später</button></div></aside>';
  const button = document.querySelector('button')!;
  place(button);
  button.disabled = true;
  expect(clickablePoint(document, '.release-update-actions button', 'Später')).toBeNull();
  button.disabled = false;
  button.style.display = 'none';
  expect(clickablePoint(document, '.release-update-actions button', 'Später')).toBeNull();
  button.style.display = '';
  place(button, 2000, 20);
  expect(clickablePoint(document, '.release-update-actions button', 'Später')).toBeNull();
  place(button);
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => document.body });
  expect(clickablePoint(document, '.release-update-actions button', 'Später')).toBeNull();
});
