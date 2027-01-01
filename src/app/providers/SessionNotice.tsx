import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { api, endSharedSession, tryRefresh } from "../../shared/api/api";
import { useAuth } from "./AuthContext";
import { useLanguage } from "./LanguageContext";
import { fill, remainingTime, sharedText } from "../../shared/language/sharedLabels";
import { pageDir } from "../../shared/language/uiText";

const WARNING_MS = 5 * 60 * 1000;

export function SessionNotice() {
  const { user, session, setSession } = useAuth();
  const { language } = useLanguage();
  const text = sharedText(language);
  const location = useLocation();
  const [now, setNow] = useState(() => Date.now());
  const [staying, setStaying] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const ending = useRef(false);
  const announced = useRef(false);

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

  const absoluteIn = session ? new Date(session.absoluteExpiresAt).getTime() - now : 0;
  const idleIn = session ? new Date(session.idleExpiresAt).getTime() - now : 0;
  const sessionReady = Boolean(user && !user.mustChangePassword && session);
  const absoluteWarning = sessionReady && absoluteIn <= WARNING_MS;
  const idleWarning = sessionReady && !absoluteWarning && idleIn <= WARNING_MS;

  useEffect(() => {
    if (!absoluteWarning && !idleWarning) {
      announced.current = false;
      setAnnouncement("");
      return;
    }
    if (announced.current) return;
    announced.current = true;
    setAnnouncement(absoluteWarning ? text.sessionEndsSoon : text.sessionIdleSoon);
  }, [absoluteWarning, idleWarning, text.sessionEndsSoon, text.sessionIdleSoon]);

  if (!user || user.mustChangePassword || !session) return null;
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
    <div className="session-notice fixed inset-x-0 bottom-0 z-50 border-t border-stone-200 bg-white px-4 py-3 shadow-lg" dir={pageDir(language)}>
      <p className="sr-only" role="status">{announcement}</p>
      <div className="mx-auto flex max-w-3xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="session-notice-title text-sm font-medium text-stone-900">
            {absoluteWarning
              ? fill(text.sessionEnds, { time: remainingTime(language, absoluteIn) })
              : fill(text.sessionIdle, { time: remainingTime(language, idleIn) })}
          </p>
          {absoluteWarning ? (
            <p className="session-notice-copy text-sm text-stone-600">{text.sessionLimit}</p>
          ) : null}
          {onAgent ? (
            <p className="session-notice-copy text-sm text-stone-600">{text.form45KeepPhoto}</p>
          ) : null}
        </div>
        {idleWarning ? (
          <button
            type="button"
            className="rounded-md bg-stone-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
            onClick={() => void stay()}
            disabled={staying}
          >
            {staying ? text.checking : text.staySignedIn}
          </button>
        ) : null}
      </div>
    </div>
  );
}
