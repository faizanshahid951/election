import { io } from "socket.io-client";
import { API_BASE, authStorage } from "./api";

export function watchContests(contestIds: string[], refresh: () => void) {
  const token = authStorage.getToken();
  if (!token || !contestIds.length) return () => {};
  const socket = io(API_BASE, { auth: { token }, reconnection: true });
  const join = () => contestIds.forEach((contestId) => socket.emit("subscribe", { contestId }));
  socket.on("connect", join);
  socket.on("result.accepted", refresh);
  socket.on("result.corrected", refresh);
  socket.on("result.evidence_updated", refresh);
  socket.on("dashboard.refresh_required", refresh);
  return () => socket.close();
}
