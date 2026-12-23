import type { GitHubTransport } from '../../src/main/project-github';

type Role = 'read' | 'write' | 'admin';
type Account = { id: number; login: string };
type Repo = { id: number; name: string; owner: 'User' | 'Organization'; visibility: 'public' | 'private'; roles: Record<string, Role> };
type Invitation = { id: number; repo: string; login: string; permissions: 'read' | 'write' };

/** A small GitHub in memory. It answers like the real interface for the requests that Branchloom makes and logs every write. */
export function simulatedGitHub(accounts: Account[], repos: Repo[]) {
  const invitations: Invitation[] = [];
  const writes: string[] = [];
  let next = 700, offline = false;
  const person = (login: string) => accounts.find(account => account.login.toLowerCase() === login.toLowerCase());
  const profile = (login: string) => ({ ...person(login)!, type: 'User' });
  const roleOf = (repo: Repo, login: string): Role | 'none' => repo.roles[login] ?? (repo.visibility === 'public' ? 'read' : 'none');
  const summary = (repo: Repo, login: string) => {
    const role = roleOf(repo, login);
    return { id: repo.id, full_name: repo.name, owner: { type: repo.owner }, default_branch: 'main', visibility: repo.visibility,
      private: repo.visibility === 'private', permissions: { pull: role !== 'none', push: role === 'write' || role === 'admin', admin: role === 'admin' } };
  };
  const invitation = (item: Invitation) => ({ id: item.id, permissions: item.permissions, expired: false, invitee: profile(item.login),
    repository: summary(repos.find(repo => repo.name === item.repo)!, item.login) });
  const drop = (id: number) => invitations.splice(invitations.findIndex(item => item.id === id), 1);

  const as = (login: () => string): GitHubTransport => async (method, path, body) => {
    if (offline) throw new Error('GitHub is unavailable.');
    const me = login(), [route] = path.split('?');
    if (method !== 'GET') writes.push(`${me} ${method} ${route}`);
    if (route === 'user') return { status: 200, body: profile(me) };
    const user = /^users\/([^/]+)$/.exec(route!);
    if (user) return person(user[1]!) ? { status: 200, body: profile(user[1]!) } : { status: 404 };
    if (route === 'user/repository_invitations') return { status: 200, body: invitations.filter(item => item.login === me).map(invitation) };
    const answer = /^user\/repository_invitations\/(\d+)$/.exec(route!);
    if (answer) {
      const item = invitations.find(row => row.id === Number(answer[1]) && row.login === me);
      if (!item) return { status: 404 };
      if (method === 'PATCH') repos.find(repo => repo.name === item.repo)!.roles[me] = item.permissions;
      drop(item.id);
      return { status: 204 };
    }
    const target = /^repos\/([^/]+\/[^/]+)(?:\/(.+))?$/.exec(route!);
    const repo = repos.find(row => row.name === target?.[1]);
    if (!repo || roleOf(repo, me) === 'none') return { status: 404 };
    const rest = target![2];
    if (!rest) return { status: 200, body: summary(repo, me) };
    if (rest === 'branches/main') return { status: 200, body: { name: 'main', commit: { sha: 'a'.repeat(40) } } };
    if (roleOf(repo, me) !== 'admin') return { status: 403 };
    const open = invitations.filter(item => item.repo === repo.name);
    if (rest === 'invitations') return { status: 200, body: open.map(invitation) };
    if (rest === 'collaborators') return { status: 200, body: Object.entries(repo.roles).map(([name, role]) => ({ ...profile(name), role_name: role })) };
    const withdrawn = /^invitations\/(\d+)$/.exec(rest);
    if (withdrawn && method === 'DELETE') { drop(Number(withdrawn[1])); return { status: 204 }; }
    const [, name, permission] = /^collaborators\/([^/]+)(\/permission)?$/.exec(rest) ?? [];
    if (!name || !person(name)) return { status: 404 };
    if (permission) return { status: 200, body: { permission: roleOf(repo, name), role_name: roleOf(repo, name), user: profile(name) } };
    if (method === 'GET') return { status: repo.roles[name] ? 204 : 404 };
    if (method === 'DELETE') { delete repo.roles[name]; return { status: 204 }; }
    if (repo.roles[name]) return { status: 204 };
    const item: Invitation = { id: next++, repo: repo.name, login: name,
      permissions: (body as { permission?: string } | undefined)?.permission === 'pull' ? 'read' : 'write' };
    invitations.push(item);
    return { status: 201, body: invitation(item) };
  };
  return { as, repos, invitations, writes, setOffline: (value: boolean) => { offline = value; } };
}
