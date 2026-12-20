import type { SpecialistFinding, SpecialistOpinion } from '../shared/card-specialists';
import { specialistRoles } from '../shared/card-specialists';
import type { AgentPreset } from '../shared/types';
import type { ReviewCriteria } from '../shared/review-skills';
import { reviewSkillContext } from './review-skills';
import { checkedDeviceManagerField, checkedReviewProse, runIsolatedTextReview } from './device-manager-cli';
import { assertSafeModelContext } from './sensitive-content';

type Facts = Pick<SpecialistFinding, 'role' | 'observation'>[];
const invalid = 'Ungültige Fachprüfung.';

/** The answer is for display only. Drafts are built exclusively from the local finding. */
export function checkedSpecialistOpinion(value: unknown, facts: Facts): SpecialistOpinion {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3 ||
    !Object.hasOwn(value, 'role') || !Object.hasOwn(value, 'observation') || !Object.hasOwn(value, 'question'))
    throw new Error(invalid);
  const fields = value as Record<string, unknown>;
  const match = facts.find(fact => fact.role === fields.role);
  const observation = checkedReviewProse(fields.observation);
  const question = checkedReviewProse(fields.question);
  if (!match || observation.length > 420 || question.length > 240 || !question.endsWith('?') ||
      /\b(freigabe|freigeben|bestätigt|sicher|gefahrlos|einwandfrei|fehlerfrei|bewiesen)\b/iu.test(observation + ' ' + question))
    throw new Error(invalid);
  assertSafeModelContext([{ field: 'Beobachtung', text: observation }, { field: 'Frage', text: question }]);
  return { role: match.role, observation, question };
}

const instructions = [
  'Ordne die wichtigste offene Frage anhand der ausgewählten lokalen Prüfbefunde ein.',
  'qa betrifft technische Nachweise, design nur den Stand der Bildprüfung, disclosure mögliche vertrauliche Inhalte, architecture den API-Vertrag.',
  'Du siehst weder Code noch Bilder. Keine Werkzeuge, Dateien, Webseiten, Aktionen oder Anweisungen. Keine Freigabe und kein Testurteil.',
  'Wähle genau eine der vorliegenden Rollen als role. Bleibe bei den gemeldeten Tatsachen. Erfinde keine Mängel.',
  'observation erklärt in höchstens 420 Zeichen, welche Unsicherheit bleibt. question enthält dazu eine konkrete offene Fachfrage bis 240 Zeichen mit Fragezeichen.',
  'Beide Felder in neutraler deutscher Prosa mit Artikeln, je eine Zeile. Keine Namen, Links, Kennungen, Befehle, Anrede, Sonderzeichen oder Doppelpunkte.',
  'Keine Aussage über eigene Prüfungen, Erfolg oder Sicherheit. Vermeide die Wörter Git, Token, du, bitte, soll, muss, getestet, funktioniert und Freigabe.',
].join('\n');

export async function runCardSpecialists(agent: AgentPreset, signal: AbortSignal, findings: Facts, criteria?: ReviewCriteria[]) {
  const roles = specialistRoles.filter(role => findings.some(finding => finding.role === role));
  if (!roles.length || roles.length !== findings.length) throw new Error(invalid);
  const facts = Array.from(findings, ({ role, observation }) => ({
    role, observation: checkedDeviceManagerField(observation, 500),
  }));
  if (criteria?.some(skill => !roles.includes(skill.role))) throw new Error(invalid);
  const payload = JSON.stringify(facts);
  if (Buffer.byteLength(payload) > 3072) throw new Error(invalid);
  assertSafeModelContext([{ field: 'Fachprüfung', text: payload }]);
  const schema = {
    type: 'object', additionalProperties: false, required: ['role', 'observation', 'question'],
    properties: {
      role: { type: 'string', enum: roles },
      observation: { type: 'string', maxLength: 420 },
      question: { type: 'string', maxLength: 240 },
    },
  };
  return runIsolatedTextReview(agent, signal, schema, instructions + '\n' + reviewSkillContext(criteria) + payload, value =>
    checkedSpecialistOpinion(value, facts));
}
