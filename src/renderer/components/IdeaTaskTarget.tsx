import { useEffect, useState } from 'react';
import { appendedTaskDescription, type StarterCards, type StarterScope, type TaskAppendPreview } from '../../shared/starter-pack';
import { DESCRIPTION_MAX } from '../../shared/team-card-description';
import { useUiLanguage } from '../ui-language';
import { taskText } from './idea-task-language';
import { planningText } from './project-planning-language';

type Props = {
  scope: StarterScope;
  digest: string;
  addition: string;
  busy: boolean;
  back: () => void;
  apply: (preview: TaskAppendPreview) => void;
};

/** The board sees no draft text until the final confirmation. */
export function IdeaTaskTarget({ scope, digest, addition, busy, back, apply }: Props) {
  const language = useUiLanguage(), t = taskText(language), p = planningText(language, true);
  const [targets, setTargets] = useState<StarterCards['targets']>();
  const [selected, choose] = useState('');
  const [preview, show] = useState<TaskAppendPreview>();
  const [problem, fail] = useState<'stale' | 'hidden' | 'unsupported'>();
  useEffect(() => {
    let current = true;
    show(undefined);
    fail(undefined);
    void window.studio.starterCards({ ...scope, action: 'targets', digest, ...(selected && { cardId: selected }) })
      .then(reply => {
        if (!current) return;
        if (!selected && reply.targets) setTargets(reply.targets);
        else if (reply.unsupported) fail('unsupported');
        else if (reply.protected) fail('hidden');
        else if (reply.preview?.target.id === selected && reply.preview.target.source === digest) show(reply.preview);
        else fail('stale');
      }, () => { if (current) fail('stale'); });
    return () => { current = false; };
  }, [scope.projectId, scope.team?.workspaceId, scope.team?.expectedMemberId, digest, selected]);
  const duplicate = preview?.description.includes(addition);
  const long = preview && appendedTaskDescription(preview.description, addition).length > DESCRIPTION_MAX;
  return <>
    <section className="itp-target">
      <label>{t('chooseCard')}
        <select autoFocus value={selected} aria-busy={!targets && !problem} disabled={busy || targets?.length === 0} onChange={event => {
          show(undefined);
          choose(event.target.value);
        }}>
          <option value="">{!targets && !problem ? p('loading') : p('select')}</option>
          {targets?.map(card => <option value={card.id} key={card.id}>{card.column} · {card.title}</option>)}
        </select>
      </label>
      {problem ? <p role="alert">{problem === 'hidden' ? t('hiddenText') : problem === 'unsupported' ? t('updateTeam') : p('stale')}</p>
        : !targets || selected && !preview ? <p role="status">{p('loading')}</p>
          : !targets.length ? <p role="status">{t('appendEmpty')}</p> : null}
      {preview && <div>
        <strong>{t('before')}</strong>
        <p className="itp-existing" tabIndex={0}>{preview.description || t('emptyText')}</p>
      </div>}
      <div><strong>{t('added')}</strong><ins>{addition}</ins></div>
      {(duplicate || long) && <p role="alert">{duplicate ? t('duplicateText') : t('tooMuch')}</p>}
      <small>{t('unchanged')} {scope.team && t('shareAppend')}</small>
    </section>
    <footer>
      <button type="button" className="text-button" disabled={busy} onClick={back}>{t('back')}</button>
      <button type="button" className="primary-button" disabled={busy || !preview || !!duplicate || !!long}
        onClick={() => preview && apply(preview)}>{t('append')}</button>
    </footer>
  </>;
}
