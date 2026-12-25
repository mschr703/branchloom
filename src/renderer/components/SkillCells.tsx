import type { ReactNode } from 'react';
import { skillKey, type ProjectSkill } from '../../shared/skill-library';
import type { LanguagePreference } from '../language';
import type { SkillShelf } from '../use-skill-shelf';
import type { SkillReviewRequest } from './SkillReview';
import { skillLibraryCopy } from './skill-library-copy';

export function SkillGrid({ children }: { children: ReactNode }) { return <div className="skill-grid">{children}</div>; }
export function SkillCell({ title, text, note, state, fresh, busy, onOpen }: {
  title: string; text?: string; note?: string; state?: string; /** Asks for a look. */ fresh?: boolean; busy?: boolean; onOpen: () => void;
}) {
  return <button type="button" className="skill-cell" disabled={busy} onClick={onOpen}>
    <span><strong><bdi>{title}</bdi></strong>{state && <em data-fresh={fresh || undefined}>{state}</em>}</span>
    {text && <span>{text}</span>}{note && <small>{note}</small>}
  </button>;
}

/** What is in use, for everybody or only here. Everything else about a skill, also how to remove it, is one click away. */
export function UsedSkills({ language, skills, shelf, busy, mayUpdate, onReview }: {
  language: LanguagePreference; skills: ProjectSkill[]; shelf: SkillShelf; busy: boolean; mayUpdate: boolean; onReview: (review: SkillReviewRequest) => void;
}) {
  const t = skillLibraryCopy(language);
  return <SkillGrid>{skills.map(skill => {
    const newer = mayUpdate ? shelf.newer(skill) : undefined, state = skill.state === 'withdrawn' ? 'withdrawn' : newer ? 'update' : skill.state === 'missing' ? 'missing' : undefined;
    return <SkillCell key={skillKey(skill)} title={skill.title} text={shelf.listed(skill)?.text[language] ?? (skill.description || skill.repository)} busy={busy}
      state={state && t(state)} fresh={state === 'withdrawn' || state === 'update'}
      onOpen={() => onReview({ title: skill.title, skill, sources: [newer ? { from: 'catalog', id: newer.id } : { from: 'project', key: skillKey(skill) }] })} />;
  })}</SkillGrid>;
}
