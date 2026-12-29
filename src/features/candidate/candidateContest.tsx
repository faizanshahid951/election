import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "../../shared/api/api";
import { chooseContest } from "./candidateContestChoice";

export type RegisteredContest = {
  id: string;
  contestTitle: string;
  constituency: {
    id?: string;
    code: string;
    name: string;
    electionType?: { id: string; name: string } | null;
    election: { id?: string; title: string };
  };
};

type ContestSelection = {
  contests: RegisteredContest[];
  contestId: string;
  contest: RegisteredContest | null;
  ready: boolean;
  select: (contestId: string) => void;
};

const ContestContext = createContext<ContestSelection | null>(null);

export { chooseContest } from "./candidateContestChoice";

function storageKey(userId: string) {
  return `ec_candidate_contest:${userId}`;
}

export function CandidateContestProvider({
  userId,
  assignedContestId,
  children,
}: {
  userId: string;
  assignedContestId?: string | null;
  children: ReactNode;
}) {
  const [contests, setContests] = useState<RegisteredContest[]>([]);
  const [contestId, setContestId] = useState("");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let live = true;
    api
      .get("/polling/contests")
      .then((rows: RegisteredContest[]) => {
        if (!live) return;
        const list = Array.isArray(rows) ? rows : [];
        const ids = list.map((row) => row.id);
        const stored = window.sessionStorage.getItem(storageKey(userId)) || "";
        const next = chooseContest(ids, stored, assignedContestId || "");
        setContests(list);
        setContestId(next);
        if (next) window.sessionStorage.setItem(storageKey(userId), next);
        else window.sessionStorage.removeItem(storageKey(userId));
        setReady(true);
      })
      .catch(() => {
        if (!live) return;
        setContests([]);
        setContestId("");
        setReady(true);
      });
    return () => {
      live = false;
    };
  }, [userId, assignedContestId]);

  const value = useMemo<ContestSelection>(() => {
    const select = (nextId: string) => {
      if (!contests.some((row) => row.id === nextId) || nextId === contestId) return;
      window.sessionStorage.setItem(storageKey(userId), nextId);
      setContestId(nextId);
    };
    return {
      contests,
      contestId,
      contest: contests.find((row) => row.id === contestId) || null,
      ready,
      select,
    };
  }, [contests, contestId, ready, userId]);

  return <ContestContext.Provider value={value}>{children}</ContestContext.Provider>;
}

export function useCandidateContest() {
  return useContext(ContestContext);
}
