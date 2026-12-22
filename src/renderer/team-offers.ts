export interface TeamOffers { planning: boolean; github: boolean }

/** What the host can enforce. An older one knows neither planning only nor the GitHub condition. */
export const teamOffers = ({ planningRole, githubInvites }: { planningRole?: true; githubInvites?: true }): TeamOffers =>
  ({ planning: planningRole === true, github: githubInvites === true });
