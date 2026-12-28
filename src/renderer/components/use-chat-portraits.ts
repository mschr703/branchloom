import { useEffect, useState } from 'react';
import type { MemberProfile } from '../../shared/team-profile';
import type { TeamProjectMessage } from '../../shared/team-project-discussion';

const noPhotos = new Map<string, MemberProfile>();

/** One revision lookup per visible author, never one full photo per message or chat poll. */
export function useChatPortraits(active: boolean, workspaceId: string, projectId: string,
  expectedMemberId: string, messages: Pick<TeamProjectMessage, 'authorId'>[]) {
  const members = [...new Set(messages.map(row => row.authorId).reverse())].slice(0, 24).sort();
  const key = JSON.stringify([workspaceId, projectId, expectedMemberId, members]);
  const [images, setImages] = useState<{ key: string; photos: Map<string, MemberProfile> }>();
  useEffect(() => {
    if (!active || !members.length || !window.studio.teamProjectMembers || !window.studio.teamMemberProfile) {
      setImages(undefined); return;
    }
    const scope = { workspaceId, projectId, expectedMemberId };
    let photos = noPhotos;
    let live = true;
    let pending = false;
    async function refresh() {
      if (!live || pending) return;
      pending = true;
      try {
        const roster = await window.studio.teamProjectMembers(scope);
        if (!live) return;
        const current = roster.filter(person => person.hasProfilePicture && person.profileRevision && members.includes(person.id));
        const needed = current.filter(person => photos.get(person.id)?.revision !== person.profileRevision);
        if (needed.length === 0 && current.length === photos.size) return;
        const next = new Map<string, MemberProfile>();
        for (const person of current) {
          const prior = photos.get(person.id);
          if (prior && prior.revision === person.profileRevision) next.set(person.id, prior);
        }
        // Immediately retire revoked and superseded photos, even if a new download fails.
        setImages({ key, photos: new Map(next) });
        for (let i = 0; live && i < needed.length; i += 3) {
          await Promise.all(needed.slice(i, i + 3).map(async person => {
            const row = await window.studio.teamMemberProfile({ ...scope, memberId: person.id }).catch(() => null);
            if (live && row?.memberId === person.id && row.revision === person.profileRevision && row.picture)
              next.set(person.id, row);
          }));
        }
        if (live) { photos = next; setImages({ key, photos }); }
      } catch {
        if (live) { photos = noPhotos; setImages(undefined); }
      } finally { pending = false; }
    }
    void refresh();
    const update = () => { if (!document.hidden) void refresh(); };
    const timer = setInterval(update, 20_000);
    document.addEventListener('visibilitychange', update);
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, [active, key, workspaceId, projectId, expectedMemberId]);
  return active && images?.key === key ? images.photos : noPhotos;
}
