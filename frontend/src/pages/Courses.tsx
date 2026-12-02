import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  BookOpen,
  Binary,
  Clock,
  CodeXml,
  Globe,
  GraduationCap,
  Layers,
  PlayCircle,
  Plus,
  RotateCcw,
  Signal,
  Terminal,
  Users,
  type LucideIcon,
} from "lucide-react";
import { api, errorMessage } from "../api/client";
import { useApi } from "../api/useApi";
import type { CourseCard } from "../api/types";
import type { CoursesResponse } from "../api/battle";
import { Alert, Badge, Button, EmptyState, ProgressBar, Skeleton, useToast } from "../components/ui";
import "./Courses.css";

/* ---------- helpers shared with the course page ---------- */
export const LEVEL_LABELS: Record<string, string> = {
  beginner: "Boshlang'ich",
  intermediate: "O'rta",
  advanced: "Yuqori",
};
export const levelLabel = (level: string) => LEVEL_LABELS[level] ?? level;

/** 5400 -> "1 soat 30 daq", 540 -> "9 daq" */
export function formatDuration(totalSeconds: number): string {
  const mins = Math.max(0, Math.round(totalSeconds / 60));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m} daq`;
  return m ? `${h} soat ${m} daq` : `${h} soat`;
}

export function courseIcon(course: Pick<CourseCard, "slug" | "title">): LucideIcon {
  const key = `${course.slug} ${course.title}`.toLowerCase();
  if (/python|terminal|bash|shell/.test(key)) return Terminal;
  if (/web|html|css|frontend|react/.test(key)) return Globe;
  if (/algo|algoritm|data|struct/.test(key)) return Binary;
  if (/js|javascript|type|code|dastur/.test(key)) return CodeXml;
  return BookOpen;
}

const COVER_VARIANTS = 5;
/** Gradient + icon cover; shows the real image on top when it loads. */
export function CourseCover({ course, compact }: { course: CourseCard; compact?: boolean }) {
  const [imgOk, setImgOk] = useState(true);
  const Icon = courseIcon(course);
  return (
    <div
      className={`courses-cover courses-cover--v${course.id % COVER_VARIANTS}${compact ? " courses-cover--compact" : ""}`}
      aria-hidden
    >
      <Icon className="courses-cover__icon" size={compact ? 28 : 44} strokeWidth={1.75} />
      {course.coverUrl && imgOk && (
        <img className="courses-cover__img" src={course.coverUrl} alt="" loading="lazy" onError={() => setImgOk(false)} />
      )}
    </div>
  );
}

/* ---------- cards ---------- */
function EnrolledCard({ course }: { course: CourseCard }) {
  const done = course.progressPercent >= 100;
  return (
    <article className="c-card c-card--interactive courses-mine">
      <CourseCover course={course} compact />
      <div className="courses-mine__body">
        <h3 className="courses-mine__title">
          <Link to={`/courses/${course.id}`} className="courses-stretched">
            {course.title}
          </Link>
        </h3>
        <div className="courses-mine__progress">
          <ProgressBar value={course.progressPercent} size="sm" tone={done ? "success" : "primary"} label={`${course.title} progressi`} />
          <span className="tabular courses-mine__pct">{course.progressPercent}%</span>
        </div>
        <div className="courses-mine__foot">
          <span className="subtle tabular">
            {course.completedTopics}/{course.topicCount} dars
          </span>
          <span className="courses-mine__cta" aria-hidden>
            {done ? "Takrorlash" : "Davom etish"} <ArrowRight size={14} />
          </span>
        </div>
      </div>
    </article>
  );
}

function CatalogCard({ course }: { course: CourseCard }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const enroll = async () => {
    setBusy(true);
    try {
      await api(`/courses/${course.id}/enroll`, { method: "POST" });
      toast({ tone: "success", title: "Kursga yozildingiz!", body: course.title });
      navigate(`/courses/${course.id}`);
    } catch (e) {
      toast({ tone: "danger", title: "Yozilib bo'lmadi", body: errorMessage(e) });
      setBusy(false);
    }
  };

  return (
    <article className="c-card c-card--interactive courses-card">
      <CourseCover course={course} />
      <div className="courses-card__body">
        <div className="courses-card__badges">
          <Badge tone="primary" icon={<Signal size={12} aria-hidden />}>
            {levelLabel(course.level)}
          </Badge>
          {course.enrolled && (
            <Badge tone="success" icon={<GraduationCap size={12} aria-hidden />}>
              Yozilgansiz
            </Badge>
          )}
        </div>
        <h3 className="courses-card__title">
          <Link to={`/courses/${course.id}`} className="courses-stretched">
            {course.title}
          </Link>
        </h3>
        <p className="courses-card__desc">{course.description}</p>
        <ul className="courses-card__meta" aria-label="Kurs ma'lumotlari">
          <li>
            <Layers size={14} aria-hidden />
            <span className="tabular">{course.topicCount}</span> dars
          </li>
          <li>
            <Clock size={14} aria-hidden />
            {formatDuration(course.totalDurationSec)}
          </li>
          <li>
            <Users size={14} aria-hidden />
            <span className="tabular">{course.studentsCount.toLocaleString("uz-UZ")}</span> o'quvchi
          </li>
        </ul>
        {course.enrolled ? (
          <div className="courses-card__progress">
            <ProgressBar value={course.progressPercent} size="sm" label={`${course.title} progressi`} />
            <span className="subtle tabular">{course.progressPercent}%</span>
          </div>
        ) : null}
        <div className="courses-card__actions">
          {course.enrolled ? (
            <Button
              variant="soft"
              block
              icon={<PlayCircle size={16} aria-hidden />}
              onClick={() => navigate(`/courses/${course.id}`)}
              aria-label={`${course.title}: davom etish`}
            >
              Davom etish
            </Button>
          ) : (
            <Button
              block
              loading={busy}
              icon={<Plus size={16} aria-hidden />}
              onClick={enroll}
              aria-label={`${course.title} kursiga yozilish`}
            >
              Yozilish
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}

/* ---------- skeletons ---------- */
function MineSkeleton() {
  return (
    <div className="courses-mine-grid" aria-hidden>
      {[0, 1].map((i) => (
        <div key={i} className="c-card courses-mine">
          <Skeleton width={72} height={72} radius={12} />
          <div className="courses-mine__body">
            <Skeleton width="70%" height={18} />
            <Skeleton height={6} />
            <Skeleton width="40%" height={12} />
          </div>
        </div>
      ))}
    </div>
  );
}

function CatalogSkeleton() {
  return (
    <div className="courses-grid" aria-hidden>
      {[0, 1, 2].map((i) => (
        <div key={i} className="c-card courses-card">
          <Skeleton height={128} radius={0} />
          <div className="courses-card__body">
            <Skeleton width={90} height={22} radius={999} />
            <Skeleton width="80%" height={20} />
            <Skeleton height={14} />
            <Skeleton width="70%" height={14} />
            <Skeleton height={40} radius={12} />
          </div>
        </div>
      ))}
    </div>
  );
}

/* ---------- page ---------- */
export default function CoursesPage() {
  const { data, error, loading, reload } = useApi<CoursesResponse>("/courses");

  return (
    <div className="courses-page">
      <header className="courses-page__head">
        <h1>Kurslar</h1>
        <p className="muted">Video darslarni ko'ring, Battle'da g'olib bo'ling va coin yig'ing.</p>
      </header>

      {error && !data ? (
        <div className="courses-error">
          <Alert tone="danger">{error.message || "Kurslarni yuklab bo'lmadi"}</Alert>
          <Button variant="secondary" icon={<RotateCcw size={16} aria-hidden />} onClick={reload} loading={loading}>
            Qayta urinish
          </Button>
        </div>
      ) : (
        <>
          <section className="courses-section" aria-labelledby="courses-mine-title" aria-busy={loading && !data}>
            <div className="courses-section__head">
              <h2 id="courses-mine-title">Mening kurslarim</h2>
              {data && data.enrolled.length > 0 && (
                <span className="subtle tabular">{data.enrolled.length} ta kurs</span>
              )}
            </div>
            {!data ? (
              <MineSkeleton />
            ) : data.enrolled.length === 0 ? (
              <div className="c-card courses-mine-empty">
                <EmptyState icon={<GraduationCap size={24} />} title="Hali hech bir kursga yozilmagansiz">
                  Quyidagi kurslardan birini tanlang — progressingiz shu yerda ko'rinadi.
                </EmptyState>
              </div>
            ) : (
              <div className="courses-mine-grid">
                {data.enrolled.map((c) => (
                  <EnrolledCard key={c.id} course={c} />
                ))}
              </div>
            )}
          </section>

          <section className="courses-section" aria-labelledby="courses-all-title" aria-busy={loading && !data}>
            <div className="courses-section__head">
              <h2 id="courses-all-title">Barcha kurslar</h2>
              {data && data.all.length > 0 && <span className="subtle tabular">{data.all.length} ta kurs</span>}
            </div>
            {!data ? (
              <CatalogSkeleton />
            ) : data.all.length === 0 ? (
              <div className="c-card">
                <EmptyState icon={<BookOpen size={24} />} title="Kurslar hali qo'shilmagan">
                  Tez orada yangi kurslar paydo bo'ladi.
                </EmptyState>
              </div>
            ) : (
              <div className={data.all.length === 1 ? "courses-grid courses-grid--featured" : "courses-grid"}>
                {data.all.map((c) => (
                  <CatalogCard key={c.id} course={c} />
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
