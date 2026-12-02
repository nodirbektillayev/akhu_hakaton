import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, MailCheck } from "lucide-react";
import { ApiError, api, errorMessage } from "../api/client";
import { Alert, Button, Field, Input } from "../components/ui";
import "./auth.css";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Single-card layout shared by the forgot/reset password pages. */
export function AuthSimpleShell({ children }: { children: ReactNode }) {
  return (
    <div className="auth auth--simple">
      <main className="auth-main">
        <div className="auth-card">
          <Link to="/login" className="auth-simple__brand" aria-label="Bilim: kirish sahifasi">
            <span className="auth-logo" aria-hidden>
              B
            </span>
            <span aria-hidden>Bilim</span>
          </Link>
          {children}
        </div>
      </main>
    </div>
  );
}

export function BackToLogin() {
  return (
    <p className="auth-switch muted">
      <Link to="/login" className="auth-back">
        <ArrowLeft size={14} aria-hidden />
        Kirish sahifasiga qaytish
      </Link>
    </p>
  );
}

function validateEmail(value: string): string | undefined {
  const mail = value.trim();
  if (!mail) return "Emailni kiriting";
  if (!EMAIL_RE.test(mail) || mail.length > 254) return "Email noto'g'ri ko'rinishda";
  return undefined;
}

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [touched, setTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [serverFieldError, setServerFieldError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const successRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (sentTo) successRef.current?.focus();
  }, [sentTo]);

  const clientError = validateEmail(email);
  const fieldError = serverFieldError ?? (submitted || touched ? clientError : undefined);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    setServerError(null);
    setServerFieldError(null);
    if (clientError) {
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const mail = email.trim();
      await api<{ ok: true; message: string }>("/auth/forgot-password", { method: "POST", body: { email: mail } });
      setSentTo(mail);
    } catch (err) {
      const detail =
        err instanceof ApiError && Array.isArray(err.details)
          ? (err.details as Array<{ path?: string; message?: string }>).find((d) => d?.path === "email")?.message
          : undefined;
      if (detail) setServerFieldError(detail);
      else setServerError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (sentTo) {
    return (
      <AuthSimpleShell>
        <div className="auth-result">
          <span className="auth-result__icon auth-result__icon--success" aria-hidden>
            <MailCheck size={28} />
          </span>
          <h1 ref={successRef} tabIndex={-1}>
            Pochtangizni tekshiring
          </h1>
          <p className="auth-result__email">{sentTo}</p>
          <p className="muted">Agar bu email ro'yxatdan o'tgan bo'lsa, havola yuborildi.</p>
        </div>
        <Alert tone="info">
          Havola 30 daqiqa amal qiladi va faqat bir marta ishlatiladi. Xat kelmasa, "Spam" jildini ham tekshiring.
        </Alert>
        <Button
          variant="secondary"
          block
          onClick={() => {
            setSentTo(null);
            setSubmitted(false);
            setTouched(false);
          }}
        >
          Boshqa email kiritish
        </Button>
        <BackToLogin />
      </AuthSimpleShell>
    );
  }

  return (
    <AuthSimpleShell>
      <header className="auth-card__head">
        <h1>Parolni tiklash</h1>
        <p className="muted">Hisobingizga bog'langan emailni kiriting, parolni yangilash havolasini yuboramiz.</p>
      </header>

      {serverError && (
        <Alert tone="danger">
          <strong>{serverError}</strong>
        </Alert>
      )}

      <form className="auth-form" onSubmit={onSubmit} noValidate>
        <Field label="Email" error={fieldError}>
          {(p) => (
            <Input
              {...p}
              ref={inputRef}
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setServerFieldError(null);
              }}
              onBlur={() => setTouched(true)}
              placeholder="ali@example.com"
            />
          )}
        </Field>
        <Button type="submit" size="lg" block loading={busy}>
          Havola yuborish
        </Button>
      </form>

      <BackToLogin />
    </AuthSimpleShell>
  );
}
