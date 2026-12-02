import { NavLink, Outlet } from "react-router-dom";
import { Award, BookOpen, Home, LogOut, Moon, Sun, Trophy, UserRound } from "lucide-react";
import { useState } from "react";
import { Avatar, Button, CoinPill, ProgressRing, RankBadge, StreakPill } from "../components/ui";
import { useAuth, useUser } from "../state/auth";
import { NotificationsBell } from "../components/NotificationsBell";
import { formatClock, useActivity } from "../state/activity";
import { applyTheme, isDarkNow } from "../state/theme";
import "./shell.css";

const NAV = [
  { to: "/", label: "Bosh sahifa", icon: Home, end: true },
  { to: "/courses", label: "Kurslar", icon: BookOpen, end: false },
  { to: "/leaderboard", label: "Reyting", icon: Trophy, end: false },
  { to: "/achievements", label: "Yutuqlar", icon: Award, end: false },
  { to: "/profile", label: "Profil", icon: UserRound, end: false },
];

function DailyTimer() {
  const a = useActivity();
  const pct = Math.min(100, (a.todaySeconds / a.goalSeconds) * 100);
  return (
    <div className="shell-timer" title={a.active ? "Vaqt hisoblanmoqda" : "Pauza: faol emassiz"}>
      <ProgressRing value={pct} size={36} stroke={4} color="var(--color-streak)" label="Kunlik maqsad">
        <span style={{ fontSize: 10, fontWeight: 700 }}>{Math.floor(pct)}%</span>
      </ProgressRing>
      <div className="shell-timer__text">
        <span className="tabular">
          {a.goalReached ? "Bajarildi ✓" : `${formatClock(a.todaySeconds)} / ${formatClock(a.goalSeconds)}`}
        </span>
        <span className="subtle">{a.active ? "Bugungi vaqt" : "Pauza"}</span>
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

  return (
    <div className="shell">
      <aside className="shell-sidebar" aria-label="Asosiy menyu">
        <div className="shell-brand">
          <span className="shell-brand__logo" aria-hidden>
            B
          </span>
          <span>Bilim</span>
        </div>
        <nav className="shell-nav">
          {NAV.map(({ to, label, icon: Icon, end }) => (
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
            <CoinPill value={user.coins} />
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
        <main className="shell-content" id="main">
          <Outlet />
        </main>
      </div>

      <nav className="shell-bottomnav" aria-label="Asosiy menyu">
        {NAV.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className="shell-bottomnav__link">
            <Icon size={22} aria-hidden />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
