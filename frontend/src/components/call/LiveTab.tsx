import { NavLink } from "react-router-dom";
import { Radio } from "lucide-react";
import { useLiveCount } from "../../api/calls";
import "./call.css";

/** "Jonli xona" course tab with a live participant badge ("3 kishi jonli"). */
export function LiveTab({ courseId }: { courseId: number }) {
  const count = useLiveCount(courseId);
  const live = count !== null && count > 0;
  return (
    <NavLink
      to={`/courses/${courseId}/live`}
      className="c-tab live-tab"
      aria-label={live ? `Jonli xona, ${count} kishi jonli` : "Jonli xona"}
    >
      <Radio size={16} aria-hidden /> <span className="live-tab__label">
        Jonli<span className="live-tab__long"> xona</span>
      </span>
      {live && (
        <span className="live-badge" aria-hidden>
          <span className="live-badge__dot" />
          <span className="tabular">{count}</span>
          <span className="live-badge__text"> kishi jonli</span>
        </span>
      )}
    </NavLink>
  );
}
