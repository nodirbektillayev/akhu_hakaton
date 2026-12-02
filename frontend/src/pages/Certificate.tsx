import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Award, BookOpen, Copy, Lock, Printer, RotateCcw } from "lucide-react";
import { ApiError, errorMessage } from "../api/client";
import {
  absoluteVerifyUrl,
  certificatesApi,
  formatIssueDate,
  groupCode,
  notCompletedProgress,
  type Certificate,
  type CertificateProgress,
} from "../api/certificates";
import { Alert, Button, Card, EmptyState, ProgressBar, Skeleton, useToast } from "../components/ui";
import "./certificate.css";

/* ---------- shared pieces (also used by the public verify page) ---------- */

export interface CertificateSheetData {
  code: string;
  issuedAt: string;
  courseTitle: string;
  recipientName: string;
}

/** The certificate itself: A4 landscape proportions, scales with its container, prints full page. */
export function CertificateSheet({ data, headingLevel = 2 }: { data: CertificateSheetData; headingLevel?: 1 | 2 }) {
  const Heading = headingLevel === 1 ? "h1" : "h2";
  const verifyUrl = absoluteVerifyUrl(data.code);
  return (
    <div className="cert-stage">
      <article className="cert-sheet" aria-label={`${data.recipientName} uchun sertifikat`}>
        <span className="cert-sheet__watermark" aria-hidden>
          B
        </span>
        <div className="cert-sheet__inner">
          <div className="cert-sheet__brand">
            <span className="cert-logo" aria-hidden>
              B
            </span>
            <span className="cert-sheet__brand-name">Bilim</span>
          </div>

          <div className="cert-sheet__body">
            <p className="cert-sheet__kicker">Sertifikat</p>
            <Heading className="cert-sheet__title">Kursni muvaffaqiyatli tamomlaganlik to'g'risida</Heading>
            <p className="cert-sheet__lead">Ushbu sertifikat</p>
            <p className="cert-sheet__name">{data.recipientName}</p>
            <p className="cert-sheet__lead">
              <span className="cert-sheet__course">«{data.courseTitle}»</span> kursining barcha mavzularini o'zlashtirib,
              uni muvaffaqiyatli tamomlagani uchun berildi.
            </p>
          </div>

          <div className="cert-sheet__footer">
            <dl className="cert-sheet__fact">
              <dt>Berilgan sana</dt>
              <dd>
                <time dateTime={data.issuedAt}>{formatIssueDate(data.issuedAt)}</time>
              </dd>
            </dl>
            <span className="cert-seal" aria-hidden>
              <Award />
            </span>
            <dl className="cert-sheet__fact cert-sheet__fact--end">
              <dt>Sertifikat kodi</dt>
              <dd className="cert-mono">{groupCode(data.code)}</dd>
            </dl>
          </div>

          <p className="cert-sheet__verify">
            Haqiqiyligini tekshirish: <span className="cert-mono cert-sheet__url">{verifyUrl}</span>
            <span className="cert-sheet__note">
              Havolani oching yoki kodni kiriting — sertifikat Bilim platformasi ma'lumotlari bilan solishtiriladi.
            </span>
          </p>
        </div>
      </article>
    </div>
  );
}

/** Copy text to the clipboard; falls back to a hidden textarea where the async API is unavailable. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * While mounted: A4 landscape page box, and printing always uses the light palette
 * (the theme attribute is switched for the duration of the print and restored after).
 */
function usePrintSetup(title: string | null) {
  useEffect(() => {
    if (!title) return;
    const prevTitle = document.title;
    // The browser uses the document title as the default PDF file name.
    document.title = `Sertifikat — ${title}`;
    const root = document.documentElement;
    let saved: string | null | undefined;
    const before = () => {
      saved = root.getAttribute("data-theme");
      root.setAttribute("data-theme", "light");
    };
    const after = () => {
      if (saved === undefined) return;
      if (saved === null) root.removeAttribute("data-theme");
      else root.setAttribute("data-theme", saved);
      saved = undefined;
    };
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
      after();
      document.title = prevTitle;
    };
  }, [title]);
}

/* ---------- page ---------- */

type State =
  | { kind: "loading" }
  | { kind: "ready"; certificate: Certificate }
  | { kind: "incomplete"; progress: CertificateProgress }
  | { kind: "notFound" }
  | { kind: "error"; message: string };

export default function CertificatePage() {
  const { courseId = "" } = useParams();
  const validId = /^[1-9]\d{0,9}$/.test(courseId);
  const toast = useToast();
  const [state, setState] = useState<State>(validId ? { kind: "loading" } : { kind: "notFound" });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!validId) {
      setState({ kind: "notFound" });
      return;
    }
    const ctrl = new AbortController();
    setState({ kind: "loading" });
    // POST is idempotent: it returns the existing certificate or issues it on first visit.
    certificatesApi
      .issue(courseId, ctrl.signal)
      .then(({ certificate }) => setState({ kind: "ready", certificate }))
      .catch((err) => {
        if ((err as Error).name === "AbortError") return;
        const progress = notCompletedProgress(err);
        if (progress) setState({ kind: "incomplete", progress });
        else if (err instanceof ApiError && (err.status === 404 || err.status === 400)) setState({ kind: "notFound" });
        else setState({ kind: "error", message: errorMessage(err) });
      });
    return () => ctrl.abort();
  }, [courseId, validId, nonce]);

  const certificate = state.kind === "ready" ? state.certificate : null;
  usePrintSetup(certificate?.course.title ?? null);

  const copyLink = useCallback(async () => {
    if (!certificate) return;
    const ok = await copyText(absoluteVerifyUrl(certificate.code));
    toast(
      ok
        ? { tone: "success", title: "Havola nusxalandi", body: "Uni ish beruvchi yoki do'stlaringizga yuboring." }
        : { tone: "danger", title: "Nusxalab bo'lmadi", body: "Havolani sertifikat ostidan qo'lda nusxalang." },
    );
  }, [certificate, toast]);

  const backTo = validId ? `/courses/${courseId}` : "/courses";

  return (
    <div className="cert-page">
      {/* Page box for printing; rendered only on this page so other pages print normally. */}
      {certificate && <style>{"@page { size: A4 landscape; margin: 0; }"}</style>}

      <div className="cert-toolbar">
        <Link to={backTo} className="muted cert-toolbar__back">
          <ArrowLeft size={16} aria-hidden /> Kursga qaytish
        </Link>
        <div className="cert-toolbar__row">
          <h1 className="cert-toolbar__title">Kurs sertifikati</h1>
          {certificate && (
            <div className="cert-toolbar__actions">
              <Button variant="secondary" icon={<Copy size={16} aria-hidden />} onClick={copyLink}>
                Havolani nusxalash
              </Button>
              <Button icon={<Printer size={16} aria-hidden />} onClick={() => window.print()}>
                Chop etish / PDF
              </Button>
            </div>
          )}
        </div>
      </div>

      {state.kind === "loading" && (
        <div className="cert-stage" aria-busy="true">
          <div className="cert-sheet cert-sheet--skeleton">
            <Skeleton width="30%" height={20} />
            <Skeleton width="55%" height={36} />
            <Skeleton width="40%" height={28} />
            <Skeleton width="70%" height={16} />
          </div>
          <span className="sr-only" role="status">
            Sertifikat yuklanmoqda
          </span>
        </div>
      )}

      {certificate && (
        <>
          <CertificateSheet
            data={{
              code: certificate.code,
              issuedAt: certificate.issuedAt,
              courseTitle: certificate.course.title,
              recipientName: certificate.recipient.displayName,
            }}
          />
          <p className="subtle cert-hint">
            PDF olish uchun «Chop etish / PDF» tugmasini bosing va printer o'rniga «PDF sifatida saqlash»ni tanlang.
          </p>
        </>
      )}

      {state.kind === "incomplete" && <NotCompleted courseId={courseId} progress={state.progress} />}

      {state.kind === "notFound" && (
        <Card>
          <EmptyState
            icon={<BookOpen size={28} />}
            title="Kurs topilmadi"
            action={
              <Link to="/courses" className="c-btn c-btn--primary">
                Kurslarga o'tish
              </Link>
            }
          >
            Bu kurs mavjud emas yoki o'chirilgan.
          </EmptyState>
        </Card>
      )}

      {state.kind === "error" && (
        <div className="cert-error">
          <Alert tone="danger">{state.message}</Alert>
          <Button variant="secondary" icon={<RotateCcw size={16} aria-hidden />} onClick={() => setNonce((n) => n + 1)}>
            Qayta urinish
          </Button>
        </div>
      )}
    </div>
  );
}

function NotCompleted({ courseId, progress }: { courseId: string; progress: CertificateProgress }) {
  const { completedTopics, topicCount } = progress;
  const pct = topicCount > 0 ? Math.floor((completedTopics * 100) / topicCount) : 0;
  const left = Math.max(0, topicCount - completedTopics);
  return (
    <Card className="cert-locked">
      <span className="cert-locked__icon" aria-hidden>
        <Lock size={28} />
      </span>
      <h2 className="cert-locked__title">Sertifikat hali tayyor emas</h2>
      <p className="muted">
        {topicCount === 0
          ? "Bu kursda hali mavzular yo'q."
          : `Sertifikat olish uchun kursning barcha mavzularini yakunlang. Yana ${left} ta mavzu qoldi — siz buni uddalaysiz!`}
      </p>
      {topicCount > 0 && (
        <div className="cert-locked__progress">
          <ProgressBar value={pct} label="Kurs progressi" />
          <span className="tabular muted">
            {completedTopics}/{topicCount} mavzu · {pct}%
          </span>
        </div>
      )}
      <Link to={`/courses/${courseId}`} className="c-btn c-btn--primary">
        <BookOpen size={16} aria-hidden /> Darslarga qaytish
      </Link>
    </Card>
  );
}
