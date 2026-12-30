export const RESULT_DEBOUNCE_MS = 250;
export const RESULT_FALLBACK_MS = 20000;

type Run = (isCurrent: () => boolean) => Promise<unknown> | void;

export function createRefreshCoordinator() {
  let running = false;
  let nextRun: Run | null = null;
  let epoch = 0;

  function pump(run: Run) {
    nextRun = run;
    if (running) return;
    const kick = () => {
      const current = nextRun;
      nextRun = null;
      if (!current || running) return;
      running = true;
      const token = ++epoch;
      Promise.resolve()
        .then(() => current(() => token === epoch))
        .catch(() => undefined)
        .finally(() => {
          running = false;
          if (nextRun) kick();
        });
    };
    kick();
  }

  return {
    request(run: Run) {
      pump(run);
    },
    isCurrent(token: number) {
      return token === epoch;
    },
    epoch() {
      return epoch;
    },
  };
}

export function shouldFallbackPoll(input: {
  connected: boolean;
  contestIds: string[];
  ready: ReadonlySet<string>;
  denied: ReadonlySet<string>;
}) {
  if (!input.connected) return true;
  return input.contestIds.some((id) => input.denied.has(id));
}
