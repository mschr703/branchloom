/** Persisted human conversation for one authenticated team project. */
export interface TeamProjectMessage {
  id: string;
  projectId: string;
  mutationId: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: string;
}

export interface TeamProjectMessageResult {
  message: TeamProjectMessage;
  repeated: boolean;
}
