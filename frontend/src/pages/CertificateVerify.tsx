import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { CheckCircle2, RotateCcw, SearchX } from "lucide-react";
import { ApiError, errorMessage } from "../api/client";
import { certificatesApi, formatIssueDate, groupCode, type PublicCertificate } from "../api/certificates";
import { Alert, Button, Card, EmptyState, Skeleton } from "../components/ui";
import { CertificateSheet } from "./Certificate";
import "./certificate.css";

type State =
  | { kind: "loading" }
  | { kind: "valid"; certificate: PublicCertificate }
  | { kind: "notFound" }
  | { kind: "error"; message: string };

/** Public page (no login, outside the app shell): checks a certificate code against the server. */
export default function CertificateVerifyPage() {
  const { code = "" } = useParams();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    setState({ kind: "loading" });
    certificatesApi
      .verify(code, ctrl.signal)
      .then(({ certificate }) => setState({ kind: "valid", certificate }))
      .catch((err) => {
        if ((err as Error).name === "AbortError") return;
        // 400 = malformed code, 404 = no such certificate: both mean "not found" to a visitor.
        if (err instanceof ApiError && (err.status === 404 || err.status === 400)) setState({ kind: "notFound" });
        else setState({ kind: "error", message: errorMessage(err) });
      });
    return () => ctrl.abort();
  }, [code, nonce]);

  useEffect(() => {
    const prev = document.title;
    document.title = "Sertifikatni tekshirish — Bilim";
    return () => {
      document.title = prev;
    };
  }, []);

  return (
    <div className="cert-verify">
      <header className="cert-verify__top">
        <Link to="/" className="cert-verify__brand" aria-label="Bilim bosh sahifasi">
          <span className="cert-logo" aria-hidden>
            B
          </span>
          <span>Bilim</span>
        </Link>
        <span className="muted">Sertifikatni tekshirish</span>
      </header>

      <main className="cert-verify__main" id="main">
        {state.kind !== "valid" && <h1 className="sr-only">Sertifikatni tekshirish</h1>}
        {state.kind === "loading" && (
          <Card className="cert-verify__card" aria-busy="true">
            <div className="cert-verify__status">
              <Skeleton width={48} height={48} />
              <div style={{ flex: 1, display: "grid", gap: "var(--space-2)" }}>
                <Skeleton width="60%" height={22} />
                <Skeleton width="80%" height={14} />
              </div>
            </div>
            <Skeleton height={72} />
            <span className="sr-only" role="status">
              Sertifikat tekshirilmoqda
            </span>
          </Card>
        )}

        {state.kind === "valid" && (
          <>
            <Card className="cert-verify__card">
              <div className="cert-verify__status" role="status">
                <span className="cert-verify__status-icon" aria-hidden>
                  <CheckCircle2 size={28} />
                </span>
                <div>
                  <h1>Sertifikat haqiqiy ✓</h1>
                  <p className="muted">Bu sertifikat Bilim platformasi tomonidan berilgan.</p>
                </div>
              </div>
              <dl className="cert-verify__details">
                <dt>Egasi</dt>
                <dd>{state.certificate.recipient.displayName}</dd>
                <dt>Kurs</dt>
                <dd>{state.certificate.course.title}</dd>
                <dt>Berilgan sana</dt>
                <dd>
                  <time dateTime={state.certificate.issuedAt}>{formatIssueDate(state.certificate.issuedAt)}</time>
                </dd>
                <dt>Sertifikat kodi</dt>
                <dd className="cert-mono">{groupCode(state.certificate.code)}</dd>
              </dl>
            </Card>
            <CertificateSheet
              data={{
                code: state.certificate.code,
                issuedAt: state.certificate.issuedAt,
                courseTitle: state.certificate.course.title,
                recipientName: state.certificate.recipient.displayName,
              }}
            />
          </>
        )}

        {state.kind === "notFound" && (
          <Card className="cert-verify__card">
            <EmptyState
              icon={<SearchX size={28} />}
              title="Topilmadi"
              action={
                <Link to="/" className="c-btn c-btn--secondary">
                  Bilim platformasiga o'tish
                </Link>
              }
            >
              Bu kod bo'yicha sertifikat topilmadi. Havola yoki kod to'liq va to'g'ri nusxalanganini tekshiring.
            </EmptyState>
          </Card>
        )}

        {state.kind === "error" && (
          <Card className="cert-verify__card">
            <Alert tone="danger">{state.message}</Alert>
            <div>
              <Button
                variant="secondary"
                icon={<RotateCcw size={16} aria-hidden />}
                onClick={() => setNonce((n) => n + 1)}
              >
                Qayta urinish
              </Button>
            </div>
          </Card>
        )}
      </main>

      <p className="subtle cert-verify__footer">
        Bilim — o'zbek tilidagi onlayn ta'lim platformasi. <Link to="/">Bosh sahifa</Link>
      </p>
    </div>
  );
}
