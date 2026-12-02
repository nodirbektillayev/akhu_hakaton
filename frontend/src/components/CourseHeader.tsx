import { Link, NavLink, useLocation } from "react-router-dom";
import { ArrowLeft, Award, MessagesSquare, PlayCircle } from "lucide-react";
import type { CourseCard } from "../api/types";
import { ProgressBar, Skeleton } from "./ui";
import { LiveTab } from "./call/LiveTab";
import "./CourseHeader.css";

/** Shared header for /courses/:id (lessons) and /courses/:id/community. */
export function CourseHeader({ course }: { course: CourseCard | null }) {
  const { pathname } = useLocation();
  const lessonsBase = course ? `/courses/${course.id}` : "";
  // "Darslar" stays active on /courses/:id and /courses/:id/topics/:topicId.
  const lessonsActive =
    Boolean(course) && (pathname.replace(/\/+$/, "") === lessonsBase || pathname.startsWith(`${lessonsBase}/topics/`));
  return (
    <header className="course-header">
      <Link to="/courses" className="muted course-header__back">
        <ArrowLeft size={16} aria-hidden /> Kurslar
      </Link>
      <div className="course-header__row">
        <div className="course-header__main">
          {course ? <h1 className="course-header__title">{course.title}</h1> : <Skeleton width="60%" height={28} />}
          {course?.enrolled && (
            <div className="course-header__meta">
              <ProgressBar value={course.progressPercent} label="Kurs progressi" size="sm" className="course-header__progress" />
              <span className="muted tabular course-header__count">
                {course.completedTopics}/{course.topicCount} dars · {course.progressPercent}%
              </span>
            </div>
          )}
        </div>
        {course && (
          <nav className="c-tabs" aria-label="Kurs bo'limlari">
            <Link
              to={lessonsBase}
              className={lessonsActive ? "c-tab active" : "c-tab"}
              aria-current={lessonsActive ? "page" : undefined}
            >
              <PlayCircle size={16} aria-hidden /> Darslar
            </Link>
            <NavLink to={`/courses/${course.id}/community`} className="c-tab">
              <MessagesSquare size={16} aria-hidden /> Hamjamiyat
            </NavLink>
            <LiveTab courseId={course.id} />
            {course.enrolled && course.progressPercent === 100 && (
              <NavLink to={`/courses/${course.id}/certificate`} className="c-tab">
                <Award size={16} aria-hidden /> Sertifikat
              </NavLink>
            )}
          </nav>
        )}
      </div>
    </header>
  );
}
