export type Theme = "light" | "dark";

export const THEME_STORAGE_KEY = "ec-theme";

const THEME_REVEAL_MS = 700;
const THEME_REVEAL_EASING = "cubic-bezier(0.22, 0.68, 0.26, 1)";
const THEME_FALLBACK_MS = 180;

let activeReveal: ViewTransition | null = null;
let fallbackTimer = 0;
let revealGeneration = 0;
let latestRequestedTheme: Theme | null = null;

export function readActiveTheme(): Theme {
  if (latestRequestedTheme) return latestRequestedTheme;
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

export function readStoredTheme(): Theme {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);
  root.style.colorScheme = theme;
}

export function saveTheme(theme: Theme) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Keep the in-memory theme even if storage is blocked.
  }
  applyTheme(theme);
}

export function bootTheme() {
  applyTheme(readStoredTheme());
}

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function supportsViewTransition() {
  return typeof document.startViewTransition === "function";
}

function revealRadius(x: number, y: number) {
  return Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
}

function applyFallbackTheme(update: () => void) {
  const root = document.documentElement;
  root.classList.add("theme-fallback");
  update();
  window.clearTimeout(fallbackTimer);
  fallbackTimer = window.setTimeout(() => {
    root.classList.remove("theme-fallback");
  }, THEME_FALLBACK_MS);
}

export function revealTheme(theme: Theme, origin: { x: number; y: number }, onApplied?: (theme: Theme) => void) {
  latestRequestedTheme = theme;
  const generation = ++revealGeneration;
  const run = () => {
    if (generation !== revealGeneration || !latestRequestedTheme) return;
    const next = latestRequestedTheme;
    saveTheme(next);
    onApplied?.(next);
    if (generation === revealGeneration) latestRequestedTheme = null;
  };

  if (activeReveal) {
    activeReveal.skipTransition();
    activeReveal = null;
    document.documentElement.classList.remove("theme-reveal");
    run();
    return;
  }

  if (prefersReducedMotion()) {
    run();
    return;
  }

  if (!supportsViewTransition()) {
    applyFallbackTheme(run);
    return;
  }

  const root = document.documentElement;
  const { x, y } = origin;
  const radius = revealRadius(x, y);
  root.classList.add("theme-reveal");

  const transition = document.startViewTransition(() => {
    run();
  });
  activeReveal = transition;

  transition.ready
    .then(() => {
      root.animate(
        {
          clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`],
        },
        {
          duration: THEME_REVEAL_MS,
          easing: THEME_REVEAL_EASING,
          pseudoElement: "::view-transition-new(root)",
        },
      );
    })
    .catch(() => {
      // The transition was skipped or could not start.
    });

  transition.finished.finally(() => {
    if (activeReveal === transition) {
      activeReveal = null;
      root.classList.remove("theme-reveal");
    }
  });
}
