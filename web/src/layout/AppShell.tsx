import { useEffect, type ReactNode } from "react";
import { Link, Outlet, useLocation, useMatch } from "react-router-dom";
import { BookOpen, CookingPot, Refrigerator, ShoppingBasket, UserRound, type LucideIcon } from "lucide-react";
import { MiniTimers } from "../components/TimerCup";
import { ShellMetaProvider, useShellTitle } from "./ShellMeta";
import { useShellTimers } from "./ShellTimersSlot";
import styles from "./AppShell.module.css";

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Extra path prefixes that count as this section. */
  also?: string[];
}

const NAV: NavItem[] = [
  { to: "/", label: "Cook", icon: CookingPot, also: ["/cook", "/ask"] },
  { to: "/recipes", label: "Recipes", icon: BookOpen, also: ["/drafts", "/community"] },
  { to: "/pantry", label: "Pantry", icon: Refrigerator },
  { to: "/shopping", label: "Shopping", icon: ShoppingBasket },
  { to: "/profile", label: "Profile", icon: UserRound },
];

function sectionTitle(pathname: string): string {
  if (pathname.startsWith("/community")) return "Community Recipes";
  if (pathname === "/signin" || pathname === "/signup") return "Cooking Assistant";
  const hit = NAV.slice(1).find((n) => pathname === n.to || pathname.startsWith(n.to + "/") || n.also?.some((a) => pathname.startsWith(a)));
  if (hit) return hit.label;
  if (pathname.startsWith("/ask")) return "Ask";
  return "Cook";
}

function isActive(item: NavItem, pathname: string): boolean {
  if (item.to === "/") return pathname === "/" || (item.also ?? []).some((a) => pathname.startsWith(a));
  return pathname === item.to || pathname.startsWith(item.to + "/") || (item.also ?? []).some((a) => pathname.startsWith(a));
}

function BrandMark() {
  return (
    <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true" className={styles.mark}>
      <circle cx="16" cy="16" r="14" fill="var(--steel-0)" stroke="var(--steel-600)" strokeWidth="1.5" />
      <circle cx="16" cy="16" r="9" fill="none" stroke="var(--steel-200)" strokeWidth="5" />
      <circle cx="16" cy="16" r="9" fill="none" stroke="var(--turmeric-400)" strokeWidth="5" pathLength="1" strokeDasharray="0.7 1" transform="rotate(-90 16 16)" />
    </svg>
  );
}

export interface AppShellProps {
  /** The cook screen: no rail, top bar or tab bar. The page draws its own top bar with a back arrow. */
  fullscreen?: boolean;
  children?: ReactNode;
}

function ShellInner({ fullscreen = false, children }: AppShellProps) {
  const { pathname } = useLocation();
  const pageTitle = useShellTitle();
  const slot = useShellTimers();
  const title = pageTitle ?? sectionTitle(pathname);

  useEffect(() => {
    document.title = title === "Cooking Assistant" ? title : `${title} · Cooking Assistant`;
  }, [title]);

  const skip = (
    <a href="#main" className="skip-link">
      Skip to content
    </a>
  );

  if (fullscreen) {
    return (
      <>
        {skip}
        <main id="main" className={styles.full} tabIndex={-1}>
          {children}
        </main>
      </>
    );
  }

  const hasTimers = slot.timers.some((t) => t.state !== "cancelled" && !(t.state === "fired" && t.acknowledged));

  return (
    <div className={styles.shell}>
      {skip}
      <aside className={styles.rail} aria-label="Main">
        <Link to="/" className={styles.brand}>
          <BrandMark />
          <span>Cooking Assistant</span>
        </Link>
        <nav aria-label="Sections" className={styles.railNav}>
          {NAV.map((item) => {
            const Icon = item.icon;
            const active = isActive(item, pathname);
            return (
              <Link key={item.to} to={item.to} className={styles.railLink} data-active={active || undefined} aria-current={active ? "page" : undefined}>
                <Icon size={22} strokeWidth={1.75} aria-hidden="true" />
                {item.label}
              </Link>
            );
          })}
        </nav>
        {hasTimers && (
          <div className={styles.railTimers}>
            <h2 className={styles.railTimersTitle}>Timers</h2>
            <MiniTimers timers={slot.timers} serverOffsetMs={slot.serverOffsetMs} layout="stack" onAcknowledge={slot.onAcknowledge} />
          </div>
        )}
      </aside>

      <header className={styles.topbar}>
        <Link to="/" className={styles.topBrand}>
          <BrandMark />
          <span>Cooking Assistant</span>
        </Link>
        {hasTimers && <MiniTimers timers={slot.timers} serverOffsetMs={slot.serverOffsetMs} layout="inline" max={3} onAcknowledge={slot.onAcknowledge} />}
      </header>

      <main id="main" className={styles.main} tabIndex={-1}>
        {children}
      </main>

      <nav className={styles.tabbar} aria-label="Sections">
        {NAV.map((item) => {
          const Icon = item.icon;
          const active = isActive(item, pathname);
          return (
            <Link key={item.to} to={item.to} className={styles.tab} data-active={active || undefined} aria-current={active ? "page" : undefined}>
              <Icon size={24} strokeWidth={1.75} aria-hidden="true" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

export function AppShell(props: AppShellProps) {
  return (
    <ShellMetaProvider>
      <ShellInner {...props} />
    </ShellMetaProvider>
  );
}

/** Route layout: wraps child routes in the shell, going fullscreen on /cook/:cookId. */
export function ShellLayout() {
  const onCook = useMatch("/cook/:cookId");
  return (
    <AppShell fullscreen={Boolean(onCook)}>
      <Outlet />
    </AppShell>
  );
}
