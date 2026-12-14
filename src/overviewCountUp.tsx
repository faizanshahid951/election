import { useLayoutEffect, useRef } from "react";

const STORAGE_KEY = "ec-overview-countup";
const DURATION_MS = 1500;

type Job = {
  el: HTMLElement;
  getText: () => string;
};

const jobs = new Set<Job>();
let frame = 0;
let startedAt = 0;
let running = false;

export function armOverviewCountUp() {
  try {
    sessionStorage.setItem(STORAGE_KEY, "arm");
  } catch {
    /* private mode */
  }
}

function reducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function armed() {
  try {
    return sessionStorage.getItem(STORAGE_KEY) === "arm" && !reducedMotion();
  } catch {
    return false;
  }
}

function displayed(text: string) {
  if (!running || !startedAt) return text;
  const progress = Math.min(1, (performance.now() - startedAt) / DURATION_MS);
  if (progress >= 1) return text;
  return interimText(text, easeOut(progress));
}

function markDone() {
  try {
    sessionStorage.setItem(STORAGE_KEY, "done");
  } catch {
    /* private mode */
  }
}

function easeOut(progress: number) {
  return 1 - (1 - progress) ** 3;
}

function paintJob(job: Job, progress: number, done: boolean) {
  const text = job.getText();
  job.el.textContent = done ? text : interimText(text, progress);
}

function paint(progress: number, done: boolean) {
  for (const job of jobs) paintJob(job, progress, done);
}

function tick(now: number) {
  const progress = Math.min(1, (now - startedAt) / DURATION_MS);
  const done = progress >= 1;
  paint(easeOut(progress), done);
  markDone();
  if (done) {
    frame = 0;
    startedAt = 0;
    running = false;
    return;
  }
  frame = window.requestAnimationFrame(tick);
}

function ensureFrame() {
  if (!running) {
    paint(1, true);
    return;
  }
  if (!startedAt) startedAt = performance.now();
  if (!frame) frame = window.requestAnimationFrame(tick);
}

function interimText(text: string, progress: number) {
  if (text === "—" || text === "") return text;
  if (text.endsWith("%")) {
    const target = Number(text.slice(0, -1));
    if (!Number.isFinite(target)) return text;
    const digits = (text.split(".")[1] || "").replace("%", "").length;
    const current = target * progress;
    return `${digits === 0 ? String(Math.round(current)) : current.toFixed(digits)}%`;
  }
  const target = Number(text.replace(/,/g, ""));
  if (!Number.isFinite(target)) return text;
  return String(Math.round(target * progress));
}

function bind(job: Job) {
  jobs.add(job);
  if (reducedMotion()) {
    markDone();
    paintJob(job, 1, true);
  } else if (armed() || running) {
    running = true;
    ensureFrame();
  } else {
    paintJob(job, 1, true);
  }
  return () => {
    jobs.delete(job);
    if (jobs.size > 0) return;
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
    startedAt = 0;
    running = false;
  };
}

export function CountUpStrong({ text }: { text: string }) {
  const ref = useRef<HTMLElement>(null);
  const textRef = useRef(text);
  textRef.current = text;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    return bind({ el, getText: () => textRef.current });
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.textContent = displayed(text);
  });

  return <strong ref={ref} />;
}
