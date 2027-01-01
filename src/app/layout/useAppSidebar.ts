import { useEffect, useRef, useState } from "react";
import { dialogFocusable } from "../../shared/a11y/useDialogFocus";

const DRAWER_QUERY = "(max-width: 1020px)";

export function useAppSidebar(pathname: string) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [mobile, setMobile] = useState(false);
  const menuRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const query = window.matchMedia(DRAWER_QUERY);
    const sync = () => setMobile(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!drawerOpen || !mobile) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const sidebar = document.getElementById("app-sidebar");
    document.querySelector<HTMLButtonElement>(".sidebar-close")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setDrawerOpen(false);
        menuRef.current?.focus();
        return;
      }
      if (event.key !== "Tab" || !sidebar) return;
      const list = dialogFocusable(sidebar);
      if (!list.length) return;
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !sidebar.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !sidebar.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
    };
  }, [drawerOpen, mobile]);

  function closeDrawer() {
    setDrawerOpen(false);
    menuRef.current?.focus();
  }

  function toggleSidebar() {
    if (window.matchMedia(DRAWER_QUERY).matches) setDrawerOpen((open) => !open);
    else setCollapsed((value) => !value);
  }

  return {
    drawerOpen,
    collapsed,
    mobile,
    expanded: mobile ? drawerOpen : !collapsed,
    menuRef,
    closeDrawer,
    toggleSidebar,
  };
}
