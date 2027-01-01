// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamCalendarView } from '../../src/renderer/components/TeamCalendarView';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { TeamCalendarEvent } from '../../src/shared/team-calendar';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const workspaceId = '8fc01e96-7038-4844-95d2-8b2f3dd6837a', projectId = '207ade91-4598-4ed1-b81e-d8d40bff0078';
const rights = { roleRevision: 1, projectAccess: 'edit' as const, canEditDraft: true, canManageTask: true, canStartAgent: true };
const members = [{ ...rights, id: 'mara', displayName: 'Mara Beispiel', role: 'owner' as const },
  { ...rights, id: 'ben', displayName: 'Ben Muster', role: 'developer' as const }, { ...rights, id: 'ida', displayName: 'Ida Probe', role: 'developer' as const }];
const day = (hour: number) => new Date(new Date().getFullYear(), new Date().getMonth(), 14, hour).toISOString();
const saved: TeamCalendarEvent = { id: '39aef13e-b110-4e27-a824-218952aa2ef0', projectId, kind: 'meeting', title: 'Speisekarte ansehen', startsAt: day(11), endsAt: day(12),
  timeZone: 'UTC', agenda: '', participantIds: ['ben'], cardId: null, revision: 3, cancelledAt: null, createdBy: 'mara', createdAt: day(1), updatedAt: day(1) };

let close: (() => Promise<void>) | undefined;
afterEach(async () => { await close?.(); close = undefined; Reflect.deleteProperty(window, 'studio'); window.localStorage.clear(); });

async function show({ events = [] as TeamCalendarEvent[], lead = true, canManage = true, language = 'de' as 'de' | 'en' } = {}) {
  const save = vi.fn(async (input: object) => ({ event: { ...saved, ...input } as TeamCalendarEvent, repeated: false }));
  Object.defineProperty(window, 'studio', { configurable: true, value: { saveTeamCalendarEvent: save,
    teamCalendarEvents: async () => ({ projectId, observedAt: new Date().toISOString(), events, truncated: false, ...(lead && { supportsManagerLead: true }) }) } });
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  close = async () => { await act(async () => { root.unmount(); }); host.remove(); };
  await act(async () => { root.render(<UiLanguageContext.Provider value={language}><TeamCalendarView workspaceId={workspaceId} projectId={projectId} currentMemberId="mara"
    canManage={canManage} members={members} cards={[]} onOpenCard={() => undefined} /></UiLanguageContext.Provider>); });
  const all = <T extends Element>(selector: string) => [...host.querySelectorAll<T>(selector)];
  const click = (target: string | HTMLElement) => act(async () => { const item = typeof target === 'string' ? host.querySelector<HTMLElement>(target)! : target; item.focus(); item.click(); });
  const view = {
    host, save, click,
    title: () => host.querySelector<HTMLInputElement>('.team-calendar-detail input[maxlength="160"]')!,
    agenda: () => host.querySelector<HTMLTextAreaElement>('.team-calendar-detail textarea')!,
    who: () => host.querySelector<HTMLInputElement>('.appointment-people input'),
    /** Who stands in the appointment, in the order of the line. */
    inside: () => all('.appointment-people-box > ul bdi').map(item => item.textContent),
    offered: () => all('.team-mention-list [role=option] bdi').map(item => item.textContent),
    option: (name: string) => all('.team-mention-list [role=option]').find(item => item.textContent!.includes(name))!,
    lead: () => host.querySelector<HTMLSelectElement>('.appointment-manager select'),
    type: (field: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
      field.focus();
      Object.getOwnPropertyDescriptor(field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
      field.setSelectionRange(value.length, value.length);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }),
    key: async (field: Element, key: string) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      await act(async () => { field.dispatchEvent(event); });
      return event.defaultPrevented;
    },
    choose: async (name: string) => {
      const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      await act(async () => { view.option(name).dispatchEvent(down); });
      expect(down.defaultPrevented).toBe(true);
    },
    remove: (name: string) => click(`.appointment-people button[aria-label="${name} entfernen"]`),
    submit: () => click('.team-calendar-actions .primary-button'),
  };
  if (canManage && !events.length) await click('[aria-label="Neuer Termin"], [aria-label="New event"]');
  else await click('.calendar-day-entry.event');
  return view;
}

it('takes whoever is mentioned in the title or the agenda into the appointment', async () => {
  const view = await show();
  expect(view.inside()).toEqual([]);
  await view.type(view.title(), 'Kurzer Stand mit @ben');
  expect(view.offered()).toEqual(['Ben Muster']);
  expect(await view.key(view.title(), 'Enter')).toBe(true);
  expect(view.title().value).toBe('Kurzer Stand mit @Ben Muster ');
  expect(view.offered()).toEqual([]);
  expect(view.inside()).toEqual(['Ben Muster']);
  await view.type(view.agenda(), 'Preise klärt @');
  // Everybody can be meant here, the person who writes as well. The manager comes last.
  expect(view.offered()).toEqual(['Mara Beispiel', 'Ben Muster', 'Ida Probe', 'Manager']);
  await view.choose('Ida Probe');
  expect(view.agenda().value).toBe('Preise klärt @Ida Probe ');
  expect(view.inside()).toEqual(['Ben Muster', 'Ida Probe']);
  // Who is in it is decided in one place. A sentence that is written anew does not send anybody away.
  await view.type(view.title(), 'Kurzer Stand');
  await view.type(view.agenda(), 'Preise klären, noch einmal mit @Ida Pro');
  await view.key(view.agenda(), 'Enter');
  expect(view.inside()).toEqual(['Ben Muster', 'Ida Probe']);
  await view.submit();
  expect(view.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Kurzer Stand', agenda: 'Preise klären, noch einmal mit @Ida Probe ', participantIds: ['ben', 'ida'] }));
  expect(view.save.mock.calls[0]![0]).not.toHaveProperty('managerLeadMinutes');
});

it('leaves a full title as it is and still takes the chosen person along', async () => {
  const view = await show();
  await view.type(view.title(), 'x'.repeat(154) + ' @ben');
  await view.key(view.title(), 'Enter');
  expect(view.title().value).toBe('x'.repeat(154) + ' @ben');
  expect(view.offered()).toEqual([]);
  expect(view.inside()).toEqual(['Ben Muster']);
});

it('brings several people in and out in the line under the title', async () => {
  const view = await show(), who = view.who()!;
  expect(who.getAttribute('role')).toBe('combobox');
  expect(view.offered()).toEqual([]);
  await view.click(who);
  expect(view.offered()).toEqual(['Mara Beispiel', 'Ben Muster', 'Ida Probe', 'Manager']);
  expect(view.option('Mara').textContent).toContain('Du auf diesem Gerät');
  expect(view.option('Manager').textContent).toContain('erinnert alle, die dabei sind');
  const list = view.host.querySelector('.team-mention-list')!;
  expect(list.getAttribute('aria-multiselectable')).toBe('true');
  expect(who.getAttribute('aria-controls')).toBe(list.id);
  // The list stays, so the next one is a single click. A second click takes the same person out again.
  await view.choose('Ben Muster');
  await view.choose('Mara Beispiel');
  expect(view.inside()).toEqual(['Ben Muster', 'Mara Beispiel']);
  expect(view.option('Ben').getAttribute('aria-selected')).toBe('true');
  expect(view.option('Ida').getAttribute('aria-selected')).toBe('false');
  await view.choose('Mara Beispiel');
  expect(view.inside()).toEqual(['Ben Muster']);
  // Nothing is chosen in advance, so a stray Enter brings nobody in.
  await view.key(who, 'Enter');
  expect(view.inside()).toEqual(['Ben Muster']);
  await view.type(who, '@id');
  expect(view.offered()).toEqual(['Ida Probe']);
  await view.key(who, 'Tab');
  expect(who.value).toBe('');
  expect(view.inside()).toEqual(['Ben Muster', 'Ida Probe']);
  // Escape belongs to the list first. The appointment stays open.
  expect(await view.key(who, 'Escape')).toBe(true);
  expect(view.offered()).toEqual([]);
  expect(view.who()).not.toBeNull();
  await view.remove('Ben Muster');
  expect(view.inside()).toEqual(['Ida Probe']);
  expect(document.activeElement).toBe(who);
  expect(view.offered()).toEqual([]);
  await view.key(who, 'Backspace');
  expect(view.inside()).toEqual([]);
  await view.key(who, 'ArrowDown');
  await view.key(who, 'ArrowDown');
  await view.key(who, 'ArrowDown');
  expect(who.getAttribute('aria-activedescendant')).toBe(view.option('Ben').id);
  await view.key(who, 'Enter');
  expect(view.inside()).toEqual(['Ben Muster']);
});

it('takes a full name along when the field is left and says when nobody has the name', async () => {
  const view = await show(), who = view.who()!;
  await view.type(who, 'Otto');
  expect(view.offered()).toEqual([]);
  expect(view.host.querySelector('.appointment-people [role=status]')!.textContent).toBe('In diesem Projekt heißt niemand so.');
  await act(async () => { who.blur(); });
  // Only names in the line count. Something half typed does not look like a guest.
  expect(who.value).toBe('');
  expect(view.inside()).toEqual([]);
  await view.type(who, 'ida probe');
  await act(async () => { who.blur(); });
  expect(view.inside()).toEqual(['Ida Probe']);
  await view.type(who, 'ida probe');
  await act(async () => { who.blur(); });
  expect(view.inside()).toEqual(['Ida Probe']);
});

it('lets the manager remind everybody who is in it, and never leaves it alone in there', async () => {
  const view = await show(), who = view.who()!;
  expect(view.lead()).toBeNull();
  await view.type(view.title(), 'Planung mit @Man');
  await view.key(view.title(), 'Enter');
  expect(view.title().value).toBe('Planung mit @Manager ');
  // Somebody has to be reminded, so the person who asks for it is in it as well.
  expect(view.inside()).toEqual(['Mara Beispiel', 'Manager']);
  expect(view.lead()!.value).toBe('15');
  expect(view.lead()!.selectedOptions[0]!.textContent).toBe('15 Minuten vorher');
  expect(view.lead()!.options[0]!.textContent).toBe('Zum Beginn');
  expect(view.lead()!.closest('.appointment-manager')!.textContent).toContain('Der Manager erinnert alle');
  await act(async () => { const lead = view.lead()!; lead.value = '60'; lead.dispatchEvent(new Event('change', { bubbles: true })); });
  // Mentioning it once more does not reset the time.
  await view.type(view.agenda(), '@manager');
  await view.key(view.agenda(), 'Enter');
  expect(view.lead()!.value).toBe('60');
  await view.remove('Mara Beispiel');
  expect(view.inside()).toEqual([]);
  expect(view.lead()).toBeNull();
  await view.type(who, 'Ben');
  await view.key(who, 'Enter');
  expect(view.inside()).toEqual(['Ben Muster', 'Manager']);
  await view.submit();
  expect(view.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ participantIds: ['ben'], managerLeadMinutes: 60 }));
});

it('takes the manager out of a saved appointment', async () => {
  const view = await show({ events: [{ ...saved, managerLeadMinutes: 0 }] });
  expect(view.inside()).toEqual(['Ben Muster', 'Manager']);
  expect(view.lead()!.selectedOptions[0]!.textContent).toBe('Zum Beginn');
  await view.remove('Manager');
  expect(view.inside()).toEqual(['Ben Muster']);
  await view.submit();
  expect(view.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ eventId: saved.id, participantIds: ['ben'], managerLeadMinutes: null }));
});

it('offers the manager nowhere while the team server has no place for it', async () => {
  const view = await show({ lead: false });
  await view.click(view.who()!);
  expect(view.offered()).toEqual(['Mara Beispiel', 'Ben Muster', 'Ida Probe']);
  await view.type(view.title(), 'Planung mit @Man');
  expect(view.offered()).toEqual([]);
  await view.key(view.title(), 'Enter');
  expect(view.inside()).toEqual([]);
});

it('shows who is in it to people who may only read, without anything to press', async () => {
  const view = await show({ events: [{ ...saved, participantIds: ['ben', 'gone', 'mara'], managerLeadMinutes: 30 }], canManage: false });
  expect(view.inside()).toEqual(['Ben Muster', 'Mitglied nicht mehr verfügbar', 'Mara Beispiel', 'Manager']);
  expect(view.host.querySelector('.appointment-people')!.textContent).toContain('(du)');
  expect(view.who()).toBeNull();
  expect(view.host.querySelectorAll('.appointment-people button')).toHaveLength(0);
  expect(view.lead()!.matches(':disabled')).toBe(true);
  // The list of the month says the same.
  expect(view.host.querySelector('.calendar-guests')!.textContent).toBe('Ben MusterMara Beispiel (du)Manager');
});

it('speaks the language of the app', async () => {
  const view = await show({ language: 'en' });
  await view.click(view.who()!);
  await view.choose('Manager');
  expect(view.host.querySelector('.appointment-people')!.textContent).toContain('People');
  expect(view.host.querySelector('.appointment-manager')!.textContent).toContain('The manager reminds everybody');
  expect(view.lead()!.selectedOptions[0]!.textContent).toBe('15 minutes before');
  expect(view.host.querySelector('.team-calendar-detail')!.textContent).not.toMatch(/Dabei|erinnert|vorher/);
});
