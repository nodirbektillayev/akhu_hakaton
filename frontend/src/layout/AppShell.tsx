import { NavLink, Outlet } from "react-router-dom";
import { Award, BookOpen, Shield, Check, Flame, Gamepad2, Target, Home, LogOut, Moon, Sun, Trophy, UserRound } from "lucide-react";
import { Suspense, useState, type MouseEvent } from "react";
import { Avatar, Button, CoinPill, ProgressRing, RankBadge, Spinner, StreakPill } from "../components/ui";
import { useAuth, useUser } from "../state/auth";
import { NotificationsBell } from "../components/NotificationsBell";
import { formatClock, useActivity } from "../state/activity";
import { applyTheme, isDarkNow } from "../state/theme";
import "./shell.css";

/** `mobile`: shown in the 5-slot bottom bar; the rest are reachable from the sidebar and pages. */
const NAV = [
  { to: "/", label: "Bosh sahifa", icon: Home, end: true, mobile: true },
  { to: "/courses", label: "Kurslar", icon: BookOpen, end: false, mobile: true },
  { to: "/games", label: "O'yinlar", icon: Gamepad2, end: false, mobile: true },
  { to: "/quests", label: "Vazifalar", icon: Target, end: false, mobile: false },
  { to: "/leaderboard", label: "Reyting", icon: Trophy, end: false, mobile: true },
  { to: "/achievements", label: "Yutuqlar", icon: Award, end: false, mobile: false },
  { to: "/profile", label: "Profil", icon: UserRound, end: false, mobile: true },
];

function DailyTimer() {
  const a = useActivity();
  const pct = Math.min(100, (a.todaySeconds / a.goalSeconds) * 100);
  return (
    <div className="shell-timer" title={a.active ? "Vaqt hisoblanmoqda" : "Pauza: faol emassiz"}>
      <ProgressRing
        value={pct}
        size={38}
        stroke={4}
        color={a.goalReached ? "var(--color-success)" : "var(--color-streak)"}
        label={`Kunlik maqsad: ${Math.floor(pct)}%`}
      >
        {a.goalReached ? (
          <Check size={16} strokeWidth={3} style={{ color: "var(--color-success)" }} aria-hidden />
        ) : (
          <Flame size={16} style={{ color: "var(--color-streak)" }} aria-hidden />
        )}
      </ProgressRing>
      <div className="shell-timer__text">
        <span className="tabular">
          {a.goalReached ? "Maqsad bajarildi" : `${formatClock(a.todaySeconds)} / ${formatClock(a.goalSeconds)}`}
        </span>
        <span className="subtle">{a.goalReached ? `Bugun ${Math.round(a.todaySeconds / 60)} daqiqa` : a.active ? "Kunlik maqsad" : "Pauza"}</span>
      </div>
    </div>
  );
}

export function AppShell() {
  const user = useUser();
  const { logout } = useAuth();
  const activity = useActivity();
  const [dark, setDark] = useState(isDarkNow);

  const toggleTheme = () => {
    const next = dark ? "light" : "dark";
    applyTheme(next);
    setDark(!dark);
  };

  // Skip link: move focus into <main> without touching the router URL (no "#main" hash).
  const skipToMain = (e: MouseEvent<HTMLAnchorElement>) => {
    const main = document.getElementById("main");
    if (!main) return;
    e.preventDefault();
    main.focus();
    main.scrollIntoView({ block: "start" });
  };

  return (
    <div className="shell">
      <a href="#main" className="shell-skip" onClick={skipToMain}>
        Asosiy kontentga o'tish
      </a>
      <aside className="shell-sidebar" aria-label="Asosiy menyu">
        <div className="shell-brand">
          <span className="shell-brand__logo" aria-hidden>
            B
          </span>
          <span>Bilim</span>
        </div>
        <nav className="shell-nav">
          {[...NAV, ...(user.role === "admin" ? [{ to: "/admin", label: "Admin", icon: Shield, end: false }] : [])].map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} className="shell-nav__link">
              <Icon size={20} aria-hidden />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="shell-sidebar__footer">
          <div className="shell-user">
            <Avatar name={user.displayName} id={user.id} />
            <div style={{ minWidth: 0 }}>
              <div className="shell-user__name" title={user.displayName}>
                {user.displayName}
              </div>
              <RankBadge rank={user.rank} />
            </div>
          </div>
          <Button variant="ghost" size="sm" icon={<LogOut size={16} />} onClick={logout}>
            Chiqish
          </Button>
        </div>
      </aside>

      <div className="shell-main">
        <header className="shell-topbar">
          <div className="shell-topbar__brand-mobile">
            <span className="shell-brand__logo" aria-hidden>
              B
            </span>
          </div>
          <DailyTimer />
          <div className="shell-topbar__right">
            <NotificationsBell />
            <StreakPill days={activity.streak.current} />
            <CoinPill value={user.balance ?? user.coins} />
            <Button
              variant="ghost"
              iconOnly
              aria-label={dark ? "Yorug' rejim" : "Qorong'i rejim"}
              onClick={toggleTheme}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </Button>
          </div>
        </header>
        <main className="shell-content" id="main" tabIndex={-1}>
          <Suspense
            fallback={
              <div style={{ minHeight: "40dvh", display: "grid", placeItems: "center" }}>
                <Spinner />
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </main>
      </div>

      <nav className="shell-bottomnav" aria-label="Asosiy menyu">
        {NAV.filter((n) => n.mobile).map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className="shell-bottomnav__link">
            <Icon size={22} aria-hidden />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
