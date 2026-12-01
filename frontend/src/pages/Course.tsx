import { Fragment, useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Clock,
  Coins,
  Eye,
  Layers,
  ListVideo,
  PlayCircle,
  RotateCcw,
  Signal,
  Swords,
  Users,
} from "lucide-react";
import { api, ApiError, errorMessage } from "../api/client";
import { useApi } from "../api/useApi";
import type { CourseDetail, TopicListItem } from "../api/types";
import { battleApi, detailNumber, mmss, type BattleResult, type TopicDetailV2 } from "../api/battle";
import { CourseHeader } from "../components/CourseHeader";
import { LessonVideo, type VideoProgress } from "../components/YouTubePlayer";
import { Battle } from "../components/Battle";
import { Alert, Badge, Button, Card, EmptyState, Skeleton, useToast } from "../components/ui";
import { CourseCover, formatDuration, levelLabel } from "./Courses";
import "./Course.css";

/** Share of the video (by player time) after which "Videoni ko'rdim" appears. */
const CONFIRM_RATIO = 0.6;

/* ---------- small helpers ---------- */

/** Renders `inline code` spans and paragraph breaks from plain lesson text. */
function RichText({ text }: { text: string }) {
  const paragraphs = text.split(/\n{2,}/).filter((p) => p.trim());
  return (
    <>
      {paragraphs.map((p, i) => (
        <p key={i}>
          {p.split(/(`[^`]+`)/g).map((part, j) =>
            part.startsWith("`") && part.endsWith("`") && part.length > 2 ? (
              <code key={j}>{part.slice(1, -1)}</code>
            ) : (
              <Fragment key={j}>{part}</Fragment>
            ),
          )}
        </p>
      ))}
    </>
  );
}

function ErrorBlock({ message, onRetry, loading }: { message: string; onRetry?: () => void; loading?: boolean }) {
  return (
    <div className="course-error">
      <Alert tone="danger">{message}</Alert>
      {onRetry && (
        <Button variant="secondary" icon={<RotateCcw size={16} aria-hidden />} onClick={onRetry} loading={loading}>
          Qayta urinish
        </Button>
      )}
    </div>
  );
}

/* ---------- Not enrolled: overview ---------- */

function CourseOverview({ course, onEnrolled }: { course: CourseDetail; onEnrolled: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const enroll = async () => {
    setBusy(true);
    try {
      await api(`/courses/${course.id}/enroll`, { method: "POST" });
      toast({ tone: "success", title: "Kursga yozildingiz!", body: "Birinchi darsdan boshlaymiz." });
      onEnrolled();
    } catch (e) {
      toast({ tone: "danger", title: "Yozilib bo'lmadi", body: errorMessage(e) });
      setBusy(false);
    }
  };

  const cta = (
    <Button size="lg" loading={busy} onClick={enroll} icon={<PlayCircle size={18} aria-hidden />}>
      Kursga yozilish
    </Button>
  );

  return (
    <div className="course-overview">
      <Card pad={false} className="course-hero">
        <CourseCover course={course} />
        <div className="course-hero__body">
          <div className="course-hero__badges">
            <Badge tone="primary" icon={<Signal size={12} aria-hidden />}>
              {levelLabel(course.level)}
            </Badge>
            <Badge icon={<Layers size={12} aria-hidden />}>{course.topicCount} dars</Badge>
            <Badge icon={<Clock size={12} aria-hidden />}>{formatDuration(course.totalDurationSec)}</Badge>
            <Badge icon={<Users size={12} aria-hidden />}>{course.studentsCount.toLocaleString("uz-UZ")} o'quvchi</Badge>
          </div>
          <p className="course-hero__desc">{course.description}</p>
          <ol className="course-steps" aria-label="Qanday ishlaydi">
            <li>
              <span className="course-steps__icon" aria-hidden>
                <PlayCircle size={18} />
              </span>
              Video darsni ko'ring
            </li>
            <li>
              <span className="course-steps__icon" aria-hidden>
                <Swords size={18} />
              </span>
              Bot bilan bellashing
            </li>
            <li>
              <span className="course-steps__icon course-steps__icon--coin" aria-hidden>
                <Coins size={18} />
              </span>
              Coin yig'ing
            </li>
          </ol>
          <div className="course-hero__cta">{cta}</div>
        </div>
      </Card>

      <Card>
        <h2 className="course-section-title">
          <ListVideo size={20} aria-hidden /> Kurs dasturi
        </h2>
        {course.topics.length === 0 ? (
          <EmptyState icon={<BookOpen size={24} />} title="Darslar hali qo'shilmagan" />
        ) : (
          <ol className="course-preview">
            {course.topics.map((t, i) => (
              <li key={t.id} className="course-preview__item">
                <span className="course-num" aria-hidden>
                  {i + 1}
                </span>
                <span className="course-preview__title">{t.title}</span>
                <span className="subtle tabular course-preview__dur">
                  <span className="sr-only">Davomiyligi </span>
                  {mmss(t.durationSec)}
                </span>
              </li>
            ))}
          </ol>
        )}
        <div className="course-overview__bottom-cta">{cta}</div>
      </Card>
    </div>
  );
}

/* ---------- Enrolled: lessons sidebar ---------- */

function LessonsSidebar({
  courseId,
  topics,
  currentId,
}: {
  courseId: number;
  topics: TopicListItem[];
  currentId: number | null;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [currentId]);
  const done = topics.filter((t) => t.completed).length;
  const current = topics.findIndex((t) => t.id === currentId);

  return (
    <aside className="course-lessons" data-open={open} aria-label="Darslar">
      <button
        type="button"
        className="course-lessons__toggle"
        aria-expanded={open}
        aria-controls="course-lessons-panel"
        onClick={() => setOpen((o) => !o)}
      >
        <ListVideo size={18} aria-hidden />
        <span className="course-lessons__toggle-text">
          Darslar ro'yxati
          {current >= 0 && (
            <span className="subtle tabular">
              {" "}
              · {current + 1}/{topics.length}
            </span>
          )}
        </span>
        <ChevronDown size={18} aria-hidden className="course-lessons__chevron" />
      </button>
      <div id="course-lessons-panel" className="course-lessons__panel">
        <div className="course-lessons__head">
          <h2>Darslar</h2>
          <span className="subtle tabular">
            {done}/{topics.length} yakunlangan
          </span>
        </div>
        <ol className="course-lessons__list">
          {topics.map((t, i) => {
            const isCurrent = t.id === currentId;
            return (
              <li key={t.id}>
                <Link
                  to={`/courses/${courseId}/topics/${t.id}`}
                  className="course-lesson"
                  aria-current={isCurrent ? "page" : undefined}
                  data-completed={t.completed || undefined}
                >
                  <span className="course-num" aria-hidden>
                    {t.completed ? <CheckCircle2 size={16} /> : i + 1}
                  </span>
                  <span className="course-lesson__title">{t.title}</span>
                  <span className="course-lesson__dur tabular">{mmss(t.durationSec)}</span>
                  {t.completed && <span className="sr-only">(yakunlangan)</span>}
                </Link>
              </li>
            );
          })}
        </ol>
      </div>
    </aside>
  );
}

/* ---------- Enrolled: topic view ---------- */

function TopicSkeleton() {
  return (
    <div className="course-topic" aria-hidden>
      <div className="course-video course-video--skeleton">
        <Skeleton height="100%" radius={0} />
      </div>
      <Skeleton width="30%" height={14} />
      <Skeleton width="70%" height={26} />
      <Card>
        <div style={{ display: "grid", gap: "var(--space-2)" }}>
          <Skeleton width="25%" height={18} />
          <Skeleton height={14} />
          <Skeleton height={14} />
          <Skeleton width="60%" height={14} />
        </div>
      </Card>
    </div>
  );
}

function TopicView({
  courseId,
  topicId,
  topics,
  onCourseChanged,
}: {
  courseId: number;
  topicId: number;
  topics: TopicListItem[];
  onCourseChanged: () => void;
}) {
  const toast = useToast();
  const { data: topic, error, loading, reload } = useApi<TopicDetailV2>(`/courses/${courseId}/topics/${topicId}`);
  const [localWatched, setLocalWatched] = useState(false);
  const [watchedPct, setWatchedPct] = useState(0);
  const [marking, setMarking] = useState(false);
  const [markMsg, setMarkMsg] = useState<{ tone: "warning" | "danger"; text: string } | null>(null);

  const watched = Boolean(topic?.videoWatched) || localWatched;
  const unlocked = watched || Boolean(topic?.battle?.unlocked);
  const durationHint = topic?.durationSec ?? 0;

  const onProgress = useCallback(
    (p: VideoProgress) => {
      const total = p.durationSec || durationHint;
      if (total > 0) setWatchedPct(Math.min(100, Math.floor((p.watchedSeconds / total) * 100)));
    },
    [durationHint],
  );

  const markWatched = useCallback(
    async (auto: boolean) => {
      if (marking) return;
      setMarking(true);
      setMarkMsg(null);
      try {
        await battleApi.markWatched(topicId);
        setLocalWatched(true);
        toast({ tone: "success", title: "Video ko'rildi!", body: "Endi bot bilan bellashishingiz mumkin." });
      } catch (e) {
        if (e instanceof ApiError && e.code === "VIDEO_TOO_EARLY") {
          const left = detailNumber(e, "secondsRemaining");
          setMarkMsg({
            tone: "warning",
            text:
              left !== null
                ? `Video hali to'liq ko'rilmagan — yana taxminan ${mmss(left)} ko'ring, keyin bellashuv ochiladi.`
                : "Video hali to'liq ko'rilmagan. Oxirigacha ko'ring, keyin bellashuv ochiladi.",
          });
        } else if (!auto || !(e instanceof ApiError && e.status === 0)) {
          setMarkMsg({ tone: "danger", text: errorMessage(e) });
        }
      } finally {
        setMarking(false);
      }
    },
    [marking, topicId, toast],
  );

  const onEnded = useCallback(() => {
    if (!watched) void markWatched(true);
  }, [watched, markWatched]);

  const onBattleFinished = useCallback(
    (_result: BattleResult) => {
      reload();
      onCourseChanged();
    },
    [reload, onCourseChanged],
  );

  if (!topic) {
    if (error) {
      const msg =
        error.status === 404 ? "Bu dars topilmadi." : error.status === 403 ? "Darsni ko'rish uchun kursga yoziling." : error.message;
      return <ErrorBlock message={msg} onRetry={error.status === 404 || error.status === 403 ? undefined : reload} loading={loading} />;
    }
    return <TopicSkeleton />;
  }

  const idx = topics.findIndex((t) => t.id === topic.id);
  const n = idx >= 0 ? idx + 1 : topic.position;
  const canConfirm = !watched && watchedPct >= CONFIRM_RATIO * 100;

  return (
    <article className="course-topic" aria-labelledby="course-topic-title">
      <LessonVideo
        videoId={topic.videoId ?? null}
        videoUrl={topic.videoUrl}
        title={topic.title}
        onEnded={onEnded}
        onProgress={onProgress}
      />

      <div className="course-topic__head">
        <div className="course-topic__heading">
          <p className="course-topic__kicker tabular">
            Dars {n} / {topics.length}
            <span aria-hidden> · </span>
            <Clock size={13} aria-hidden /> {mmss(topic.durationSec)}
          </p>
          <h2 id="course-topic-title" className="course-topic__title">
            {topic.title}
          </h2>
        </div>
        <div className="course-topic__status">
          {topic.completed && (
            <Badge tone="success" icon={<CheckCircle2 size={12} aria-hidden />}>
              Yakunlangan
            </Badge>
          )}
          {watched ? (
            <Badge tone="primary" icon={<Eye size={12} aria-hidden />}>
              Video ko'rildi
            </Badge>
          ) : (
            watchedPct > 0 && (
              <Badge icon={<Eye size={12} aria-hidden />}>
                <span className="tabular">Ko'rildi: {watchedPct}%</span>
              </Badge>
            )
          )}
          {canConfirm && (
            <Button size="sm" variant="soft" loading={marking} onClick={() => markWatched(false)} icon={<CheckCircle2 size={14} aria-hidden />}>
              Videoni ko'rdim
            </Button>
          )}
        </div>
      </div>

      <div aria-live="polite">{markMsg && <Alert tone={markMsg.tone}>{markMsg.text}</Alert>}</div>

      <Card as="section" aria-labelledby="course-about-title" className="course-about">
        <h3 id="course-about-title" className="course-section-title">
          <BookOpen size={18} aria-hidden /> Dars haqida
        </h3>
        <div className="course-about__text">
          {topic.summary ? <RichText text={topic.summary} /> : <p className="muted">Bu dars uchun tavsif yo'q.</p>}
        </div>
      </Card>

      <nav className="course-pager" aria-label="Darslar bo'ylab">
        {topic.prevTopicId ? (
          <Link className="c-btn c-btn--secondary course-pager__btn" to={`/courses/${courseId}/topics/${topic.prevTopicId}`}>
            <ArrowLeft size={16} aria-hidden /> Oldingi dars
          </Link>
        ) : (
          <span />
        )}
        {topic.nextTopicId ? (
          <Link className="c-btn c-btn--primary course-pager__btn" to={`/courses/${courseId}/topics/${topic.nextTopicId}`}>
            Keyingi dars <ArrowRight size={16} aria-hidden />
          </Link>
        ) : (
          <span />
        )}
      </nav>

      <Battle
        key={topic.id}
        topicId={topic.id}
        unlocked={unlocked}
        info={topic.battle ?? { unlocked, wins: 0, bestOutcome: null }}
        topicCompleted={topic.completed}
        nextTopicHref={topic.nextTopicId ? `/courses/${courseId}/topics/${topic.nextTopicId}` : null}
        onFinished={onBattleFinished}
      />
    </article>
  );
}

function CourseLearn({
  course,
  topicId,
  onCourseChanged,
}: {
  course: CourseDetail;
  topicId: number | null;
  onCourseChanged: () => void;
}) {
  if (course.topics.length === 0) {
    return (
      <Card>
        <EmptyState icon={<ListVideo size={24} />} title="Darslar hali qo'shilmagan">
          Bu kurs uchun video darslar tez orada qo'shiladi.
        </EmptyState>
      </Card>
    );
  }
  if (topicId === null) {
    const next = course.topics.find((t) => !t.completed) ?? course.topics[0];
    return <Navigate to={`/courses/${course.id}/topics/${next.id}`} replace />;
  }
  return (
    <div className="course-layout">
      <LessonsSidebar courseId={course.id} topics={course.topics} currentId={topicId} />
      <div className="course-main">
        <TopicView
          key={topicId}
          courseId={course.id}
          topicId={topicId}
          topics={course.topics}
          onCourseChanged={onCourseChanged}
        />
      </div>
    </div>
  );
}

function CourseSkeleton() {
  return (
    <div className="course-layout" aria-hidden>
      <div className="course-lessons course-lessons--skeleton">
        <div className="c-card" style={{ padding: "var(--space-4)", display: "grid", gap: "var(--space-3)" }}>
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} height={36} />
          ))}
        </div>
      </div>
      <div className="course-main">
        <TopicSkeleton />
      </div>
    </div>
  );
}

/* ---------- Page ---------- */

export default function CoursePage() {
  const params = useParams();
  const courseId = Number(params.courseId);
  const topicId = params.topicId ? Number(params.topicId) : null;
  const valid = Number.isInteger(courseId) && courseId > 0 && (topicId === null || (Number.isInteger(topicId) && topicId > 0));
  const { data, error, loading, reload } = useApi<CourseDetail>(valid ? `/courses/${courseId}` : null);
  // useApi keeps old data while a new course loads: ignore it if it belongs to another course.
  const course = data && data.id === courseId ? data : null;

  let body: ReactNode;
  if (!valid || (error && !course && error.status === 404)) {
    body = (
      <Card>
        <EmptyState
          icon={<BookOpen size={24} />}
          title="Kurs topilmadi"
          action={
            <Link className="c-btn c-btn--secondary" to="/courses">
              <ArrowLeft size={16} aria-hidden /> Kurslarga qaytish
            </Link>
          }
        >
          Havola noto'g'ri yoki kurs o'chirilgan bo'lishi mumkin.
        </EmptyState>
      </Card>
    );
  } else if (error && !course) {
    body = <ErrorBlock message={error.message || "Kursni yuklab bo'lmadi"} onRetry={reload} loading={loading} />;
  } else if (!course) {
    body = <CourseSkeleton />;
  } else if (!course.enrolled) {
    body = <CourseOverview course={course} onEnrolled={reload} />;
  } else {
    body = <CourseLearn course={course} topicId={topicId} onCourseChanged={reload} />;
  }

  return (
    <div className="course-page">
      <CourseHeader course={valid ? course : null} />
      {body}
    </div>
  );
}
