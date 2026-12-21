/** These are planning questions about one selected team card. A reply is never a review receipt. */
export const teamSpecialistAssignments = {
  design: 'Welche konkrete Abnahmefrage zur Bedienung, Lesbarkeit oder Tastaturnavigation bleibt offen?',
  disclosure: 'Welche Zugriffsgrenze oder welcher Umgang mit vertraulichen Daten braucht vor der Freigabe einen Beleg?',
} as const;
export type TeamSpecialistRole = keyof typeof teamSpecialistAssignments;
export const teamSpecialistFocus = {
  keyboard: { role: 'design', task: 'Welcher Nachweis zur Tastaturbedienung und zur sichtbaren Fokusreihenfolge fehlt?' },
  legibility: { role: 'design', task: 'Welche Ansicht oder Fenstergröße braucht einen Nachweis zu Kontrast und Lesbarkeit?' },
  access: { role: 'disclosure', task: 'Welche Rolle darf welche Daten lesen oder ändern und welche Berechtigungsgrenze ist noch offen?' },
  data: { role: 'disclosure', task: 'Welche personenbezogenen Daten werden tatsächlich benötigt und wo bleibt ihre Sichtbarkeit ungeklärt?' },
  duplicatePayment: { role: 'disclosure', task: 'Welcher Nachweis fehlt, dass gleichzeitige Anfragen für denselben Kauf höchstens eine Abbuchung auslösen?' },
} as const;
export type TeamSpecialistReason = 'named' | 'unique' | 'blocked' | 'topic';
export const teamSpecialistSteps = {
  prerequisite: 'Zuerst den ausstehenden Vorgänger klären.',
  question: 'Die offene Rückfrage in der Absprache klären.',
  changed: 'Die Absprache mit dem aktuellen Kartenstand vergleichen.',
  failed: 'Den fehlgeschlagenen Lauf oder Prüfschritt vor der Abnahme klären.',
  blocked: 'Den Blocker in den Kartenabsprachen prüfen.',
  running: 'Vor der Abnahme das Ergebnis des vorgemerkten oder laufenden Auftrags abwarten.',
  unverified: 'Die gemeinsame Prüfung der Karten ist noch offen.',
  planning: 'Die Fachfrage bei der Planung der Abnahme klären.',
} as const;

export interface TeamSpecialistTask {
  role: TeamSpecialistRole;
  title: string;
  activity: string;
  criteria?: string[];
  guidance?: string;
  trigger: 'title' | 'label' | 'question';
  focus?: keyof typeof teamSpecialistFocus;
  /** Completed run advisory uses a fixed category, not the team card title. */
  handoff?: true;
  blocker: keyof typeof teamSpecialistSteps;
}

export function teamSpecialistAssignment(task: TeamSpecialistTask): string {
  return task.focus ? teamSpecialistFocus[task.focus].task : teamSpecialistAssignments[task.role];
}

/** All metadata below stays on the device. Only the task goes to the specialist. */
export interface TeamSpecialistPlan {
  task: TeamSpecialistTask;
  automaticReason?: TeamSpecialistReason;
  cardId: string;
  number: number;
  assignee: string | null;
  prerequisiteId?: string;
  cardRevision?: number;
  sourceRunId?: string;
  reviewer: { name: string; model: string | null; managerProfile: boolean; profileRole?: 'design' | 'review' };
}
export interface TeamSpecialistOffer extends TeamSpecialistPlan { approval: string }
export interface TeamSpecialistReply extends TeamSpecialistPlan {
  observation: string;
  question: string;
  tokens?: import('./usage').CodexTokenUsage;
  requestId?: string;
  finishedAt?: string;
}

/** Numbered data for the final manager request, without card IDs, member or profile names. */
export interface TeamSpecialistNote {
  number: number;
  role: TeamSpecialistRole;
  blocker: TeamSpecialistTask['blocker'];
  observation: string;
  question: string;
}
