import { useState, type FormEvent } from "react";
import { BookOpen, CalendarDays, CheckCircle2, Clock, Coins, Flame, KeyRound, LogOut, Mail, Pencil, RefreshCw, ShieldCheck, Swords } from "lucide-react";
import { ApiError, errorMessage, tokenStore } from "../api/client";
import {
  PROFILE_PATH,
  changePassword,
  logoutAllDevices,
  passwordError,
  updateDisplayName,
  type Profile,
  type ProfileUser,
  type SessionRenewal,
} from "../api/profile";
import { useApi } from "../api/useApi";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Field,
  Input,
  RankBadge,
  Skeleton,
  StatTile,
  useToast,
} from "../components/ui";
import { useAuth, useUser } from "../state/auth";
import "./profile.css";

/* ------------------------------------------------------------------ helpers */

const MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"];

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${d.getDate()}-${MONTHS[d.getMonth()]}, ${d.getFullYear()}`;
}

/** Seconds as h:mm (e.g. 3725 -> "1:02"). */
function formatHours(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}:${String(m).padStart(2, "0")}`;
}

const fmt = (n: number) => Math.round(n).toLocaleString("uz-UZ");

/** Map server validation details ({path, message}[]) to field errors. */
function fieldErrors(err: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (err instanceof ApiError && Array.isArray(err.details)) {
    for (const d of err.details as Array<{ path?: unknown; message?: unknown }>) {
      if (typeof d.path === "string" && typeof d.message === "string" && !out[d.path]) out[d.path] = d.message;
    }
  }
  return out;
}

function displayNameError(value: string): string | undefined {
  const v = value.trim();
  if (v.length === 0) return "Ism bo'sh bo'lmasligi kerak";
  if (v.length > 64) return "Ism ko'pi bilan 64 belgi";
  return undefined;
}

/* ------------------------------------------------------------------ page */

export default function ProfilePage() {
  const { data, error, loading, reload, setData } = useApi<Profile>(PROFILE_PATH);

  if (!data) {
    if (error && !loading) {
      return (
        <div className="prof-error">
          <Alert tone="danger">
            <strong>Profilni yuklab bo'lmadi.</strong> {error.message}
          </Alert>
          <Button variant="secondary" icon={<RefreshCw size={16} aria-hidden />} onClick={reload}>
            Qayta urinish
          </Button>
        </div>
      );
    }
    return <ProfileSkeleton />;
  }

  const setUser = (user: ProfileUser) => setData((prev) => (prev ? { ...prev, user } : prev));

  return (
    <div className="prof">
      <h1 className="prof-title">Profil</h1>
      {error && (
        <Alert tone="danger">
          Ma'lumotlarni yangilab bo'lmadi: {error.message}{" "}
          <Button variant="ghost" size="sm" loading={loading} onClick={reload}>
            Qayta urinish
          </Button>
        </Alert>
      )}
      <ProfileHeader profile={data} onUserChange={setUser} />
      <StatsGrid profile={data} />
      <SecurityCard user={data.user} onUserChange={setUser} />
    </div>
  );
}

/* ------------------------------------------------------------------ header */

function ProfileHeader({ profile, onUserChange }: { profile: Profile; onUserChange: (u: ProfileUser) => void }) {
  const live = useUser(); // live coins/rank (heartbeats) and display name
  const { user } = profile;
  const [editing, setEditing] = useState(false);

  return (
    <Card className="prof-header" aria-label="Foydalanuvchi ma'lumotlari">
      <Avatar name={live.displayName} id={user.id} size="lg" />
      <div className="prof-header__body">
        {editing ? (
          <DisplayNameForm
            initial={live.displayName}
            onDone={(u) => {
              if (u) onUserChange(u);
              setEditing(false);
            }}
          />
        ) : (
          <div className="prof-header__name-row">
            <h2 className="prof-header__name">{live.displayName}</h2>
            <Button variant="ghost" size="sm" icon={<Pencil size={14} aria-hidden />} onClick={() => setEditing(true)}>
              Tahrirlash
            </Button>
          </div>
        )}
        <p className="prof-header__username muted">@{user.username}</p>
        <ul className="prof-header__meta" aria-label="Akkaunt">
          <li>
            <Mail size={14} aria-hidden />
            <span className="prof-header__email">{user.email}</span>
          </li>
          <li>
            <CalendarDays size={14} aria-hidden />
            <span>A'zo bo'lgan sana: {formatDate(profile.stats.memberSince)}</span>
          </li>
        </ul>
        <div className="prof-header__badges">
          <RankBadge rank={live.rank} />
          {user.googleLinked && (
            <Badge tone="success" icon={<CheckCircle2 size={14} aria-hidden />}>
              Google bog'langan
            </Badge>
          )}
        </div>
      </div>
    </Card>
  );
}

function DisplayNameForm({ initial, onDone }: { initial: string; onDone: (u: ProfileUser | null) => void }) {
  const { patchUser } = useAuth();
  const toast = useToast();
  const [value, setValue] = useState(initial);
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const localError = touched ? displayNameError(value) : undefined;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (displayNameError(value)) return;
    const next = value.trim();
    if (next === initial) return onDone(null);
    setSaving(true);
    setServerError(undefined);
    try {
      const { user } = await updateDisplayName(next);
      patchUser({ displayName: user.displayName }); // sidebar + greeting update immediately
      toast({ tone: "success", title: "Ism saqlandi" });
      onDone(user);
    } catch (err) {
      setServerError(fieldErrors(err).displayName ?? errorMessage(err));
      setSaving(false);
    }
  };

  return (
    <form className="prof-name-form" onSubmit={submit} noValidate>
      <Field label="Ism" hint="1–64 belgi, boshqalarga ko'rinadi" error={localError ?? serverError}>
        {(p) => (
          <Input
            {...p}
            name="displayName"
            autoComplete="name"
            maxLength={64}
            autoFocus
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setServerError(undefined);
            }}
            onBlur={() => setTouched(true)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onDone(null);
            }}
          />
        )}
      </Field>
      <div className="prof-actions">
        <Button type="submit" size="sm" loading={saving}>
          Saqlash
        </Button>
        <Button variant="ghost" size="sm" onClick={() => onDone(null)} disabled={saving}>
          Bekor qilish
        </Button>
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ stats */

function StatsGrid({ profile }: { profile: Profile }) {
  const live = useUser();
  const s = profile.stats;
  const coins = Math.max(s.coins, live.coins);
  return (
    <section className="prof-stats" aria-label="Statistika">
      <StatTile
        icon={<BookOpen size={24} />}
        label="Kurslar"
        value={fmt(s.coursesEnrolled)}
        meta={s.coursesEnrolled > 0 ? `${fmt(s.coursesCompleted)} ta tugallangan` : "Hali kursga yozilmagansiz"}
      />
      <StatTile icon={<CheckCircle2 size={24} />} label="Mavzular" value={fmt(s.topicsCompleted)} meta="Tugallangan mavzular" />
      <StatTile
        icon={<Swords size={24} />}
        label="Battle"
        value={
          <span>
            {fmt(s.battlesWon)}
            <span className="prof-stat__of"> / {fmt(s.battlesPlayed)}</span>
          </span>
        }
        meta={s.battlesPlayed > 0 ? `G'alaba / jami o'yin` : "Hali battle o'ynamagansiz"}
      />
      <StatTile
        icon={<Clock size={24} />}
        label="Jami faol vaqt"
        value={
          <>
            <span aria-hidden>{formatHours(s.totalActiveSeconds)}</span>
            <span className="sr-only">
              {Math.floor(s.totalActiveSeconds / 3600)} soat {Math.floor((s.totalActiveSeconds % 3600) / 60)} daqiqa
            </span>
          </>
        }
        meta="soat : daqiqa"
      />
      <StatTile
        icon={<Flame size={24} />}
        tone="streak"
        label="Streak"
        value={`${s.currentStreak} kun`}
        meta={`Eng uzun: ${Math.max(s.longestStreak, s.currentStreak)} kun`}
      />
      <StatTile icon={<Coins size={24} />} tone="coin" label="Coinlar" value={fmt(coins)} meta={`Rang: ${live.rank.name}`} />
    </section>
  );
}

/* ------------------------------------------------------------------ security */

function SecurityCard({ user, onUserChange }: { user: ProfileUser; onUserChange: (u: ProfileUser) => void }) {
  const toast = useToast();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  /** The server revoked every older token: keep this device signed in with the new one. */
  const renew = (r: SessionRenewal) => {
    tokenStore.set(r.token);
    onUserChange(r.user);
  };

  const logoutAll = async () => {
    setConfirmOpen(false);
    setLoggingOut(true);
    setLogoutError(null);
    try {
      renew(await logoutAllDevices());
      toast({ tone: "success", title: "Boshqa qurilmalardan chiqildi", body: "Bu qurilmada sessiya davom etadi." });
    } catch (err) {
      setLogoutError(errorMessage(err));
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <Card aria-labelledby="prof-security-title">
      <div className="c-card__header">
        <h2 className="c-card__title" id="prof-security-title">
          <ShieldCheck size={20} aria-hidden />
          Xavfsizlik
        </h2>
      </div>
      <div className="prof-security">
        <PasswordForm user={user} onRenew={renew} />

        <div className="prof-security__devices">
          <h3 className="prof-subtitle">Sessiyalar</h3>
          <p className="muted prof-text">
            Boshqa qurilma yoki brauzerlarda ochiq qolgan barcha sessiyalar yakunlanadi. Bu qurilmada esa davom etasiz.
          </p>
          {logoutError && <Alert tone="danger">{logoutError}</Alert>}
          <div>
            <Button variant="secondary" icon={<LogOut size={16} aria-hidden />} loading={loggingOut} onClick={() => setConfirmOpen(true)}>
              Barcha qurilmalardan chiqish
            </Button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Barcha qurilmalardan chiqilsinmi?"
        confirmLabel="Ha, chiqish"
        danger
        onConfirm={logoutAll}
        onClose={() => setConfirmOpen(false)}
      >
        Boshqa barcha qurilmalarda qayta kirish talab qilinadi. Bu qurilmadagi sessiya saqlanadi.
      </ConfirmDialog>
    </Card>
  );
}

type PwField = "currentPassword" | "newPassword" | "confirmPassword";

function PasswordForm({ user, onRenew }: { user: ProfileUser; onRenew: (r: SessionRenewal) => void }) {
  const toast = useToast();
  const needsCurrent = user.hasPassword;
  const [values, setValues] = useState<Record<PwField, string>>({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [touched, setTouched] = useState<Partial<Record<PwField, boolean>>>({});
  const [serverErrors, setServerErrors] = useState<Partial<Record<PwField, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const validate = (v: Record<PwField, string>): Partial<Record<PwField, string>> => ({
    currentPassword: needsCurrent && !v.currentPassword ? "Joriy parolni kiriting" : undefined,
    newPassword: passwordError(v.newPassword),
    confirmPassword: v.confirmPassword !== v.newPassword ? "Parollar mos emas" : undefined,
  });
  const local = validate(values);
  const errorFor = (f: PwField) => (touched[f] ? local[f] : undefined) ?? serverErrors[f];

  const set = (f: PwField, value: string) => {
    setValues((v) => ({ ...v, [f]: value }));
    setServerErrors((e) => ({ ...e, [f]: undefined }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched({ currentPassword: true, newPassword: true, confirmPassword: true });
    if (Object.values(validate(values)).some(Boolean)) return;
    setSaving(true);
    setFormError(null);
    try {
      const r = await changePassword({
        ...(needsCurrent ? { currentPassword: values.currentPassword } : {}),
        newPassword: values.newPassword,
      });
      onRenew(r);
      setValues({ currentPassword: "", newPassword: "", confirmPassword: "" });
      setTouched({});
      toast({
        tone: "success",
        title: needsCurrent ? "Parol o'zgartirildi" : "Parol o'rnatildi",
        body: "Boshqa qurilmalardagi sessiyalar yakunlandi.",
      });
    } catch (err) {
      const fields = fieldErrors(err);
      const mapped: Partial<Record<PwField, string>> = {
        currentPassword: fields.currentPassword,
        newPassword: fields.newPassword,
      };
      setServerErrors(mapped);
      if (!mapped.currentPassword && !mapped.newPassword) setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="prof-password" onSubmit={submit} noValidate aria-labelledby="prof-password-title">
      <h3 className="prof-subtitle" id="prof-password-title">
        <KeyRound size={16} aria-hidden />
        {needsCurrent ? "Parolni o'zgartirish" : "Parol o'rnatish"}
      </h3>
      {!needsCurrent && (
        <p className="muted prof-text">
          Siz Google orqali kirgansiz. Parol o'rnatsangiz, email yoki username bilan ham kira olasiz.
        </p>
      )}
      {formError && <Alert tone="danger">{formError}</Alert>}
      {/* Lets password managers attach the new password to the right account. */}
      <input type="text" name="username" autoComplete="username" value={user.username} readOnly hidden />
      {needsCurrent && (
        <Field label="Joriy parol" error={errorFor("currentPassword")}>
          {(p) => (
            <Input
              {...p}
              type="password"
              name="currentPassword"
              autoComplete="current-password"
              value={values.currentPassword}
              onChange={(e) => set("currentPassword", e.target.value)}
              onBlur={() => setTouched((t) => ({ ...t, currentPassword: true }))}
            />
          )}
        </Field>
      )}
      <Field label="Yangi parol" hint="Kamida 8 belgi" error={errorFor("newPassword")}>
        {(p) => (
          <Input
            {...p}
            type="password"
            name="newPassword"
            autoComplete="new-password"
            value={values.newPassword}
            onChange={(e) => set("newPassword", e.target.value)}
            onBlur={() => setTouched((t) => ({ ...t, newPassword: true }))}
          />
        )}
      </Field>
      <Field label="Yangi parolni takrorlang" error={errorFor("confirmPassword")}>
        {(p) => (
          <Input
            {...p}
            type="password"
            name="confirmPassword"
            autoComplete="new-password"
            value={values.confirmPassword}
            onChange={(e) => set("confirmPassword", e.target.value)}
            onBlur={() => setTouched((t) => ({ ...t, confirmPassword: true }))}
          />
        )}
      </Field>
      <div>
        <Button type="submit" loading={saving}>
          {needsCurrent ? "Parolni o'zgartirish" : "Parol o'rnatish"}
        </Button>
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ skeleton */

function ProfileSkeleton() {
  return (
    <div className="prof" aria-busy="true" aria-label="Profil yuklanmoqda">
      <Skeleton width={140} height={32} />
      <Card className="prof-header">
        <Skeleton width={48} height={48} radius={999} />
        <div className="prof-header__body">
          <Skeleton width="50%" height={24} />
          <Skeleton width="30%" />
          <Skeleton width="60%" />
          <Skeleton width={120} height={24} radius={999} />
        </div>
      </Card>
      <div className="prof-stats">
        {Array.from({ length: 6 }, (_, i) => (
          <Card key={i}>
            <Skeleton width="40%" />
            <div style={{ height: "var(--space-2)" }} />
            <Skeleton width="60%" height={28} />
          </Card>
        ))}
      </div>
      <Card>
        <Skeleton width="30%" height={20} />
        <div style={{ height: "var(--space-4)" }} />
        <Skeleton height={40} />
        <div style={{ height: "var(--space-3)" }} />
        <Skeleton height={40} />
      </Card>
    </div>
  );
}
