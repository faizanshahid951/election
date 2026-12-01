export type AgentDraft = {
  userId: string;
  assignmentId: string;
  additions: Record<string, string>;
  form45Valid: string;
  form45Excluded: string;
  form45Polled: string;
  correctedVotes: string;
  correctReason: string;
  correctContestantId: string;
};

function key(userId: string) {
  return `ec_agent_draft_${userId}`;
}

export function loadAgentDraft(userId: string): AgentDraft | null {
  const raw = sessionStorage.getItem(key(userId));
  if (!raw) return null;
  try {
    const draft = JSON.parse(raw) as AgentDraft;
    if (draft.userId !== userId) return null;
    return draft;
  } catch {
    return null;
  }
}

export function saveAgentDraft(draft: AgentDraft) {
  sessionStorage.setItem(key(draft.userId), JSON.stringify(draft));
}

export function clearAgentDraft(userId: string) {
  sessionStorage.removeItem(key(userId));
}

export function clearOtherAgentDrafts(userId: string) {
  const keep = key(userId);
  const names: string[] = [];
  for (let index = 0; index < sessionStorage.length; index += 1) {
    const name = sessionStorage.key(index);
    if (name && name.startsWith("ec_agent_draft_") && name !== keep) names.push(name);
  }
  names.forEach((name) => sessionStorage.removeItem(name));
}
