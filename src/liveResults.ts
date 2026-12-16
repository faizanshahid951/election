import { io, type Socket } from "socket.io-client";
import { API_BASE, authStorage } from "./api";
import { RESULT_DEBOUNCE_MS, RESULT_FALLBACK_MS, createRefreshCoordinator, shouldFallbackPoll } from "./liveRefresh";

function socketTarget(token: string) {
  if (API_BASE.startsWith("http")) return { url: API_BASE, path: "/socket.io", token };
  return { url: window.location.origin, path: `${API_BASE}/socket.io`, token };
}

export type LiveLink = "up" | "down" | "reconnecting";

type Refresh = (contestIds?: string[]) => Promise<unknown> | void;

type Watcher = {
  read: () => string[];
  refresh: Refresh;
  onLink?: (state: LiveLink) => void;
  coordinator: ReturnType<typeof createRefreshCoordinator>;
};

const watchers = new Set<Watcher>();
const joined = new Set<string>();
const ready = new Set<string>();
const denied = new Set<string>();
const RESULT_EVENTS = ["result.accepted", "result.corrected", "result.evidence_updated", "counting.completed", "dashboard.refresh_required"] as const;

let socket: Socket | null = null;
let socketToken: string | null = null;
let opened = false;
let connectedOnce = false;
let replacing = false;
let link: LiveLink = "up";
let debounceTimer: number | undefined;
let pollTimer: number | undefined;
let idleClose: number | undefined;
let pendingScope: Set<string> | null = null;
let refreshAll = false;
let listenersBound = false;

function readIds(source: string[] | (() => string[])) {
  const ids = typeof source === "function" ? source() : source;
  return [...new Set(ids.filter(Boolean))];
}

function desiredContests() {
  const ids = new Set<string>();
  for (const watcher of watchers) {
    for (const id of watcher.read()) ids.add(id);
  }
  return ids;
}

function announce(next: LiveLink) {
  link = next;
  for (const watcher of watchers) watcher.onLink?.(next);
}

function fallbackNeeded() {
  return shouldFallbackPoll({
    connected: Boolean(socket?.connected),
    contestIds: [...desiredContests()],
    ready,
    denied,
  });
}

function stopPoll() {
  if (pollTimer === undefined) return;
  window.clearInterval(pollTimer);
  pollTimer = undefined;
}

function startPoll() {
  if (pollTimer !== undefined || !watchers.size) return;
  pollTimer = window.setInterval(() => {
    if (!fallbackNeeded()) {
      stopPoll();
      return;
    }
    refreshWatchers();
  }, RESULT_FALLBACK_MS);
}

function updateTransport() {
  if (fallbackNeeded()) startPoll();
  else stopPoll();
}

function runWatcher(watcher: Watcher, contestIds?: string[]) {
  watcher.coordinator.request(() => {
    if (!watchers.has(watcher)) return undefined;
    return watcher.refresh(contestIds);
  });
}

function refreshWatchers(contestIds?: string[]) {
  for (const watcher of watchers) runWatcher(watcher, contestIds);
}

function flushEvents() {
  debounceTimer = undefined;
  const scope = refreshAll || !pendingScope?.size ? undefined : [...pendingScope];
  pendingScope = null;
  refreshAll = false;
  refreshWatchers(scope);
}

function scheduleEvent(contestId?: string) {
  if (!contestId) refreshAll = true;
  else {
    if (!pendingScope) pendingScope = new Set();
    pendingScope.add(contestId);
  }
  if (debounceTimer !== undefined) window.clearTimeout(debounceTimer);
  debounceTimer = window.setTimeout(flushEvents, RESULT_DEBOUNCE_MS);
}

function syncSubscriptions() {
  if (!socket?.connected) return;
  const want = desiredContests();
  for (const id of [...joined]) {
    if (want.has(id)) continue;
    socket.emit("unsubscribe", { contestId: id });
    joined.delete(id);
    ready.delete(id);
    denied.delete(id);
  }
  for (const id of want) {
    if (joined.has(id) || denied.has(id)) continue;
    joined.add(id);
    socket.emit("subscribe", { contestId: id });
  }
  updateTransport();
}

export function alignLiveSubscriptions() {
  syncSubscriptions();
}

function bindSocket(next: Socket) {
  next.on("connect", () => {
    const restore = connectedOnce;
    connectedOnce = true;
    opened = true;
    replacing = false;
    joined.clear();
    ready.clear();
    denied.clear();
    syncSubscriptions();
    announce("up");
    updateTransport();
    if (restore) refreshWatchers();
  });
  next.on("disconnect", (reason) => {
    joined.clear();
    ready.clear();
    if (replacing || !opened || reason === "io client disconnect") {
      replacing = false;
      return;
    }
    announce(reason === "io server disconnect" ? "down" : "reconnecting");
    updateTransport();
  });
  next.on("connect_error", () => {
    if (!opened) announce("down");
    updateTransport();
  });
  next.io.on("reconnect_attempt", () => {
    announce("reconnecting");
    updateTransport();
  });
  next.on("subscription.ready", (payload: { contestId?: string }) => {
    if (!payload?.contestId) return;
    ready.add(payload.contestId);
    denied.delete(payload.contestId);
    updateTransport();
  });
  next.on("subscription.denied", (payload: { contestId?: string }) => {
    if (!payload?.contestId) return;
    denied.add(payload.contestId);
    ready.delete(payload.contestId);
    joined.delete(payload.contestId);
    updateTransport();
  });
  for (const event of RESULT_EVENTS) {
    next.on(event, (payload: { contestId?: string }) => scheduleEvent(payload?.contestId));
  }
}

function disconnectNow() {
  if (debounceTimer !== undefined) window.clearTimeout(debounceTimer);
  debounceTimer = undefined;
  pendingScope = null;
  refreshAll = false;
  stopPoll();
  if (idleClose !== undefined) window.clearTimeout(idleClose);
  idleClose = undefined;
  joined.clear();
  ready.clear();
  denied.clear();
  opened = false;
  connectedOnce = false;
  replacing = false;
  socketToken = null;
  link = "up";
  if (socket) {
    socket.removeAllListeners();
    socket.io.removeAllListeners();
    socket.close();
    socket = null;
  }
}

function ensureSocket() {
  const token = authStorage.getToken();
  if (!token) {
    disconnectNow();
    return;
  }
  if (socket && socketToken === token) return;
  if (socket && socketToken !== token) {
    socketToken = token;
    socket.auth = { token };
    replacing = true;
    joined.clear();
    ready.clear();
    denied.clear();
    socket.disconnect();
    socket.connect();
    return;
  }
  const target = socketTarget(token);
  socketToken = token;
  socket = io(target.url, {
    path: target.path,
    auth: { token },
    reconnection: true,
    autoConnect: true,
  });
  bindSocket(socket);
}

function retain() {
  if (idleClose !== undefined) {
    window.clearTimeout(idleClose);
    idleClose = undefined;
  }
  ensureSocket();
  syncSubscriptions();
}

function release() {
  syncSubscriptions();
  updateTransport();
  if (watchers.size > 0 || idleClose !== undefined) return;
  idleClose = window.setTimeout(() => {
    idleClose = undefined;
    if (watchers.size === 0) disconnectNow();
  }, 0);
}

function bindAuthEvents() {
  if (listenersBound || typeof window === "undefined") return;
  listenersBound = true;
  window.addEventListener("ec-access-token", (event) => {
    const next = (event as CustomEvent<string>).detail;
    if (!next) {
      disconnectNow();
      return;
    }
    if (!watchers.size) {
      socketToken = next;
      return;
    }
    ensureSocket();
  });
  window.addEventListener("ec-session-ended", () => {
    disconnectNow();
  });
}

function register(read: () => string[], refresh: Refresh, onLink?: (state: LiveLink) => void) {
  bindAuthEvents();
  const watcher: Watcher = { read, refresh, onLink, coordinator: createRefreshCoordinator() };
  watchers.add(watcher);
  if (onLink && opened) onLink(link);
  retain();
  return () => {
    watchers.delete(watcher);
    release();
  };
}

export function watchContests(contestIds: string[] | (() => string[]), refresh: Refresh, onLink?: (state: LiveLink) => void) {
  const token = authStorage.getToken();
  if (!token) return () => {};
  return register(() => readIds(contestIds), refresh, onLink);
}

export function holdResultsConnection(onLink: (state: LiveLink) => void) {
  const token = authStorage.getToken();
  if (!token) return () => {};
  return register(() => [], () => undefined, onLink);
}
