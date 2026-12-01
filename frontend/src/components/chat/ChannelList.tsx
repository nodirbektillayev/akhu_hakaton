import { NavLink } from "react-router-dom";
import type { Channel } from "../../api/types";
import { Avatar, Skeleton } from "../ui";
import { formatListTime, oneLine } from "./text";

export function ChannelList({
  courseId,
  channels,
  loading,
  meId,
}: {
  courseId: number;
  channels: Channel[] | null;
  loading: boolean;
  meId: number;
}) {
  return (
    <nav className="chat-list" aria-label="Kanallar">
      <div className="chat-list__head">
        <h2 className="chat-list__title">Kanallar</h2>
      </div>
      <ul className="chat-list__items">
        {!channels && loading &&
          Array.from({ length: 4 }, (_, i) => (
            <li key={i} className="chat-list__skeleton" aria-hidden>
              <Skeleton width={48} height={48} radius={999} />
              <span style={{ flex: 1, display: "grid", gap: 6 }}>
                <Skeleton width="55%" height={14} />
                <Skeleton width="85%" height={12} />
              </span>
            </li>
          ))}
        {channels?.map((c) => {
          const last = c.lastMessage;
          const author = last ? (last.author.id === meId ? "Siz" : last.author.displayName) : null;
          return (
            <li key={c.id}>
              <NavLink to={`/courses/${courseId}/community/${c.id}`} className="chat-list__item">
                <Avatar name={c.name} id={c.id} size="lg" />
                <span className="chat-list__body">
                  <span className="chat-list__row">
                    <span className="chat-list__name">{c.name}</span>
                    {last && (
                      <time className="chat-list__time" dateTime={last.createdAt}>
                        {formatListTime(last.createdAt)}
                      </time>
                    )}
                  </span>
                  <span className="chat-list__row">
                    <span className="chat-list__preview">
                      {last ? (
                        <>
                          <span className="chat-list__author">{author}: </span>
                          {oneLine(last.body)}
                        </>
                      ) : (
                        <span className="subtle">{c.description || "Hali xabar yo'q"}</span>
                      )}
                    </span>
                    {c.messageCount > 0 && (
                      <span className="chat-list__count tabular" title={`${c.messageCount} ta xabar`}>
                        {c.messageCount > 999 ? "999+" : c.messageCount}
                        <span className="sr-only"> ta xabar</span>
                      </span>
                    )}
                  </span>
                </span>
              </NavLink>
            </li>
          );
        })}
        {channels && channels.length === 0 && <li className="chat-list__empty muted">Bu kursda hali kanal yo'q</li>}
      </ul>
    </nav>
  );
}
