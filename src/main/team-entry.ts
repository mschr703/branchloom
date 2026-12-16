/** The public desktop knows one HTTPS service. No invite, browser or command line selects it. */
export const officialTeamOrigin = 'https://team.gitbranchloom.com';

/** A Windows protocol activation is only a request to show the empty join form. */
export function isTeamJoinLaunch(argv: readonly string[]): boolean {
  const links = argv.slice(1).filter(value => /^branchloom:/i.test(value));
  return links.length === 1 && (links[0] === 'branchloom://join' || links[0] === 'branchloom://join/');
}

export function teamServiceOrigin(distributionOrigin: string | null, smoke: boolean): string | null {
  return distributionOrigin ?? (smoke ? null : officialTeamOrigin);
}
