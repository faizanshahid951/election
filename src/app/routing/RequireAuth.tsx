import { Navigate, Outlet, useLocation, useOutletContext } from "react-router-dom";
import { logoutHomePending, useAuth } from "../providers/AuthContext";
import { AuthLoading, Unauthorized } from "./NotFound";
import type { Role } from "./routing";

export function RequireAuth() {
  const { user, ready } = useAuth();
  const location = useLocation();
  const ctx = useOutletContext();
  if (!ready) return <AuthLoading />;
  if (!user) {
    if (logoutHomePending()) return <Navigate to="/login" replace />;
    const next = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }
  if (user.mustChangePassword) {
    return <Navigate to="/change-password" replace />;
  }
  return <Outlet context={ctx} />;
}

export function RequireRole({ roles }: { roles: Role[] }) {
  const { user, ready } = useAuth();
  const ctx = useOutletContext();
  if (!ready) return <AuthLoading />;
  if (!user) return <Navigate to="/login" replace />;
  if (!roles.includes(user.role)) return <Unauthorized />;
  return <Outlet context={ctx} />;
}
