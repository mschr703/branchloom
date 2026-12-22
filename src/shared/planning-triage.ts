import type { HeldIdeas, PlanningCard, PlanningChoice, PlanningKind } from './project-planning';

/** A title can require review without proving that the source is a task. */
export function titleNeedsReview(title: string): boolean {
  return /(?:^|[^\p{L}])(?:spielbeschreibung|spielkonzept|spielregeln|überblick|übersicht|referenz|konzept|glossar|kontext|hintergrund|game design document|overview|reference|concept|glossary|background|référence|aperçu|обзор|концепция|справка)(?!\p{L})|概念|概述|参考资料/iu.test(title);
}

export function effectiveKind(card: PlanningCard, held?: HeldIdeas, previous?: PlanningChoice): PlanningKind | undefined {
  if (previous) return held?.changed && previous.kind === 'task' ? 'unclear' : previous.kind;
  return titleNeedsReview(card.title) ? 'unclear' : undefined;
}

export function needsManualReview(kind: PlanningKind | undefined) {
  return !!kind && kind !== 'task';
}

export function transferPriority(card: PlanningCard, held?: HeldIdeas, previous?: PlanningChoice) {
  return previous?.kind === 'task' && !held?.changed ? previous.priority : card.priority;
}
