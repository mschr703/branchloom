import { useLayoutEffect, useRef, useState } from 'react';
import type { RepoCommand, RepoScope, RepoView } from '../../shared/project-repositories';
import { useUiLanguage } from '../ui-language';
import { repositoryText } from './repository-language';
import { teamFailure } from '../team-failure';
import './project-repositories.css';

export type RepositorySession = ReturnType<typeof useRepositories>;

export function useRepositories(scope?: RepoScope) {
  const language = useUiLanguage();
  const t = repositoryText(language);
  const key = scope && typeof window !== 'undefined' && typeof window.studio?.projectRepositories === 'function'
    ? JSON.stringify([scope.workspaceId, scope.projectId, scope.expectedMemberId]) : '';
  const [snapshot, setSnapshot] = useState<{ key: string; view: RepoView }>();
  const [pending, setPending] = useState<RepoCommand['action']>();
  const [failure, setFailure] = useState<RepoCommand['action']>();
  const generation = useRef(0);
  const active = useRef('');
  const lock = useRef(false);

  async function run(command: RepoCommand) {
    if (!key || !scope || lock.current || active.current !== key) return;
    const token = generation.current;
    lock.current = true;
    setPending(command.action);
    setFailure(undefined);
    try {
      const view = await window.studio.projectRepositories({ ...scope, ...command });
      if (token !== generation.current) return;
      setSnapshot({ key, view });
      if (!view.cancelled && ['save', 'disconnect', 'setup', 'locate', 'use', 'unselect'].includes(command.action))
        window.dispatchEvent(new Event('branchloom:team-base-changed'));
      return view;
    } catch {
      if (token !== generation.current) return;
      setFailure(command.action);
      if (command.action === 'list' || command.action === 'identity') setSnapshot(undefined);
    } finally {
      if (token === generation.current) {
        lock.current = false;
        setPending(undefined);
      }
    }
  }

  useLayoutEffect(() => {
    setPending(undefined);
    setSnapshot(undefined);
    setFailure(undefined);
    active.current = key;
    if (key) void run({ action: 'list' });
    return () => { generation.current++; active.current = ''; lock.current = false; };
  }, [key]);

  const view = key && snapshot?.key === key ? snapshot.view : undefined;
  const refused = view?.problems?.find(row => row.reason.startsWith('TEAM_MEMBER_GITHUB_'));
  const message = failure === 'list' ? t('loadError') : failure === 'user' ? t('userError') : failure === 'check' ? t('unchecked')
    : failure === 'identity' || failure === 'login' ? t('authError')
      : failure ? t('error') : refused ? teamFailure(refused.reason, language) : view?.problems?.length ? t('partial') : undefined;
  return { t, key, pending, failure, view, run, message };
}
