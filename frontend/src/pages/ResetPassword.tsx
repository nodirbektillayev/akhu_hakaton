import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Eye, EyeOff, LinkIcon } from "lucide-react";
import { ApiError, errorMessage } from "../api/client";
import { Alert, Button, Field, Input } from "../components/ui";
import { useAuth } from "../state/auth";
import { AuthSimpleShell, BackToLogin } from "./ForgotPassword";
import "./auth.css";

type FieldName = "newPassword" | "confirm";
type Errors = Partial<Record<FieldName, string>>;

const byteLength = (s: string) => new TextEncoder().encode(s).length;

/** Client-side mirror of the backend rules (src/modules/auth/password-reset.ts). */
function validate(v: Record<FieldName, string>): Errors {
  const e: Errors = {};
  if (!v.newPassword) e.newPassword = "Yangi parolni kiriting";
  else if (v.newPassword.length < 8) e.newPassword = "Kamida 8 belgi";
  else if (byteLength(v.newPassword) > 72) e.newPassword = "Parol juda uzun (ko'pi bilan 72 belgi)";
  if (!v.confirm) e.confirm = "Parolni qayta kiriting";
  else if (v.confirm !== v.newPassword) e.confirm = "Parollar mos kelmadi";
  return e;
}

function InvalidLink() {
  return (
    <AuthSimpleShell>
      <div className="auth-result">
        <span className="auth-result__icon auth-result__icon--danger" aria-hidden>
          <LinkIcon size={26} />
        </span>
        <h1>Havola yaroqsiz</h1>
      </div>
      <Alert tone="danger">
        Bu havola yaroqsiz, muddati o'tgan yoki allaqachon ishlatilgan. Havola 30 daqiqa amal qiladi va faqat bir
        marta ishlaydi.
      </Alert>
      <Link to="/forgot-password" className="c-btn c-btn--primary c-btn--lg c-btn--block">
        Yangi havola so'rash
      </Link>
      <BackToLogin />
    </AuthSimpleShell>
  );
}

export default function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get("token")?.trim() ?? "";
  const navigate = useNavigate();
  const { resetPassword } = useAuth();

  const [values, setValues] = useState<Record<FieldName, string>>({ newPassword: "", confirm: "" });
  const [touched, setTouched] = useState<Partial<Record<FieldName, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [invalid, setInvalid] = useState(token.length < 20);
  const [serverError, setServerError] = useState<string | null>(null);
  const [serverFieldErrors, setServerFieldErrors] = useState<Errors>({});
  const formRef = useRef<HTMLFormElement>(null);

  if (invalid) return <InvalidLink />;

  const clientErrors = validate(values);
  const errorFor = (f: FieldName) => serverFieldErrors[f] ?? (submitted || touched[f] ? clientErrors[f] : undefined);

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
    const first = Object.keys(clientErrors)[0];
    if (first) {
      formRef.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
      return;
    }
    setBusy(true);
    try {
      await resetPassword(token, values.newPassword);
      navigate("/", { replace: true });
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError && err.code === "INVALID_RESET_TOKEN") {
        setInvalid(true);
        return;
      }
      const fieldErrs: Errors = {};
      if (err instanceof ApiError && Array.isArray(err.details)) {
        for (const d of err.details as Array<{ path?: string; message?: string }>) {
          if (d?.path === "newPassword" && d.message) fieldErrs.newPassword = d.message;
        }
      }
      setServerFieldErrors(fieldErrs);
      if (!fieldErrs.newPassword) setServerError(errorMessage(err));
    }
  };

  const toggle = (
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
  );

  return (
    <AuthSimpleShell>
      <header className="auth-card__head">
        <h1>Yangi parol o'rnating</h1>
        <p className="muted">Parol o'zgargach, barcha qurilmalardagi sessiyalar yopiladi va siz shu yerda tizimga kirasiz.</p>
      </header>

      {serverError && (
        <Alert tone="danger">
          <strong>{serverError}</strong>
        </Alert>
      )}

      <form ref={formRef} className="auth-form" onSubmit={onSubmit} noValidate>
        <Field label="Yangi parol" hint="8–72 belgi" error={errorFor("newPassword")}>
          {(p) => (
            <div className="auth-password">
              <Input
                {...p}
                name="newPassword"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                autoFocus
                value={values.newPassword}
                onChange={set("newPassword")}
                onBlur={blur("newPassword")}
                placeholder="Kamida 8 belgi"
              />
              {toggle}
            </div>
          )}
        </Field>
        <Field label="Parolni tasdiqlang" error={errorFor("confirm")}>
          {(p) => (
            <Input
              {...p}
              name="confirm"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              value={values.confirm}
              onChange={set("confirm")}
              onBlur={blur("confirm")}
              placeholder="Parolni qayta kiriting"
            />
          )}
        </Field>
        <Button type="submit" size="lg" block loading={busy}>
          Parolni saqlash
        </Button>
      </form>

      <BackToLogin />
    </AuthSimpleShell>
  );
}
