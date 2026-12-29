import { useLayoutEffect, useRef } from "react";

const DURATION_MS = 1500;

type Job = {
  el: HTMLElement;
  getText: () => string;
};

const jobs = new Set<Job>();
let frame = 0;
let startedAt = 0;
let playing = false;
let finished = false;
let stopToken = 0;

export function armOverviewCountUp() {
  finished = false;
  playing = false;
  startedAt = 0;
  if (frame) window.cancelAnimationFrame(frame);
  frame = 0;
}

function reducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function markDone() {
  finished = true;
  playing = false;
  startedAt = 0;
  if (frame) window.cancelAnimationFrame(frame);
  frame = 0;
}

function wantsAnimation() {
  return !reducedMotion() && !finished;
}

function rawNumber(text: string) {
  const body = text.endsWith("%") ? text.slice(0, -1) : text;
  return body.replace(/,/g, "");
}

function countable(text: string) {
  if (!text || text === "—") return false;
  return Number.isFinite(Number(rawNumber(text)));
}

function easeOut(progress: number) {
  return 1 - (1 - progress) ** 3;
}

function interimText(text: string, progress: number) {
  if (!countable(text)) return text;
  const percent = text.endsWith("%");
  const body = percent ? text.slice(0, -1) : text;
  const grouped = body.includes(",");
  const fraction = body.split(".")[1] || "";
  const digits = fraction.length;
  const target = Number(body.replace(/,/g, ""));
  const current = target * progress;
  let rendered: string;
  if (digits === 0) {
    const rounded = Math.round(current);
    rendered = grouped ? rounded.toLocaleString("en-US") : String(rounded);
  } else {
    const fixed = current.toFixed(digits);
    if (!grouped) rendered = fixed;
    else {
      const [whole, frac] = fixed.split(".");
      rendered = `${Number(whole).toLocaleString("en-US")}.${frac}`;
    }
  }
  return percent ? `${rendered}%` : rendered;
}

function paint(progress: number, done: boolean) {
  for (const job of jobs) {
    const text = job.getText();
    job.el.textContent = done || !countable(text) ? text : interimText(text, progress);
  }
}

function tick(now: number) {
  frame = 0;
  if (!playing || !startedAt) return;
  const progress = Math.min(1, (now - startedAt) / DURATION_MS);
  const done = progress >= 1;
  paint(easeOut(progress), done);
  if (!done) {
    frame = window.requestAnimationFrame(tick);
    return;
  }
  markDone();
  paint(1, true);
}

function hasCountable() {
  for (const job of jobs) {
    if (countable(job.getText())) return true;
  }
  return false;
}

function ensureLoop() {
  if (!wantsAnimation()) {
    if (reducedMotion() && !finished) markDone();
    paint(1, true);
    return;
  }
  if (!hasCountable()) return;
  if (!startedAt) startedAt = performance.now();
  playing = true;
  if (!frame) frame = window.requestAnimationFrame(tick);
}

function show(el: HTMLElement, text: string) {
  if (!wantsAnimation()) {
    el.textContent = text;
    return;
  }
  if (!startedAt || !countable(text)) {
    el.textContent = countable(text) ? interimText(text, 0) : text;
    return;
  }
  const progress = Math.min(1, (performance.now() - startedAt) / DURATION_MS);
  el.textContent = progress >= 1 ? text : interimText(text, easeOut(progress));
}

function release(job: Job) {
  jobs.delete(job);
  const token = ++stopToken;
  queueMicrotask(() => {
    if (token !== stopToken || jobs.size > 0) return;
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
    if (!finished) {
      playing = false;
      startedAt = 0;
    }
  });
}

export function CountUpStrong({ text }: { text: string }) {
  const ref = useRef<HTMLElement>(null);
  const textRef = useRef(text);
  textRef.current = text;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const job: Job = { el, getText: () => textRef.current };
    jobs.add(job);
    ensureLoop();
    show(el, textRef.current);
    return () => release(job);
  }, []);

  useLayoutEffect(() => {
    textRef.current = text;
    const el = ref.current;
    if (!el) return;
    ensureLoop();
    show(el, text);
  });

  return <strong ref={ref} />;
}
