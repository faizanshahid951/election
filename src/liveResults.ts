import { io } from "socket.io-client";
import { API_BASE, authStorage } from "./api";

export function watchContests(contestIds: string[], refresh: () => void) {
  const token = authStorage.getToken();
  if (!token || !contestIds.length) return () => {};
  const socket = io(API_BASE, { auth: { token }, reconnection: true });
  let timer: number | undefined;
  const bounce = () => {
    if (timer !== undefined) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = undefined;
      refresh();
    }, 250);
  };
  const join = () => contestIds.forEach((contestId) => socket.emit("subscribe", { contestId }));
  socket.on("connect", join);
  socket.on("result.accepted", bounce);
  socket.on("result.corrected", bounce);
  socket.on("result.evidence_updated", bounce);
  socket.on("counting.completed", bounce);
  socket.on("dashboard.refresh_required", bounce);
  return () => {
    if (timer !== undefined) window.clearTimeout(timer);
    socket.close();
  };
}
