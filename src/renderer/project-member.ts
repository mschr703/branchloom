/** A saved connection can change while a view still has a previous account's focus or draft. */
export function requireProjectMember(
  member: { workspaceId: string; id: string; revokedAt?: string | null } | undefined,
  workspaceId: string, expectedMemberId?: string,
) {
  if (!member?.id || member.revokedAt || (expectedMemberId !== undefined &&
      (member.workspaceId !== workspaceId || member.id !== expectedMemberId))) {
    throw new Error('Das Teamkonto hat sich geändert. Aktualisiere die Projektliste und öffne das Projekt erneut.');
  }
}
