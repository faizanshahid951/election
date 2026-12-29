import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { api, endSharedSession, tryRefresh } from "./shared/api/api";
import { useAuth } from "./app/providers/AuthContext";

const WARNING_MS = 5 * 60 * 1000;

function remainingLabel(ms: number) {
  const minutes = Math.max(1, Math.ceil(ms / 60000));
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

export function SessionNotice() {
  const { user, session, setSession } = useAuth();
  const location = useLocation();
  const [now, setNow] = useState(() => Date.now());
  const [staying, setStaying] = useState(false);
  const ending = useRef(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!user || user.mustChangePassword || !session || ending.current) return;
    const absoluteIn = new Date(session.absoluteExpiresAt).getTime() - now;
    const idleIn = new Date(session.idleExpiresAt).getTime() - now;
    if (absoluteIn > 0 && idleIn > 0) return;
    ending.current = true;
    void tryRefresh().then((ok) => {
      if (ok) {
        ending.current = false;
        return;
      }
      endSharedSession();
      window.dispatchEvent(new Event("ec-session-ended"));
    });
  }, [now, session, user]);

  if (!user || user.mustChangePassword || !session) return null;
  const absoluteIn = new Date(session.absoluteExpiresAt).getTime() - now;
  const idleIn = new Date(session.idleExpiresAt).getTime() - now;
  const absoluteWarning = absoluteIn <= WARNING_MS;
  const idleWarning = !absoluteWarning && idleIn <= WARNING_MS;
  if (!absoluteWarning && !idleWarning) return null;
  const onAgent = location.pathname.startsWith("/agent");

  const stay = async () => {
    setStaying(true);
    try {
      const result = await api.post("/auth/activity");
      if (result?.session) setSession(result.session);
    } finally {
      setStaying(false);
    }
  };

  return (
    <div className="session-notice fixed inset-x-0 bottom-0 z-50 border-t border-stone-200 bg-white px-4 py-3 shadow-lg" role="status">
      <div className="mx-auto flex max-w-3xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="session-notice-title text-sm font-medium text-stone-900">
            {absoluteWarning
              ? `This session ends in ${remainingLabel(absoluteIn)}. You will need to sign in again.`
              : `You will be signed out in ${remainingLabel(idleIn)} because this screen has been idle.`}
          </p>
          {absoluteWarning ? (
            <p className="session-notice-copy text-sm text-stone-600">Staying on this page cannot extend the 12-hour limit.</p>
          ) : null}
          {onAgent ? (
            <p className="session-notice-copy text-sm text-stone-600">Keep the Form-45 photo with you. The photo is not saved with the draft.</p>
          ) : null}
        </div>
        {idleWarning ? (
          <button
            type="button"
            className="rounded-md bg-stone-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
            onClick={() => void stay()}
            disabled={staying}
          >
            {staying ? "Checking…" : "Stay signed in"}
          </button>
        ) : null}
      </div>
    </div>
  );
}
