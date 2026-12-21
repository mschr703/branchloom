import { createHash, randomUUID } from 'node:crypto';
import type { DeviceManagerScope, SaveDeviceManager } from '../shared/device-manager';
import { deviceManagerErrors as errors } from '../shared/device-manager';
import { remainingDelegations, validDelegation, type DelegationState } from '../shared/manager-delegation';
import type { StudioStore } from './store';

type Entry = DelegationState['recent'][number];
export type AdviceRequest = Pick<Entry, 'action' | 'role'> & { cardId: string; revision: number };
const day = 86_400_000;
const key = (values: string[]) => createHash('sha256').update(JSON.stringify(values)).digest('hex');

/** Only this device's project owner can arm automatic advice. No names, questions, text or secrets in the ledger. */
export class ManagerDelegations {
  constructor(private store: StudioStore, private origin: string | null) {
    store.db.exec('CREATE TABLE IF NOT EXISTS manager_delegation_policy (scope TEXT PRIMARY KEY, revision INTEGER NOT NULL, ' +
      'profile_revision INTEGER NOT NULL, policy TEXT NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS manager_delegation_calls (id TEXT PRIMARY KEY, scope TEXT NOT NULL, subject TEXT NOT NULL, ' +
      'role TEXT NOT NULL, action TEXT NOT NULL, at INTEGER NOT NULL, status TEXT NOT NULL);' +
      'CREATE INDEX IF NOT EXISTS manager_delegation_day ON manager_delegation_calls(scope,at);');
  }

  private key(scope: DeviceManagerScope) {
    return key([this.origin ?? '', scope.workspaceId, scope.projectId, scope.memberId]);
  }

  read(scope: DeviceManagerScope, profileRevision: number): DelegationState | undefined {
    const identity = this.key(scope);
    const row = this.store.db.prepare('SELECT revision,profile_revision,policy FROM manager_delegation_policy WHERE scope=?')
      .get(identity) as { revision: number; profile_revision: number; policy: string } | undefined;
    if (!row) return;
    const policy = row.profile_revision === profileRevision ? JSON.parse(row.policy) : null;
    const recent = this.store.db.prepare('SELECT role,action,at,status FROM manager_delegation_calls WHERE scope=? AND at>? ORDER BY at DESC,rowid DESC')
      .all(identity, Date.now() - day) as Entry[];
    return { revision: row.revision, policy: validDelegation(policy) ? policy : null, used: recent.length, recent };
  }

  /** Called in the same transaction that verifies project scope and the selected local manager. */
  save(scope: DeviceManagerScope, profileRevision: number, input: NonNullable<SaveDeviceManager['delegation']>) {
    if (input.confirmed !== true || Object.keys(input).length !== 3 || input.policy !== null && !validDelegation(input.policy))
      throw Error(errors.input);
    const current = this.read(scope, profileRevision);
    if (input.revision !== (current?.revision ?? 0)) throw Error(errors.changed);
    this.store.db.prepare('INSERT OR REPLACE INTO manager_delegation_policy VALUES (?, ?, ?, ?)')
      .run(this.key(scope), input.revision + 1, profileRevision, JSON.stringify(input.policy));
  }

  available(scope: DeviceManagerScope, state: DelegationState | undefined,
    requests: Pick<AdviceRequest, 'cardId' | 'role'>[]) {
    if (!state?.policy || remainingDelegations(state) < requests.length) return false;
    const identity = this.key(scope), until = Date.now() - day;
    const count = this.store.db.prepare('SELECT count(*) FROM manager_delegation_calls WHERE scope=? AND subject=? AND role=? AND at>?').pluck();
    const repeats = state.policy.repeats;
    return requests.every(request => Number(count.get(identity, key([identity, request.cardId]), request.role, until)) <= repeats);
  }

  /** Same immediate transaction as the workspace debit. Uncertain stops hold the gate closed. */
  begin(scope: DeviceManagerScope, state: DelegationState | undefined, request: AdviceRequest) {
    const policy = state?.policy;
    if (!state || request.revision !== state.revision || !policy || !policy.actions.includes(request.action) ||
      !policy.roles.includes(request.role)) throw Error(errors.changed);
    if (!this.available(scope, state, [request])) throw Error(errors.limit);
    const now = Date.now(), identity = this.key(scope), subject = key([identity, request.cardId]);
    this.store.db.prepare('DELETE FROM manager_delegation_calls WHERE at<=?').run(now - day);
    const id = randomUUID();
    this.store.db.prepare("INSERT INTO manager_delegation_calls VALUES (?, ?, ?, ?, ?, ?, 'started')")
      .run(id, identity, subject, request.role, request.action, now);
    return id;
  }

  finish(id: string | undefined, status: Entry['status']) {
    if (id) this.store.db.prepare('UPDATE manager_delegation_calls SET status=? WHERE id=?').run(status, id);
  }
}
