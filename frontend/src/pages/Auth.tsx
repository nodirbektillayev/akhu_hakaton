import { useState, type ChangeEvent, type FormEvent } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { BookOpen, Eye, EyeOff, Swords, Users } from "lucide-react";
import { ApiError, errorMessage } from "../api/client";
import { Alert, Button, Field, Input, Spinner } from "../components/ui";
import { useAuth } from "../state/auth";
import { GoogleSignIn } from "../components/GoogleSignIn";
import "./auth.css";

type Mode = "login" | "register";
type FieldName = "login" | "displayName" | "username" | "email" | "password";
type Values = Record<FieldName, string>;
type Errors = Partial<Record<FieldName, string>>;

const USERNAME_RE = /^[a-zA-Z0-9_]{3,32}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const byteLength = (s: string) => new TextEncoder().encode(s).length;

/** Client-side mirror of the backend zod rules (src/modules/auth/routes.ts). */
function validate(mode: Mode, v: Values): Errors {
  const e: Errors = {};
  if (mode === "login") {
    if (!v.login.trim()) e.login = "Username yoki emailni kiriting";
    if (!v.password) e.password = "Parolni kiriting";
    return e;
  }
  const name = v.displayName.trim();
  if (!name) e.displayName = "Ismingizni kiriting";
  else if (name.length > 64) e.displayName = "Ko'pi bilan 64 belgi";

  const u = v.username.trim();
  if (!u) e.username = "Username kiriting";
  else if (!USERNAME_RE.test(u)) e.username = "3–32 ta lotin harfi, raqam yoki _ belgisi";

  const mail = v.email.trim();
  if (!mail) e.email = "Emailni kiriting";
  else if (!EMAIL_RE.test(mail) || mail.length > 254) e.email = "Email noto'g'ri ko'rinishda";

  if (!v.password) e.password = "Parol kiriting";
  else if (v.password.length < 8) e.password = "Kamida 8 belgi";
  else if (byteLength(v.password) > 72) e.password = "Parol juda uzun (ko'pi bilan 72 belgi)";
  return e;
}

/** Only allow in-app paths as a redirect target (never back to the auth pages). */
function safeFrom(state: unknown): string {
  const from = (state as { from?: unknown } | null)?.from;
  if (typeof from !== "string" || !from.startsWith("/") || from.startsWith("//")) return "/";
  if (from === "/login" || from === "/register") return "/";
  return from;
}

const FEATURES = [
  { icon: BookOpen, title: "Kurslar", text: "Qisqa video darslar va tushunarli izohlar bilan bosqichma-bosqich o'rganing." },
  { icon: Swords, title: "Battle", text: "Har bir mavzudan so'ng Battle'da bilimingizni sinang va coin yuting." },
  { icon: Users, title: "Community", text: "Kurs guruhlarida savol bering, fikr almashing va birga o'sing." },
];

export default function AuthPage() {
  const location = useLocation();
  const mode: Mode = location.pathname === "/register" ? "register" : "login";
  // Keyed by mode so switching login <-> register starts with a clean form.
  return <AuthView key={mode} mode={mode} />;
}

function AuthView({ mode }: { mode: Mode }) {
  const location = useLocation();
  const { user, token, booting, bootError, retryBoot, login, register } = useAuth();
  const from = safeFrom(location.state);

  const [values, setValues] = useState<Values>({ login: "", displayName: "", username: "", email: "", password: "" });
  const [touched, setTouched] = useState<Partial<Record<FieldName, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);
  const [serverError, setServerError] = useState<{ message: string; details: string[] } | null>(null);
  const [serverFieldErrors, setServerFieldErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  if (user) return <Navigate to={from} replace />;
  if (booting) {
    return (
      <div className="auth-boot">
        <Spinner />
      </div>
    );
  }

  const clientErrors = validate(mode, values);
  const showFor = (f: FieldName) => submitted || touched[f];
  const errorFor = (f: FieldName) => serverFieldErrors[f] ?? (showFor(f) ? clientErrors[f] : undefined);

  const set = (f: FieldName) => (e: ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setValues((v) => ({ ...v, [f]: value }));
    if (serverFieldErrors[f]) setServerFieldErrors((s) => ({ ...s, [f]: undefined }));
  };
  const blur = (f: FieldName) => () => setTouched((t) => ({ ...t, [f]: true }));

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    setServerError(null);
    setServerFieldErrors({});
    if (Object.keys(clientErrors).length > 0) {
      const first = Object.keys(clientErrors)[0];
      document.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
      return;
    }
    setBusy(true);
    try {
      if (mode === "login") await login(values.login.trim(), values.password);
      else
        await register({
          displayName: values.displayName.trim(),
          username: values.username.trim(),
          email: values.email.trim(),
          password: values.password,
        });
      // Success: `user` is set and the <Navigate> above sends the user to `from`.
    } catch (err) {
      const fieldErrs: Errors = {};
      const other: string[] = [];
      if (err instanceof ApiError && Array.isArray(err.details)) {
        for (const d of err.details as Array<{ path?: string; message?: string }>) {
          if (!d?.message) continue;
          const key = d.path as FieldName | undefined;
          if (key && key in values) fieldErrs[key] = d.message;
          else other.push(d.message);
        }
      }
      setServerFieldErrors(fieldErrs);
      setServerError({ message: errorMessage(err), details: other });
      setBusy(false);
    }
  };

  const switchTo = mode === "login" ? "/register" : "/login";
  const isLogin = mode === "login";

  return (
    <div className="auth">
      <aside className="auth-brand" aria-label="Bilim haqida">
        <div className="auth-brand__inner">
          <div className="auth-brand__logo">
            <span className="auth-logo" aria-hidden>
              B
            </span>
            <span>Bilim</span>
          </div>
          <p className="auth-brand__pitch">
            Har kuni o'rgan, streak yig', coin to'pla, Bronzadan Olmosgacha ko'taril.
          </p>
          <ul className="auth-features">
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <li key={title} className="auth-feature">
                <span className="auth-feature__icon" aria-hidden>
                  <Icon size={20} />
                </span>
                <div>
                  <div className="auth-feature__title">{title}</div>
                  <div className="auth-feature__text">{text}</div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </aside>

      <main className="auth-main">
        <div className="auth-card">
          <header className="auth-card__head">
            <h1>{isLogin ? "Xush kelibsiz!" : "Hisob yarating"}</h1>
            <p className="muted">
              {isLogin ? "Davom etish uchun hisobingizga kiring." : "Bir daqiqada ro'yxatdan o'ting va o'rganishni boshlang."}
            </p>
          </header>

          {token && bootError && !serverError && (
            <Alert tone="warning">
              <strong>Server bilan aloqa yo'q.</strong> Saqlangan sessiyangiz o'chirilmadi.{" "}
              <Button variant="ghost" size="sm" onClick={retryBoot}>
                Qayta urinish
              </Button>
            </Alert>
          )}

          {serverError && (
            <Alert tone="danger">
              <strong>{serverError.message}</strong>
              {serverError.details.length > 0 && (
                <ul className="auth-error-list">
                  {serverError.details.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
              )}
            </Alert>
          )}

          <GoogleSignIn mode={mode} onError={(message) => setServerError({ message, details: [] })} />

          <form className="auth-form" onSubmit={onSubmit} noValidate>
            {isLogin ? (
              <Field label="Username yoki email" error={errorFor("login")}>
                {(p) => (
                  <Input
                    {...p}
                    name="login"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={values.login}
                    onChange={set("login")}
                    onBlur={blur("login")}
                    placeholder="masalan, ali_dev"
                  />
                )}
              </Field>
            ) : (
              <>
                <Field label="Ism" error={errorFor("displayName")}>
                  {(p) => (
                    <Input
                      {...p}
                      name="displayName"
                      autoComplete="name"
                      maxLength={64}
                      value={values.displayName}
                      onChange={set("displayName")}
                      onBlur={blur("displayName")}
                      placeholder="Ali Valiyev"
                    />
                  )}
                </Field>
                <Field label="Username" hint="3–32 ta lotin harfi, raqam yoki _" error={errorFor("username")}>
                  {(p) => (
                    <Input
                      {...p}
                      name="username"
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      maxLength={32}
                      value={values.username}
                      onChange={set("username")}
                      onBlur={blur("username")}
                      placeholder="ali_dev"
                    />
                  )}
                </Field>
                <Field label="Email" error={errorFor("email")}>
                  {(p) => (
                    <Input
                      {...p}
                      name="email"
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={values.email}
                      onChange={set("email")}
                      onBlur={blur("email")}
                      placeholder="ali@example.com"
                    />
                  )}
                </Field>
              </>
            )}

            <Field label="Parol" hint={isLogin ? undefined : "8–72 belgi"} error={errorFor("password")}>
              {(p) => (
                <div className="auth-password">
                  <Input
                    {...p}
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete={isLogin ? "current-password" : "new-password"}
                    value={values.password}
                    onChange={set("password")}
                    onBlur={blur("password")}
                    placeholder={isLogin ? "Parolingiz" : "Kamida 8 belgi"}
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    iconOnly
                    className="auth-password__toggle"
                    aria-label={showPassword ? "Parolni yashirish" : "Parolni ko'rsatish"}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((s) => !s)}
                  >
                    {showPassword ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
                  </Button>
                </div>
              )}
            </Field>

            {isLogin && (
              <Link to="/forgot-password" className="auth-forgot">
                Parolni unutdingizmi?
              </Link>
            )}

            <Button type="submit" size="lg" block loading={busy}>
              {isLogin ? "Kirish" : "Ro'yxatdan o'tish"}
            </Button>
          </form>

          <p className="auth-switch muted">
            {isLogin ? "Hisobingiz yo'qmi?" : "Hisobingiz bormi?"}{" "}
            <Link to={switchTo} state={location.state} replace>
              {isLogin ? "Ro'yxatdan o'ting" : "Kirish"}
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}
