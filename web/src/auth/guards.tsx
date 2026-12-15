import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "./AuthProvider";
import { ServerDown } from "./ServerDown";
import { Skeleton } from "../components/ui";
import styles from "./guards.module.css";

function Booting() {
  return (
    <div className={styles.boot} role="status" aria-label="Loading">
      <Skeleton width={160} height={20} />
      <Skeleton width={240} height={14} />
    </div>
  );
}

/** Signed-out visitors go to /signin and come back to where they were headed. */
function useGate() {
  const { status, user } = useAuth();
  return { status, user };
}

/** Pages for signed-in, onboarded users (the whole app). */
export function RequireOnboarded() {
  const { status, user } = useGate();
  const location = useLocation();
  if (status === "loading") return <Booting />;
  if (status === "unreachable") return <ServerDown />;
  if (!user) return <Navigate to="/signin" replace state={{ from: location.pathname + location.search }} />;
  if (!user.onboarded) return <Navigate to="/onboarding" replace state={{ from: location.pathname + location.search }} />;
  return <Outlet />;
}

/** The onboarding page: signed in, not yet onboarded. Onboarded users skip it. */
export function RequireSignedIn() {
  const { status, user } = useGate();
  const location = useLocation();
  if (status === "loading") return <Booting />;
  if (status === "unreachable") return <ServerDown />;
  if (!user) return <Navigate to="/signin" replace state={{ from: location.pathname }} />;
  if (user.onboarded) {
    const from = (location.state as { from?: string } | null)?.from;
    return <Navigate to={from?.startsWith("/") && !from.startsWith("//") ? from : "/"} replace />;
  }
  return <Outlet />;
}

/** /signin and /signup: signed-in visitors are sent on. The server being down shows on the page itself. */
export function PublicOnly() {
  const { status, user } = useGate();
  const location = useLocation();
  if (status === "loading") return <Booting />;
  if (user) {
    const from = (location.state as { from?: string } | null)?.from;
    return <Navigate to={user.onboarded ? (from ?? "/") : "/onboarding"} replace state={from ? { from } : undefined} />;
  }
  return <Outlet />;
}
