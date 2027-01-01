import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

function isAvailable(element: HTMLElement) {
  if (element.closest("[hidden], [inert]")) return false;
  if (element.getAttribute("aria-hidden") === "true") return false;
  const style = window.getComputedStyle(element);
  return style.visibility !== "hidden" && style.display !== "none";
}

function isActiveDialog(container: HTMLElement) {
  const dialogs = [...document.querySelectorAll<HTMLElement>("[aria-modal='true']")].filter(isAvailable);
  const top = dialogs[dialogs.length - 1];
  return !top || top === container || container.contains(top) || top.contains(container);
}

export function dialogFocusable(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(isAvailable);
}

export function useDialogFocus({
  open = true,
  containerRef,
  onClose,
  canClose = true,
  initialFocusRef,
}: {
  open?: boolean;
  containerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  canClose?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
}) {
  const restoreRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const canCloseRef = useRef(canClose);
  onCloseRef.current = onClose;
  canCloseRef.current = canClose;

  useEffect(() => {
    if (!open) return;
    const container = containerRef.current;
    if (!container) return;

    restoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!container.hasAttribute("tabindex")) container.tabIndex = -1;

    const preferred = initialFocusRef?.current;
    const items = dialogFocusable(container);
    const initial = preferred && container.contains(preferred) ? preferred : items[0] || container;
    initial.focus();

    const onKey = (event: KeyboardEvent) => {
      if (!isActiveDialog(container)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (canCloseRef.current) onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const list = dialogFocusable(container);
      if (!list.length) {
        event.preventDefault();
        container.focus();
        return;
      }
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !container.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !container.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      const restore = restoreRef.current;
      if (restore && document.contains(restore) && !restore.hasAttribute("disabled") && restore.getAttribute("aria-disabled") !== "true") {
        restore.focus();
      }
    };
  }, [containerRef, initialFocusRef, open]);
}
