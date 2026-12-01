import { io, type Socket } from "socket.io-client";
import { API_BASE, authStorage } from "./api";

function socketOptions(token: string) {
  if (API_BASE.startsWith("http")) return { url: API_BASE, path: "/socket.io", token };
  return { url: window.location.origin, path: `${API_BASE}/socket.io`, token };
}

export function watchContests(contestIds: string[], refresh: () => void) {
  const token = authStorage.getToken();
  if (!token || !contestIds.length) return () => {};
  const target = socketOptions(token);
  const socket: Socket = io(target.url, { path: target.path, auth: { token }, reconnection: true });
  let timer: number | undefined;
  const bounce = () => {
    if (timer !== undefined) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = undefined;
      refresh();
    }, 250);
  };
  const join = () => contestIds.forEach((contestId) => socket.emit("subscribe", { contestId }));
  const onToken = (event: Event) => {
    const next = (event as CustomEvent<string>).detail;
    const current = (socket.auth as { token?: string }).token;
    if (!next || current === next) return;
    socket.auth = { token: next };
    socket.disconnect();
    socket.connect();
  };
  socket.on("connect", join);
  socket.on("result.accepted", bounce);
  socket.on("result.corrected", bounce);
  socket.on("result.evidence_updated", bounce);
  socket.on("counting.completed", bounce);
  socket.on("dashboard.refresh_required", bounce);
  window.addEventListener("ec-access-token", onToken);
  return () => {
    if (timer !== undefined) window.clearTimeout(timer);
    window.removeEventListener("ec-access-token", onToken);
    socket.close();
  };
}
