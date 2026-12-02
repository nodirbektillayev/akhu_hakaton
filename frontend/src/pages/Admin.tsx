import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, Route, Routes, useNavigate, useParams } from "react-router-dom";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Coins,
  Download,
  ExternalLink,
  Eye,
  GraduationCap,
  ListVideo,
  Pencil,
  Plus,
  RotateCcw,
  ShieldAlert,
  Swords,
  Trash2,
  UserCheck,
  Users,
  Video,
} from "lucide-react";
import { ApiError, errorMessage } from "../api/client";
import { useApi } from "../api/useApi";
import {
  adminApi,
  formatClock,
  parseDuration,
  type AdminCourse,
  type AdminStats,
  type AdminTopic,
  type CourseInput,
  type CourseLevel,
  type PlaylistPreview,
  type TopicInput,
} from "../api/admin";
import { Alert, Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Skeleton, StatTile, Textarea, useToast } from "../components/ui";
import { useAuth } from "../state/auth";
import { LEVEL_LABELS, formatDuration, levelLabel } from "./Courses";
import "./admin.css";

/* ---------------- helpers ---------------- */
const num = (n: number) => n.toLocaleString("uz-UZ");

/** Error text incl. the first field-level validation message from the API. */
function apiErrorText(e: unknown): string {
  if (e instanceof ApiError && Array.isArray(e.details)) {
    const first = (e.details as Array<{ message?: string }>).find((d) => d?.message)?.message;
    if (first) return `${e.message}: ${first}`;
  }
  return errorMessage(e);
}

const isForbidden = (e: ApiError | null) => e?.status === 403;

function NoAccess() {
  return (
    <div className="admin-page">
      <Card>
        <EmptyState
          icon={<ShieldAlert size={24} />}
          title="Ruxsat yo'q"
          action={
            <Link to="/" className="c-btn c-btn--secondary">
              Bosh sahifaga qaytish
            </Link>
          }
        >
          Bu bo'lim faqat administratorlar uchun. Agar admin bo'lishingiz kerak bo'lsa, loyiha egasiga murojaat qiling.
        </EmptyState>
      </Card>
    </div>
  );
}

function LoadError({ message, onRetry, loading }: { message: string; onRetry: () => void; loading: boolean }) {
  return (
    <div className="admin-error">
      <Alert tone="danger">{message}</Alert>
      <Button variant="secondary" icon={<RotateCcw size={16} aria-hidden />} onClick={onRetry} loading={loading}>
        Qayta urinish
      </Button>
    </div>
  );
}

/* ---------------- page ---------------- */
export default function AdminPage() {
  const { user } = useAuth();
  if (user?.role !== "admin") return <NoAccess />;
  return (
    <Routes>
      <Route index element={<AdminHome />} />
      <Route path=":courseId" element={<CourseEditor />} />
      <Route path="*" element={<Navigate to="/admin" replace />} />
    </Routes>
  );
}

/* ================= Home: stats + courses ================= */
function AdminHome() {
  const stats = useApi<{ stats: AdminStats }>("/admin/stats");
  const courses = useApi<{ courses: AdminCourse[] }>("/admin/courses");
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const toast = useToast();

  if (isForbidden(stats.error) || isForbidden(courses.error)) return <NoAccess />;

  const create = async (values: CourseInput) => {
    const { course } = await adminApi.createCourse(values);
    toast({ tone: "success", title: "Kurs yaratildi", body: "Endi unga mavzular qo'shing." });
    navigate(`/admin/${course.id}`);
  };

  return (
    <div className="admin-page">
      <header className="admin-head">
        <div>
          <h1>Admin panel</h1>
          <p className="muted">Kurslar, mavzular va platforma statistikasi.</p>
        </div>
      </header>

      <section className="admin-section" aria-labelledby="admin-stats-title">
        <h2 id="admin-stats-title" className="admin-section__title">
          Statistika
        </h2>
        {stats.error && !stats.data ? (
          <LoadError message={stats.error.message} onRetry={stats.reload} loading={stats.loading} />
        ) : (
          <StatsGrid stats={stats.data?.stats ?? null} />
        )}
      </section>

      <section className="admin-section" aria-labelledby="admin-courses-title">
        <div className="admin-section__head">
          <h2 id="admin-courses-title" className="admin-section__title">
            Kurslar
          </h2>
          {!creating && (
            <Button icon={<Plus size={16} aria-hidden />} onClick={() => setCreating(true)}>
              Yangi kurs
            </Button>
          )}
        </div>

        {creating && (
          <Card>
            <h3 className="admin-card-title">Yangi kurs</h3>
            <CourseForm submitLabel="Kursni yaratish" onSubmit={create} onCancel={() => setCreating(false)} />
          </Card>
        )}

        {courses.error && !courses.data ? (
          <LoadError message={courses.error.message} onRetry={courses.reload} loading={courses.loading} />
        ) : !courses.data ? (
          <div className="admin-list" aria-hidden>
            {[0, 1, 2].map((i) => (
              <div key={i} className="c-card admin-course">
                <Skeleton width={96} height={54} radius={12} />
                <div className="admin-course__body">
                  <Skeleton width="60%" height={18} />
                  <Skeleton width="40%" height={14} />
                </div>
              </div>
            ))}
          </div>
        ) : courses.data.courses.length === 0 ? (
          <Card>
            <EmptyState icon={<BookOpen size={24} />} title="Hali kurs yo'q">
              "Yangi kurs" tugmasi bilan birinchi kursni yarating.
            </EmptyState>
          </Card>
        ) : (
          <CourseList
            courses={courses.data.courses}
            onChange={(next) => {
              courses.setData(() => ({ courses: next }));
              stats.reload();
            }}
          />
        )}
      </section>
    </div>
  );
}

function StatsGrid({ stats }: { stats: AdminStats | null }) {
  if (!stats) {
    return (
      <div className="admin-stats" aria-hidden>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="c-card c-card--pad">
            <Skeleton width="50%" height={14} />
            <Skeleton width="30%" height={28} />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="admin-stats">
      <StatTile icon={<Users size={20} />} label="Foydalanuvchilar" value={num(stats.users)} meta={`Bugun +${num(stats.newUsersToday)}`} />
      <StatTile icon={<UserCheck size={20} />} label="Bugun faol" value={num(stats.activeToday)} tone="streak" />
      <StatTile icon={<GraduationCap size={20} />} label="Kursga yozilishlar" value={num(stats.enrollments)} />
      <StatTile icon={<Swords size={20} />} label="Bugungi battle'lar" value={num(stats.battlesToday)} tone="streak" />
      <StatTile
        icon={<Coins size={20} />}
        label="Berilgan coinlar"
        value={num(stats.coinsIssued)}
        meta={`Bugun +${num(stats.coinsIssuedToday)}`}
        tone="coin"
      />
      <StatTile
        icon={<BookOpen size={20} />}
        label="Kurslar"
        value={num(stats.courses)}
        meta={`${num(stats.publishedCourses)} ta nashrda · ${num(stats.topics)} ta mavzu`}
      />
    </div>
  );
}

function CourseCover({ course }: { course: Pick<AdminCourse, "coverUrl"> }) {
  const [ok, setOk] = useState(true);
  return (
    <div className="admin-cover" aria-hidden>
      <BookOpen size={22} />
      {course.coverUrl && ok && <img src={course.coverUrl} alt="" loading="lazy" onError={() => setOk(false)} />}
    </div>
  );
}

function PublishSwitch({
  checked,
  busy,
  onChange,
  label,
}: {
  checked: boolean;
  busy?: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <label className="admin-switch">
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={busy}
        aria-label={label}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="admin-switch__track" aria-hidden>
        <span className="admin-switch__thumb" />
      </span>
      <span className="admin-switch__text">{checked ? "Nashrda" : "Qoralama"}</span>
    </label>
  );
}

function CourseList({ courses, onChange }: { courses: AdminCourse[]; onChange: (next: AdminCourse[]) => void }) {
  const toast = useToast();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [toDelete, setToDelete] = useState<AdminCourse | null>(null);

  const togglePublished = async (c: AdminCourse, published: boolean) => {
    setBusyId(c.id);
    try {
      const { course } = await adminApi.updateCourse(c.id, { published });
      onChange(courses.map((x) => (x.id === c.id ? course : x)));
      toast({ tone: "success", title: published ? "Kurs nashr qilindi" : "Kurs nashrdan olindi", body: c.title });
    } catch (e) {
      toast({ tone: "danger", title: "Saqlab bo'lmadi", body: apiErrorText(e) });
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async () => {
    const c = toDelete;
    setToDelete(null);
    if (!c) return;
    setBusyId(c.id);
    try {
      await adminApi.deleteCourse(c.id);
      onChange(courses.filter((x) => x.id !== c.id));
      toast({ tone: "success", title: "Kurs o'chirildi", body: c.title });
    } catch (e) {
      toast({ tone: "danger", title: "O'chirib bo'lmadi", body: apiErrorText(e) });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <ul className="admin-list" aria-label="Kurslar ro'yxati">
        {courses.map((c) => (
          <li key={c.id} className="c-card admin-course">
            <CourseCover course={c} />
            <div className="admin-course__body">
              <h3 className="admin-course__title">
                <Link to={`/admin/${c.id}`}>{c.title}</Link>
              </h3>
              <ul className="admin-meta" aria-label="Kurs ma'lumotlari">
                <li>
                  <Badge tone="primary">{levelLabel(c.level)}</Badge>
                </li>
                <li>
                  <Video size={14} aria-hidden /> <span className="tabular">{c.topicCount}</span> mavzu
                </li>
                <li>
                  <Users size={14} aria-hidden /> <span className="tabular">{num(c.enrolledCount)}</span> o'quvchi
                </li>
                {c.totalDurationSec > 0 && <li>{formatDuration(c.totalDurationSec)}</li>}
              </ul>
            </div>
            <div className="admin-course__actions">
              <PublishSwitch
                checked={c.published}
                busy={busyId === c.id}
                label={`${c.title}: nashr qilingan`}
                onChange={(next) => togglePublished(c, next)}
              />
              <Link to={`/admin/${c.id}`} className="c-btn c-btn--secondary c-btn--sm" aria-label={`${c.title}: tahrirlash`}>
                <Pencil size={14} aria-hidden /> Tahrirlash
              </Link>
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                aria-label={`${c.title}: o'chirish`}
                title="O'chirish"
                disabled={busyId === c.id}
                onClick={() => setToDelete(c)}
              >
                <Trash2 size={16} />
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={toDelete !== null}
        title="Kursni o'chirasizmi?"
        confirmLabel="O'chirish"
        danger
        onConfirm={confirmDelete}
        onClose={() => setToDelete(null)}
      >
        "{toDelete?.title}" kursi, uning mavzulari va chat kanallari butunlay o'chiriladi. O'quvchilari bor kursni o'chirib
        bo'lmaydi — uni nashrdan oling.
      </ConfirmDialog>
    </>
  );
}

/* ---------------- course form (create + edit) ---------------- */
function CourseForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: AdminCourse;
  submitLabel: string;
  onSubmit: (values: CourseInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const [values, setValues] = useState<CourseInput>(() => ({
    title: initial?.title ?? "",
    description: initial?.description ?? "",
    level: (initial?.level as CourseLevel) ?? "beginner",
    coverUrl: initial?.coverUrl ?? "",
    published: initial?.published ?? false,
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const levelId = useId();
  const set = <K extends keyof CourseInput>(k: K, v: CourseInput[K]) => setValues((s) => ({ ...s, [k]: v }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!values.title.trim()) {
      setError("Kurs nomini kiriting");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit({ ...values, title: values.title.trim(), coverUrl: values.coverUrl.trim() });
    } catch (err) {
      setError(apiErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="admin-form" onSubmit={submit} noValidate>
      {error && <Alert tone="danger">{error}</Alert>}
      <Field label="Kurs nomi">
        {(p) => <Input {...p} value={values.title} maxLength={160} required onChange={(e) => set("title", e.target.value)} />}
      </Field>
      <Field label="Tavsif" hint="Katalogdagi kartada ko'rinadi">
        {(p) => (
          <Textarea {...p} rows={3} value={values.description} maxLength={4000} onChange={(e) => set("description", e.target.value)} />
        )}
      </Field>
      <div className="admin-form__row">
        <div className="c-field">
          <label className="c-field__label" htmlFor={levelId}>
            Daraja
          </label>
          <select
            id={levelId}
            className="c-input"
            value={values.level}
            onChange={(e) => set("level", e.target.value as CourseLevel)}
          >
            {Object.entries(LEVEL_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <Field label="Muqova rasmi (ixtiyoriy)" hint="https://… havola. Bo'sh qolsa, birinchi videodan olinadi">
          {(p) => (
            <Input {...p} inputMode="url" value={values.coverUrl} maxLength={500} placeholder="https://" onChange={(e) => set("coverUrl", e.target.value)} />
          )}
        </Field>
      </div>
      <label className="admin-check">
        <input type="checkbox" checked={values.published} onChange={(e) => set("published", e.target.checked)} />
        <span>Nashr qilingan (katalogda ko'rinadi)</span>
      </label>
      <div className="admin-form__actions">
        {onCancel && (
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            Bekor qilish
          </Button>
        )}
        <Button type="submit" loading={busy}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

/* ================= Course editor ================= */
function CourseEditor() {
  const { courseId: raw } = useParams();
  const courseId = Number(raw);
  const valid = Number.isInteger(courseId) && courseId > 0;
  const course = useApi<{ course: AdminCourse }>(valid ? `/admin/courses/${courseId}` : null);
  const topics = useApi<{ topics: AdminTopic[] }>(valid ? `/admin/courses/${courseId}/topics` : null);
  const toast = useToast();

  if (!valid) return <Navigate to="/admin" replace />;
  if (isForbidden(course.error) || isForbidden(topics.error)) return <NoAccess />;

  const back = (
    <Link to="/admin" className="admin-back">
      <ArrowLeft size={16} aria-hidden /> Kurslarga qaytish
    </Link>
  );

  if (course.error && !course.data) {
    return (
      <div className="admin-page">
        {back}
        <LoadError
          message={course.error.status === 404 ? "Kurs topilmadi" : course.error.message}
          onRetry={course.reload}
          loading={course.loading}
        />
      </div>
    );
  }

  const c = course.data?.course;
  const refreshAll = () => {
    topics.reload();
    course.reload();
  };

  return (
    <div className="admin-page">
      {back}
      <header className="admin-head">
        <div>
          <h1>{c ? c.title : <Skeleton width={240} height={30} />}</h1>
          {c && (
            <p className="muted">
              {c.published ? "Nashr qilingan" : "Qoralama — katalogda ko'rinmaydi"} · {c.enrolledCount} o'quvchi
            </p>
          )}
        </div>
        {c && (
          <Link to={`/courses/${c.id}`} className="c-btn c-btn--secondary c-btn--sm">
            <Eye size={14} aria-hidden /> O'quvchi ko'rinishi
          </Link>
        )}
      </header>

      <Card>
        <h2 className="admin-card-title">Kurs ma'lumotlari</h2>
        {c ? (
          <CourseForm
            key={c.id}
            initial={c}
            submitLabel="Saqlash"
            onSubmit={async (values) => {
              const { course: updated } = await adminApi.updateCourse(c.id, values);
              course.setData(() => ({ course: updated }));
              toast({ tone: "success", title: "Saqlandi" });
            }}
          />
        ) : (
          <Skeleton height={200} />
        )}
      </Card>

      <TopicsEditor
        courseId={courseId}
        topics={topics.data?.topics ?? null}
        error={topics.error && !topics.data ? topics.error.message : null}
        onRetry={topics.reload}
        setTopics={(next) => topics.setData(() => ({ topics: next }))}
        onChanged={course.reload}
      />

      <PlaylistImport courseId={courseId} onImported={refreshAll} />
    </div>
  );
}

/* ---------------- topics ---------------- */
function TopicsEditor({
  courseId,
  topics,
  error,
  onRetry,
  setTopics,
  onChanged,
}: {
  courseId: number;
  topics: AdminTopic[] | null;
  error: string | null;
  onRetry: () => void;
  setTopics: (next: AdminTopic[]) => void;
  /** Course counters (topic count / duration / cover) may have changed. */
  onChanged: () => void;
}) {
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [toDelete, setToDelete] = useState<AdminTopic | null>(null);
  const [busy, setBusy] = useState(false);

  const move = async (index: number, dir: -1 | 1) => {
    if (!topics) return;
    const target = index + dir;
    if (target < 0 || target >= topics.length) return;
    const prev = topics;
    const next = [...topics];
    [next[index], next[target]] = [next[target], next[index]];
    setTopics(next.map((t, i) => ({ ...t, position: i + 1 })));
    setBusy(true);
    try {
      const res = await adminApi.reorderTopics(courseId, next.map((t) => t.id));
      setTopics(res.topics);
    } catch (e) {
      setTopics(prev);
      toast({ tone: "danger", title: "Tartibni saqlab bo'lmadi", body: apiErrorText(e) });
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    const t = toDelete;
    setToDelete(null);
    if (!t || !topics) return;
    setBusy(true);
    try {
      await adminApi.deleteTopic(t.id);
      setTopics(topics.filter((x) => x.id !== t.id));
      onChanged();
      toast({ tone: "success", title: "Mavzu o'chirildi", body: t.title });
    } catch (e) {
      toast({ tone: "danger", title: "O'chirib bo'lmadi", body: apiErrorText(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <div className="admin-card-head">
        <h2 className="admin-card-title">
          Mavzular{topics ? <span className="subtle tabular"> ({topics.length})</span> : null}
        </h2>
        {!adding && (
          <Button size="sm" icon={<Plus size={14} aria-hidden />} onClick={() => setAdding(true)}>
            Mavzu qo'shish
          </Button>
        )}
      </div>

      {adding && (
        <div className="admin-inset">
          <TopicForm
            submitLabel="Qo'shish"
            onCancel={() => setAdding(false)}
            onSubmit={async (values) => {
              const { topic } = await adminApi.createTopic(courseId, values);
              setTopics([...(topics ?? []), topic]);
              setAdding(false);
              onChanged();
              toast({ tone: "success", title: "Mavzu qo'shildi", body: topic.title });
            }}
          />
        </div>
      )}

      {error ? (
        <LoadError message={error} onRetry={onRetry} loading={false} />
      ) : !topics ? (
        <div className="admin-topics" aria-hidden>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={56} radius={12} />
          ))}
        </div>
      ) : topics.length === 0 ? (
        <EmptyState icon={<ListVideo size={24} />} title="Hali mavzu yo'q">
          Mavzuni qo'lda qo'shing yoki quyida YouTube playlist'dan import qiling.
        </EmptyState>
      ) : (
        <ol className="admin-topics" aria-label="Mavzular tartibi" aria-busy={busy}>
          {topics.map((t, i) => (
            <li key={t.id} className="admin-topic">
              {editingId === t.id ? (
                <TopicForm
                  initial={t}
                  submitLabel="Saqlash"
                  onCancel={() => setEditingId(null)}
                  onSubmit={async (values) => {
                    const { topic } = await adminApi.updateTopic(t.id, values);
                    setTopics(topics.map((x) => (x.id === t.id ? topic : x)));
                    setEditingId(null);
                    onChanged();
                    toast({ tone: "success", title: "Mavzu saqlandi" });
                  }}
                />
              ) : (
                <div className="admin-topic__row">
                  <span className="admin-topic__num tabular" aria-hidden>
                    {i + 1}
                  </span>
                  <div className="admin-topic__body">
                    <span className="admin-topic__title">{t.title}</span>
                    <span className="admin-topic__meta subtle">
                      <span className="tabular">{formatClock(t.durationSec)}</span>
                      {t.videoId && (
                        <a href={t.videoUrl} target="_blank" rel="noreferrer noopener" aria-label={`${t.title}: YouTube'da ochish`}>
                          YouTube <ExternalLink size={12} aria-hidden />
                        </a>
                      )}
                    </span>
                  </div>
                  <div className="admin-topic__actions">
                    <Button
                      variant="ghost"
                      size="sm"
                      iconOnly
                      aria-label={`${t.title}: yuqoriga`}
                      title="Yuqoriga"
                      disabled={busy || i === 0}
                      onClick={() => move(i, -1)}
                    >
                      <ArrowUp size={16} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      iconOnly
                      aria-label={`${t.title}: pastga`}
                      title="Pastga"
                      disabled={busy || i === topics.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown size={16} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      iconOnly
                      aria-label={`${t.title}: tahrirlash`}
                      title="Tahrirlash"
                      disabled={busy}
                      onClick={() => setEditingId(t.id)}
                    >
                      <Pencil size={16} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      iconOnly
                      aria-label={`${t.title}: o'chirish`}
                      title="O'chirish"
                      disabled={busy}
                      onClick={() => setToDelete(t)}
                    >
                      <Trash2 size={16} />
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}

      <ConfirmDialog
        open={toDelete !== null}
        title="Mavzuni o'chirasizmi?"
        confirmLabel="O'chirish"
        danger
        onConfirm={confirmDelete}
        onClose={() => setToDelete(null)}
      >
        "{toDelete?.title}" mavzusi o'chiriladi. O'quvchilar natijasi bor mavzuni o'chirib bo'lmaydi.
      </ConfirmDialog>
    </Card>
  );
}

function TopicForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: AdminTopic;
  submitLabel: string;
  onSubmit: (values: TopicInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [youtubeUrl, setYoutubeUrl] = useState(initial?.videoUrl ?? "");
  const [duration, setDuration] = useState(initial ? formatClock(initial.durationSec) : "");
  const [summary, setSummary] = useState(initial?.summary ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const durationSec = parseDuration(duration);
  const durationError = durationSec === null ? "Format: 12:34 yoki 1:02:03" : undefined;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return setError("Mavzu nomini kiriting");
    if (!youtubeUrl.trim()) return setError("YouTube havolasini kiriting");
    if (durationSec === null) return setError(durationError!);
    setBusy(true);
    setError(null);
    try {
      await onSubmit({ title: title.trim(), youtubeUrl: youtubeUrl.trim(), summary: summary.trim(), durationSec });
    } catch (err) {
      setError(apiErrorText(err));
      setBusy(false);
    }
  };

  return (
    <form className="admin-form" onSubmit={submit} noValidate>
      {error && <Alert tone="danger">{error}</Alert>}
      <Field label="Mavzu nomi">
        {(p) => <Input {...p} value={title} maxLength={160} required onChange={(e) => setTitle(e.target.value)} />}
      </Field>
      <div className="admin-form__row">
        <Field label="YouTube havolasi" hint="watch?v=…, youtu.be/… yoki video ID">
          {(p) => (
            <Input
              {...p}
              inputMode="url"
              value={youtubeUrl}
              placeholder="https://www.youtube.com/watch?v=…"
              required
              onChange={(e) => setYoutubeUrl(e.target.value)}
            />
          )}
        </Field>
        <Field label="Davomiyligi" hint="daq:son, masalan 12:34" error={durationError}>
          {(p) => <Input {...p} value={duration} placeholder="12:34" inputMode="numeric" onChange={(e) => setDuration(e.target.value)} />}
        </Field>
      </div>
      <Field label="Qisqacha mazmun" hint="Video ostida ko'rinadi va AI test savollari shundan tuziladi">
        {(p) => <Textarea {...p} rows={4} value={summary} maxLength={5000} onChange={(e) => setSummary(e.target.value)} />}
      </Field>
      <div className="admin-form__actions">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          Bekor qilish
        </Button>
        <Button type="submit" loading={busy}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

/* ---------------- YouTube playlist import ---------------- */
function PlaylistImport({ courseId, onImported }: { courseId: number; onImported: () => void }) {
  const toast = useToast();
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PlaylistPreview | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const allRef = useRef<HTMLInputElement>(null);

  const total = preview?.items.length ?? 0;
  const count = selected.size;
  useEffect(() => {
    if (allRef.current) allRef.current.indeterminate = count > 0 && count < total;
  }, [count, total]);

  const load = async (e: FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return setError("Playlist havolasini kiriting");
    setLoading(true);
    setError(null);
    setPreview(null);
    try {
      const { playlist } = await adminApi.previewPlaylist(courseId, url.trim());
      setPreview(playlist);
      setSelected(new Set(playlist.items.filter((it) => !it.alreadyInCourse).map((it) => it.videoId)));
    } catch (err) {
      setError(apiErrorText(err));
    } finally {
      setLoading(false);
    }
  };

  const toggle = (videoId: string, on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      if (on) next.add(videoId);
      else next.delete(videoId);
      return next;
    });

  const doImport = async () => {
    if (!preview || count === 0) return;
    setImporting(true);
    try {
      const items = preview.items
        .filter((it) => selected.has(it.videoId))
        .map(({ videoId, title, durationSec }) => ({ videoId, title: title.slice(0, 160), durationSec }));
      const res = await adminApi.bulkCreateTopics(courseId, items);
      toast({
        tone: "success",
        title: `${res.created.length} ta mavzu qo'shildi`,
        body: res.skipped.length ? `${res.skipped.length} ta video kursda allaqachon bor edi` : undefined,
      });
      setPreview(null);
      setSelected(new Set());
      setUrl("");
      onImported();
    } catch (err) {
      toast({ tone: "danger", title: "Import qilib bo'lmadi", body: apiErrorText(err) });
    } finally {
      setImporting(false);
    }
  };

  return (
    <Card>
      <h2 className="admin-card-title">
        <ListVideo size={18} aria-hidden /> YouTube playlist'dan import
      </h2>
      <p className="muted admin-note">
        Playlist havolasini qo'ying, videolar ro'yxatini ko'ring va keraklilarini tanlang. Kursda bor videolar qayta
        qo'shilmaydi. Mavzu mazmunini keyin tahrirlab to'ldirishni unutmang.
      </p>
      <form className="admin-import__form" onSubmit={load} noValidate>
        <Field label="Playlist havolasi">
          {(p) => (
            <Input
              {...p}
              inputMode="url"
              value={url}
              placeholder="https://www.youtube.com/playlist?list=PL…"
              onChange={(e) => setUrl(e.target.value)}
            />
          )}
        </Field>
        <Button type="submit" variant="secondary" loading={loading} icon={<Eye size={16} aria-hidden />}>
          Ko'rish
        </Button>
      </form>
      {error && <Alert tone="danger">{error}</Alert>}

      {preview && (
        <div className="admin-import__preview">
          <div className="admin-import__head">
            <label className="admin-check">
              <input
                ref={allRef}
                type="checkbox"
                checked={count === total && total > 0}
                onChange={(e) => setSelected(e.target.checked ? new Set(preview.items.map((it) => it.videoId)) : new Set())}
              />
              <span>
                {preview.title ? <strong>{preview.title}</strong> : "Playlist"} ·{" "}
                <span className="tabular">
                  {count}/{total}
                </span>{" "}
                tanlandi
              </span>
            </label>
          </div>
          <ul className="admin-import__list" aria-label="Playlist videolari">
            {preview.items.map((it, i) => (
              <li key={it.videoId}>
                <label className="admin-import__item">
                  <input
                    type="checkbox"
                    checked={selected.has(it.videoId)}
                    onChange={(e) => toggle(it.videoId, e.target.checked)}
                  />
                  <span className="admin-import__num tabular subtle">{i + 1}</span>
                  <img
                    className="admin-import__thumb"
                    src={`https://i.ytimg.com/vi/${it.videoId}/mqdefault.jpg`}
                    alt=""
                    loading="lazy"
                  />
                  <span className="admin-import__title">{it.title}</span>
                  <span className="admin-import__aside">
                    {it.alreadyInCourse && <Badge tone="warning">Kursda bor</Badge>}
                    <span className="tabular subtle">{it.durationSec ? formatClock(it.durationSec) : "—"}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="admin-form__actions">
            <Button variant="secondary" onClick={() => setPreview(null)} disabled={importing}>
              Bekor qilish
            </Button>
            <Button icon={<Download size={16} aria-hidden />} loading={importing} disabled={count === 0} onClick={doImport}>
              Import qilish ({count})
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
