import { createContext, useContext } from 'react';

/** New messages of other members in the open project, counted for each conversation. The general one has an empty key. */
export const noTeamNews: Readonly<Record<string, number>> = {};
export const TeamNewsContext = createContext(noTeamNews);

export const useTeamNews = () => useContext(TeamNewsContext);
