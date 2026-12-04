/** Persisted human conversation for one authenticated team project. */
export interface TeamProjectMessage {
  id: string;
  projectId: string;
  mutationId: string;
  authorId: string;
  authorName: string;
  body: string;
  /** Null is the project-wide conversation; otherwise the saved Board card owns this thread. */
  topicCardId: string | null;
  createdAt: string;
}

export interface TeamProjectMessageResult {
  message: TeamProjectMessage;
  repeated: boolean;
}
