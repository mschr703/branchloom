import { act } from 'react';

/** One filter of a menu, by what it is called for the ears. */
export function filterChoice(host: ParentNode, label: string) {
  const buttons = () => [...host.querySelectorAll<HTMLButtonElement>(`.filter-choice[aria-label="${label}"] button`)];
  return {
    /** What is chosen, or nothing. */
    get value() { return buttons().find(button => button.getAttribute('aria-pressed') === 'true')?.textContent ?? ''; },
    get names() { return buttons().map(button => button.textContent); },
    choose: (name: string) => act(async () => {
      const button = buttons().find(item => item.textContent === name);
      if (!button) throw new Error(`"${label}" has no ${name}, only ${buttons().map(item => item.textContent).join(', ')}`);
      button.click();
    }),
  };
}
