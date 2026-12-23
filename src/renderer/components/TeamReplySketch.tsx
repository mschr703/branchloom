import { useContext, useState } from 'react';
import type { TeamManagerReply } from '../../main/team-manager-replies';
import { SketchHandoff } from '../sketch-handoff';
import { SketchBoxes } from './SketchBoxes';
import { teamSketchText } from './team-sketch-language';
import './team-card-change.css';

/** What a person should know before a drawing leaves the conversation. */
export function SketchTeamNote({ describes }: { describes?: boolean }) {
  const t = teamSketchText.useText();
  return <>{t('Auf dem Team-Whiteboard siehst du sie als Vorschau. Erst wenn du sie dort übernimmst, sehen alle im Projekt die Boxen.')}
    {describes && ' ' + t('Die Boxen können Text aus Kartenbeschreibungen enthalten.')}</>;
}

/** The drawing below an answer of the team manager. It is saved only on the whiteboard, and only by a person. */
export function TeamReplySketch({ reply, newest, mayEdit }: { reply: TeamManagerReply; newest: boolean; mayEdit: boolean }) {
  const t = teamSketchText.useText();
  const handoff = useContext(SketchHandoff);
  const [open, setOpen] = useState(newest);
  if (!reply.sketch) return null;
  const { title, ...sketch } = reply.sketch;
  return <section className="team-card-change" aria-label={t('Skizze: {0}', title)}>
    {!open ? <button type="button" className="team-manager-ask-link" onClick={() => setOpen(true)}>{t('Skizze ansehen')}</button> : <>
      <p><strong>{title}</strong></p>
      <SketchBoxes {...sketch} />
      {!mayEdit ? <p className="team-change-hint">{t('Zum Übernehmen fehlt dir das Recht, Entwürfe zu bearbeiten.')}</p> : handoff && <>
        <p className="team-change-hint"><SketchTeamNote describes={reply.usesDescriptions} /></p>
        <button type="button" className="secondary-button" onClick={() => handoff.show({ projectId: reply.projectId, replyId: reply.id, title, body: '', sketch, describes: reply.usesDescriptions })}>
          {t('Auf dem Team-Whiteboard ansehen')}</button></>}
    </>}
  </section>;
}
