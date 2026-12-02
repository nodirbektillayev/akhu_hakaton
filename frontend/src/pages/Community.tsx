import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link, NavLink, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Lock, MessagesSquare, Pencil, Reply, Send, Trash2, WifiOff, X } from "lucide-react";
import { api, ApiError, errorMessage } from "../api/client";
import { createChatSocket, SOCKET_TOO_MANY, SOCKET_UNAUTHORIZED, type ChatSocket } from "../api/socket";
import type { Channel, ChatMessage, CourseDetail } from "../api/types";
import { useApi } from "../api/useApi";
import { CourseHeader } from "../components/CourseHeader";
import { dayKey, formatDay, formatFull, formatListTime, formatTime, Linkified, nameColor, oneLine } from "../components/chat/text";
import { Alert, Avatar, Button, ConfirmDialog, cx, EmptyState, Skeleton, Textarea, useToast } from "../components/ui";
import { useAuth, useUser } from "../state/auth";
import { scrollBehavior } from "../lib/motion";
import "./community.css";

const MAX_LEN = 2000;
const PAGE = 50;
const GROUP_MS = 5 * 60_000;
const TYPING_EVERY_MS = 3000;
const TYPING_SHOW_MS = 4000;
/** REST catch-up interval while the socket is down. */
const POLL_MS = 15_000;
/** Reconnect backoff after a handshake rejection (the client library does not retry those itself). */
const RETRY_BASE_MS = 2000;
const RETRY_MAX_MS = 30_000;

function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return match;
}

/** Insert or replace by id, keep ascending id order. */
function upsert(list: ChatMessage[], msg: ChatMessage): ChatMessage[] {
  const i = list.findIndex((m) => m.id === msg.id);
  if (i >= 0) return list.map((m) => (m.id === msg.id ? msg : m));
  const next = [...list, msg];
  return list.length && list[list.length - 1].id > msg.id ? next.sort((a, b) => a.id - b.id) : next;
}
/** Merge a fetched page into the live list. A live delete/edit newer than the snapshot wins. */
function mergeAll(list: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map(list.map((m) => [m.id, m]));
  for (const m of incoming) {
    const cur = byId.get(m.id);
    if (cur && (cur.deleted || (cur.editedAt && (!m.editedAt || cur.editedAt > m.editedAt)))) continue;
    byId.set(m.id, m);
  }
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

export default function CommunityPage() {
  const params = useParams();
  const navigate = useNavigate();
  const me = useUser();
  const { logout } = useAuth();
  const toast = useToast();
  const courseId = Number(params.courseId);
  const channelId = params.channelId ? Number(params.channelId) : null;
  const narrow = useMediaQuery("(max-width: 899px)");

  const course = useApi<CourseDetail>(`/courses/${courseId}`);
  const chans = useApi<{ channels: Channel[] }>(`/courses/${courseId}/channels`);
  const channels = chans.data?.channels ?? null;
  const active = channels?.find((c) => c.id === channelId) ?? null;

  // One socket per page.
  const [socket, setSocket] = useState<ChatSocket | null>(null);
  const [connected, setConnected] = useState(false);
  /** Why the live connection is down (shown instead of the generic "Ulanmoqda…"). */
  const [sockError, setSockError] = useState<string | null>(null);
  useEffect(() => {
    const s = createChatSocket();
    let retry: number | undefined;
    let attempt = 0;
    let done = false;
    let warnedTooMany = false;

    const expire = () => {
      if (done) return;
      done = true;
      window.clearTimeout(retry);
      setConnected(false);
      setSockError("Sessiya tugadi. Qaytadan kiring.");
      toast({ tone: "danger", title: "Sessiya tugadi", body: "Qaytadan tizimga kiring." });
      s.disconnect();
      logout();
    };

    s.on("connect", () => {
      attempt = 0;
      warnedTooMany = false;
      setConnected(true);
      setSockError(null);
    });
    s.on("disconnect", () => setConnected(false));
    s.on("connect_error", (err) => {
      setConnected(false);
      if (err.message === SOCKET_UNAUTHORIZED) {
        expire();
        return;
      }
      if (err.message === SOCKET_TOO_MANY) {
        setSockError("Juda ko'p ochiq oyna. Boshqa oynalarni yoping.");
        if (!warnedTooMany) {
          warnedTooMany = true;
          toast({ tone: "info", title: "Juda ko'p ochiq oyna", body: "Jonli chat uchun boshqa oynalarni yoping." });
        }
      }
      // A middleware rejection destroys the socket, so the manager never retries it.
      // Transport errors keep s.active true and are already retried by the manager.
      if (!s.active && !done) {
        window.clearTimeout(retry);
        retry = window.setTimeout(
          () => {
            if (!done) s.connect();
          },
          Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** attempt++),
        );
      }
    });
    s.on("auth:expired", expire);
    // Sessions revoked (password change / logout-all): retry with whatever token is stored now.
    // This device got a fresh token and reconnects; other devices fail the handshake and log out.
    s.on("auth:revoked", () => {
      window.clearTimeout(retry);
      retry = window.setTimeout(() => {
        if (!done) s.connect();
      }, 1500);
    });
    s.connect();
    setSocket(s);
    return () => {
      done = true;
      window.clearTimeout(retry);
      s.removeAllListeners();
      s.disconnect();
    };
  }, [toast, logout]);

  // Desktop: open the first channel when none is selected.
  useEffect(() => {
    if (!narrow && channelId === null && channels && channels.length > 0) {
      navigate(`/courses/${courseId}/community/${channels[0].id}`, { replace: true });
    }
  }, [narrow, channelId, channels, courseId, navigate]);

  const onActivity = useCallback(
    (msg: ChatMessage) => {
      if (msg.deleted || msg.body === null) return;
      const body = msg.body;
      chans.setData((prev) =>
        prev
          ? {
              channels: prev.channels.map((c) =>
                c.id === msg.channelId && (!c.lastMessage || c.lastMessage.id <= msg.id)
                  ? {
                      ...c,
                      messageCount: c.lastMessage?.id === msg.id ? c.messageCount : c.messageCount + 1,
                      lastMessage: { id: msg.id, body, createdAt: msg.createdAt, author: msg.author },
                    }
                  : c,
              ),
            }
          : prev,
      );
    },
    [chans.setData], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // A message was deleted: fix the count, and re-fetch the list when it was the previewed one
  // (the server picks the newest non-deleted message). The deleting tab sees both its REST
  // result and its own socket event, so each id is handled once.
  const channelsRef = useRef(channels);
  channelsRef.current = channels;
  const removedIds = useRef(new Set<number>());
  const onRemoved = useCallback(
    (cid: number, messageId: number) => {
      if (removedIds.current.has(messageId)) return;
      removedIds.current.add(messageId);
      const wasLast = channelsRef.current?.find((c) => c.id === cid)?.lastMessage?.id === messageId;
      chans.setData((prev) =>
        prev
          ? { channels: prev.channels.map((c) => (c.id === cid ? { ...c, messageCount: Math.max(0, c.messageCount - 1) } : c)) }
          : prev,
      );
      if (wasLast) chans.reload();
    },
    [chans.setData, chans.reload], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const courseData = course.data && course.data.id === courseId ? course.data : null;

  if (chans.error?.status === 403) {
    return (
      <div className="community-page">
        <CourseHeader course={courseData} />
        <EmptyState
          icon={<Lock size={28} />}
          title="Community faqat kursga yozilganlar uchun"
          action={
            <Link to={`/courses/${courseId}`} className="c-btn c-btn--primary">
              Kursga o'tish
            </Link>
          }
        >
          Kursga yoziling va boshqa o'quvchilar bilan suhbatlashing.
        </EmptyState>
      </div>
    );
  }

  return (
    <div className={cx("community-page community-page--fill", channelId !== null && "community-page--chat")}>
      <CourseHeader course={courseData} />
      {chans.error && (
        <Alert tone="danger">
          {chans.error.message}{" "}
          <button type="button" className="cm-link" onClick={chans.reload}>
            Qayta urinish
          </button>
        </Alert>
      )}
      <div className={cx("cm", channelId !== null ? "cm--chat" : "cm--list")}>
        <nav className="cm-list" aria-label="Kanallar">
          <h2 className="cm-list__title">Kanallar</h2>
          <ul>
            {!channels &&
              chans.loading &&
              [0, 1, 2, 3].map((i) => (
                <li key={i} className="cm-list__item" aria-hidden>
                  <Skeleton width={44} height={44} radius={999} />
                  <span className="cm-list__body">
                    <Skeleton width="55%" height={14} />
                    <Skeleton width="85%" height={12} />
                  </span>
                </li>
              ))}
            {channels?.map((c) => {
              const last = c.lastMessage;
              return (
                <li key={c.id}>
                  <NavLink to={`/courses/${courseId}/community/${c.id}`} className="cm-list__item">
                    <Avatar name={c.name.charAt(0)} id={c.id} size="lg" />
                    <span className="cm-list__body">
                      <span className="cm-list__row">
                        <span className="cm-list__name">{c.name}</span>
                        {last && (
                          <time className="cm-list__time" dateTime={last.createdAt}>
                            {formatListTime(last.createdAt)}
                          </time>
                        )}
                      </span>
                      <span className="cm-list__preview">
                        {last ? (
                          <>
                            <span className="cm-list__author">{last.author.id === me.id ? "Siz" : last.author.displayName}: </span>
                            {oneLine(last.body)}
                          </>
                        ) : (
                          <span className="subtle">{c.description || "Hali xabar yo'q"}</span>
                        )}
                      </span>
                    </span>
                  </NavLink>
                </li>
              );
            })}
            {channels && channels.length === 0 && <li className="cm-list__empty muted">Bu kursda hali kanal yo'q</li>}
          </ul>
        </nav>

        <section className="cm-chat" aria-label="Suhbat">
          {channelId !== null && socket ? (
            <ChatView
              key={channelId}
              courseId={courseId}
              channelId={channelId}
              channel={active}
              socket={socket}
              connected={connected}
              connError={sockError}
              meId={me.id}
              onActivity={onActivity}
              onRemoved={onRemoved}
            />
          ) : (
            <div className="cm-chat__empty">
              <EmptyState icon={<MessagesSquare size={28} />} title="Kanalni tanlang">
                Suhbatni boshlash uchun chap tomondan kanal tanlang.
              </EmptyState>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ chat */

function ChatView({
  courseId,
  channelId,
  channel,
  socket,
  connected,
  connError,
  meId,
  onActivity,
  onRemoved,
}: {
  courseId: number;
  channelId: number;
  channel: Channel | null;
  socket: ChatSocket;
  connected: boolean;
  connError: string | null;
  meId: number;
  /** New or edited message: updates the channel-list preview. */
  onActivity: (m: ChatMessage) => void;
  /** Deleted message: updates the channel-list count and preview. */
  onRemoved: (channelId: number, messageId: number) => void;
}) {
  const toast = useToast();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [typers, setTypers] = useState<Record<number, { name: string; until: number }>>({});
  const [reply, setReply] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [toDelete, setToDelete] = useState<ChatMessage | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  /** Screen-reader announcement of incoming messages only (the log itself is not live). */
  const [announce, setAnnounce] = useState("");

  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const inputId = useId();
  const nearBottom = useRef(true);
  const prepend = useRef<{ height: number; top: number } | null>(null);
  const lastId = useRef<number | null>(null);
  const forceBottom = useRef(true);
  const lastTyping = useRef(0);

  const onActivityRef = useRef(onActivity);
  onActivityRef.current = onActivity;
  const onRemovedRef = useRef(onRemoved);
  onRemovedRef.current = onRemoved;

  const fail = useCallback(
    (title: string, err: unknown) => toast({ tone: "danger", title, body: errorMessage(err) }),
    [toast],
  );

  // History. The initial load (merge=false) owns loading/error/hasMore; catch-up loads
  // (merge=true: after a join, or polling while offline) only merge. Both merge into the live
  // list, so a message:new that lands before the response is applied is never dropped.
  const loadLatest = useCallback(
    (merge: boolean) => {
      const ctrl = new AbortController();
      api<{ messages: ChatMessage[]; hasMore: boolean }>(`/channels/${channelId}/messages?limit=${PAGE}`, { signal: ctrl.signal })
        .then((r) => {
          setMessages((prev) => mergeAll(prev, r.messages));
          if (!merge) {
            setHasMore(r.hasMore);
            setLoadError(null);
          }
        })
        .catch((e) => {
          if ((e as Error).name === "AbortError") return;
          if (!merge) setLoadError(e instanceof ApiError ? e : new ApiError(0, "UNKNOWN", "Xatolik"));
        })
        .finally(() => {
          if (!merge && !ctrl.signal.aborted) setLoading(false);
        });
      return () => ctrl.abort();
    },
    [channelId],
  );
  useEffect(() => loadLatest(false), [loadLatest]);

  const retryLoad = () => {
    setLoadError(null);
    setLoading(true);
    loadLatest(false);
  };

  // While the socket is down, poll so new messages still show up.
  useEffect(() => {
    if (connected) return;
    const id = window.setInterval(() => loadLatest(true), POLL_MS);
    return () => window.clearInterval(id);
  }, [connected, loadLatest]);

  // Join the room after every (re)connect, including the first, then catch up on anything
  // posted between the history snapshot (or the last disconnect) and the join.
  useEffect(() => {
    if (!connected) return;
    let cancelled = false;
    let abortCatchUp: (() => void) | undefined;
    socket
      .timeout(8000)
      .emitWithAck("channel:join", { channelId })
      .then((res) => {
        if (cancelled) return;
        if (!res.ok) fail("Kanalga ulanib bo'lmadi", new ApiError(400, res.error.code, res.error.message));
        else abortCatchUp = loadLatest(true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      abortCatchUp?.();
      if (socket.connected) socket.timeout(5000).emitWithAck("channel:leave", { channelId }).catch(() => undefined);
    };
  }, [connected, socket, channelId, fail, loadLatest]);

  // Live events.
  useEffect(() => {
    const onNew = (m: ChatMessage) => {
      if (m.channelId !== channelId) return;
      setMessages((prev) => upsert(prev, m));
      setTypers((t) => {
        if (!t[m.author.id]) return t;
        const next = { ...t };
        delete next[m.author.id];
        return next;
      });
      onActivityRef.current(m);
      if (m.author.id !== meId && !m.deleted && m.body !== null) {
        setAnnounce(`${m.author.displayName}: ${oneLine(m.body).slice(0, 140)}`);
      }
    };
    const onUpdated = (m: ChatMessage) => {
      if (m.channelId !== channelId) return;
      onActivityRef.current(m);
      setMessages((prev) =>
        prev.some((x) => x.id === m.id)
          ? prev.map((x) =>
              x.id === m.id
                ? m
                : x.replyTo?.id === m.id
                  ? { ...x, replyTo: { ...x.replyTo, body: m.body ? m.body.slice(0, 100) : null, deleted: m.deleted } }
                  : x,
            )
          : prev,
      );
    };
    const onDeleted = ({ channelId: cid, messageId }: { channelId: number; messageId: number }) => {
      if (cid !== channelId) return;
      onRemovedRef.current(cid, messageId);
      setMessages((prev) =>
        prev.map((x) =>
          x.id === messageId
            ? { ...x, deleted: true, body: null }
            : x.replyTo?.id === messageId
              ? { ...x, replyTo: { ...x.replyTo, deleted: true, body: null } }
              : x,
        ),
      );
    };
    const onTyping = ({ channelId: cid, user }: { channelId: number; user: { id: number; displayName: string } }) => {
      if (cid !== channelId || user.id === meId) return;
      setTypers((t) => ({ ...t, [user.id]: { name: user.displayName, until: Date.now() + TYPING_SHOW_MS } }));
    };
    socket.on("message:new", onNew);
    socket.on("message:updated", onUpdated);
    socket.on("message:deleted", onDeleted);
    socket.on("typing", onTyping);
    return () => {
      socket.off("message:new", onNew);
      socket.off("message:updated", onUpdated);
      socket.off("message:deleted", onDeleted);
      socket.off("typing", onTyping);
    };
  }, [socket, channelId, meId]);

  // Expire typing indicators.
  const typingNames = Object.values(typers).map((t) => t.name);
  useEffect(() => {
    if (typingNames.length === 0) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      setTypers((t) => {
        const entries = Object.entries(t).filter(([, v]) => v.until > now);
        return entries.length === Object.keys(t).length ? t : Object.fromEntries(entries);
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [typingNames.length]);

  // Scroll management: keep position on prepend, stick to bottom on new messages.
  useLayoutEffect(() => {
    const el = logRef.current;
    if (!el) return;
    if (prepend.current) {
      el.scrollTop = el.scrollHeight - prepend.current.height + prepend.current.top;
      prepend.current = null;
    } else {
      const newest = messages.length ? messages[messages.length - 1].id : null;
      if (newest !== lastId.current && (forceBottom.current || nearBottom.current)) {
        el.scrollTop = el.scrollHeight;
        if (messages.length) forceBottom.current = false;
      }
    }
    lastId.current = messages.length ? messages[messages.length - 1].id : null;
  }, [messages]);

  const loadOlder = useCallback(() => {
    if (!hasMore || loadingOlder || messages.length === 0) return;
    const el = logRef.current;
    setLoadingOlder(true);
    api<{ messages: ChatMessage[]; hasMore: boolean }>(`/channels/${channelId}/messages?limit=${PAGE}&before=${messages[0].id}`)
      .then((r) => {
        if (el) prepend.current = { height: el.scrollHeight, top: el.scrollTop };
        setMessages((prev) => mergeAll(prev, r.messages));
        setHasMore(r.hasMore);
      })
      .catch((e) => fail("Xabarlarni yuklab bo'lmadi", e))
      .finally(() => setLoadingOlder(false));
  }, [hasMore, loadingOlder, messages, channelId, fail]);

  const onScroll = () => {
    const el = logRef.current;
    if (!el) return;
    nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (el.scrollTop < 80) loadOlder();
  };

  // Composer auto-grow (CSS caps the height at ~6 lines).
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [text]);

  const cancelCompose = () => {
    if (editing) setText("");
    setEditing(null);
    setReply(null);
  };

  const startReply = (m: ChatMessage) => {
    if (editing) setText("");
    setEditing(null);
    setReply(m);
    inputRef.current?.focus();
  };
  const startEdit = (m: ChatMessage) => {
    setReply(null);
    setEditing(m);
    setText(m.body ?? "");
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  };

  const submit = async () => {
    const body = text.trim();
    if (!body || sending || body.length > MAX_LEN) return;
    setSending(true);
    const prevText = text;
    const prevReply = reply;
    try {
      if (editing) {
        if (body !== editing.body) {
          const updated = await api<ChatMessage>(`/messages/${editing.id}`, { method: "PATCH", body: { body } });
          setMessages((prev) => upsert(prev, updated));
          onActivityRef.current(updated);
        }
        setEditing(null);
        setText("");
        return;
      }
      setText("");
      setReply(null);
      forceBottom.current = true;
      let message: ChatMessage;
      if (socket.connected) {
        const res = await socket.timeout(10_000).emitWithAck("message:send", { channelId, body, replyToId: prevReply?.id ?? null });
        if (!res.ok) throw new ApiError(res.error.code === "RATE_LIMITED" ? 429 : 400, res.error.code, res.error.message);
        message = res.message;
      } else {
        message = await api<ChatMessage>(`/channels/${channelId}/messages`, {
          method: "POST",
          body: { body, ...(prevReply ? { replyToId: prevReply.id } : {}) },
        });
      }
      setMessages((prev) => upsert(prev, message));
      onActivityRef.current(message);
    } catch (e) {
      forceBottom.current = false;
      setText(prevText);
      if (!editing) setReply(prevReply);
      const err = e instanceof ApiError ? e : new ApiError(0, "TIMEOUT", "Server javob bermadi. Qayta urinib ko'ring.");
      fail(err.status === 429 ? "Juda tez yozyapsiz" : editing ? "Tahrirlab bo'lmadi" : "Xabar yuborilmadi", err);
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    } else if (e.key === "Escape" && (reply || editing)) {
      e.preventDefault();
      cancelCompose();
    }
  };

  const onChange = (value: string) => {
    setText(value);
    const now = Date.now();
    if (!editing && value && connected && now - lastTyping.current > TYPING_EVERY_MS) {
      lastTyping.current = now;
      socket.emit("typing", { channelId }, () => undefined);
    }
  };

  const confirmDelete = async () => {
    const m = toDelete;
    setToDelete(null);
    if (!m) return;
    try {
      await api<void>(`/messages/${m.id}`, { method: "DELETE" });
      setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, deleted: true, body: null } : x)));
      onRemovedRef.current(m.channelId, m.id);
      if (editing?.id === m.id) cancelCompose();
      if (reply?.id === m.id) setReply(null);
    } catch (e) {
      fail((e as ApiError).status === 429 ? "Juda tez harakat qilyapsiz" : "O'chirib bo'lmadi", e);
    }
  };

  const typingLabel =
    typingNames.length === 0
      ? null
      : typingNames.length === 1
        ? `${typingNames[0]} yozmoqda…`
        : typingNames.length === 2
          ? `${typingNames[0]} va ${typingNames[1]} yozmoqda…`
          : `${typingNames.length} kishi yozmoqda…`;

  const rows = useMemo(
    () =>
      messages.map((m, i) => {
        const prev = messages[i - 1];
        const next = messages[i + 1];
        const t = new Date(m.createdAt);
        const newDay = !prev || dayKey(new Date(prev.createdAt)) !== dayKey(t);
        const sameAs = (a: ChatMessage | undefined, b: ChatMessage) =>
          !!a &&
          a.author.id === b.author.id &&
          dayKey(new Date(a.createdAt)) === dayKey(new Date(b.createdAt)) &&
          Math.abs(new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()) < GROUP_MS;
        return { m, newDay, first: !sameAs(prev, m), last: !next || !sameAs(m, next) };
      }),
    [messages],
  );

  const left = MAX_LEN - text.length;

  return (
    <div className="cm-chatview">
      <header className="cm-head">
        <Link to={`/courses/${courseId}/community`} className="cm-back c-btn c-btn--ghost c-btn--sm" aria-label="Kanallarga qaytish">
          <ArrowLeft size={18} aria-hidden />
        </Link>
        <Avatar name={(channel?.name ?? "#").charAt(0)} id={channelId} />
        <div className="cm-head__text">
          <h2 className="cm-head__name">{channel?.name ?? "Kanal"}</h2>
          <p className={cx("cm-head__status", typingLabel && "cm-head__status--typing")} aria-live="polite">
            {typingLabel ?? (channel?.description || `${channel?.messageCount ?? messages.length} ta xabar`)}
          </p>
        </div>
      </header>

      {!connected && (
        <div className="cm-banner" role="status">
          <WifiOff size={14} aria-hidden /> {connError ?? "Ulanmoqda…"}
        </div>
      )}

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announce}
      </div>

      {/* Not a live region (history loads would be read out in full); new messages go through `announce`. */}
      <div ref={logRef} className="cm-log" role="log" aria-live="off" aria-label="Xabarlar" onScroll={onScroll}>
        {hasMore && (
          <div className="cm-older">
            <Button variant="soft" size="sm" loading={loadingOlder} onClick={loadOlder}>
              Oldingi xabarlar
            </Button>
          </div>
        )}
        {loading && (
          <div className="cm-skel" aria-hidden>
            {[60, 40, 70, 50].map((w, i) => (
              <div key={i} className={cx("cm-skel__row", i % 2 === 1 && "cm-skel__row--own")}>
                <Skeleton width={`${w}%`} height={44} radius={16} />
              </div>
            ))}
          </div>
        )}
        {loadError && (
          <div className="cm-pad">
            <Alert tone="danger">
              {loadError.message}{" "}
              <button type="button" className="cm-link" onClick={retryLoad}>
                Qayta urinish
              </button>
            </Alert>
          </div>
        )}
        {!loading && !loadError && messages.length === 0 && (
          <div className="cm-chat__empty">
            <EmptyState
              icon={<MessagesSquare size={28} />}
              title="Hali xabar yo'q"
              action={
                <Button variant="soft" size="sm" icon={<Pencil size={14} aria-hidden />} onClick={() => inputRef.current?.focus()}>
                  Birinchi xabarni yozish
                </Button>
              }
            >
              Salom bering, savol bering yoki darsdagi fikringiz bilan bo'lishing.
            </EmptyState>
          </div>
        )}
        {rows.map(({ m, newDay, first, last }) => {
          const own = m.author.id === meId;
          return (
            <div key={m.id}>
              {newDay && (
                <div className="cm-day">
                  <span>{formatDay(m.createdAt)}</span>
                </div>
              )}
              <div id={`msg-${m.id}`} className={cx("cm-msg", own && "cm-msg--own", first && "cm-msg--first", last && "cm-msg--last")}>
                {!own && <div className="cm-msg__avatar">{first && <Avatar name={m.author.displayName} id={m.author.id} size="sm" />}</div>}
                <div className={cx("cm-bubble", m.deleted && "cm-bubble--deleted")} tabIndex={0}>
                  {!own && first && (
                    <div className="cm-bubble__author" style={{ color: nameColor(m.author.id) }}>
                      {m.author.displayName}
                    </div>
                  )}
                  {m.replyTo && !m.deleted && (
                    <button
                      type="button"
                      className="cm-quote"
                      onClick={() => document.getElementById(`msg-${m.replyTo?.id}`)?.scrollIntoView({ block: "center", behavior: scrollBehavior() })}
                    >
                      <span className="cm-quote__author">{m.replyTo.author.displayName}</span>
                      <span className="cm-quote__text">{m.replyTo.deleted || m.replyTo.body === null ? "Xabar o'chirildi" : oneLine(m.replyTo.body)}</span>
                    </button>
                  )}
                  <div className="cm-bubble__text">
                    {m.deleted || m.body === null ? <em>Xabar o'chirildi</em> : <Linkified text={m.body} />}
                    <span className="cm-bubble__meta">
                      {m.editedAt && !m.deleted && "tahrirlangan "}
                      <time dateTime={m.createdAt} title={formatFull(m.createdAt)}>
                        {formatTime(m.createdAt)}
                      </time>
                    </span>
                  </div>
                  {!m.deleted && (
                    <div className="cm-actions">
                      <button type="button" className="cm-act" aria-label="Javob berish" title="Javob berish" onClick={() => startReply(m)}>
                        <Reply size={14} aria-hidden />
                      </button>
                      {own && (
                        <>
                          <button type="button" className="cm-act" aria-label="Tahrirlash" title="Tahrirlash" onClick={() => startEdit(m)}>
                            <Pencil size={14} aria-hidden />
                          </button>
                          <button
                            type="button"
                            className="cm-act cm-act--danger"
                            aria-label="O'chirish"
                            title="O'chirish"
                            onClick={() => setToDelete(m)}
                          >
                            <Trash2 size={14} aria-hidden />
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <form
        className="cm-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {(reply || editing) && (
          <div className="cm-ctx">
            {editing ? <Pencil size={16} aria-hidden /> : <Reply size={16} aria-hidden />}
            <div className="cm-ctx__text">
              <span className="cm-ctx__title">{editing ? "Tahrirlash" : `${reply!.author.displayName}ga javob`}</span>
              <span className="cm-ctx__body">{oneLine((editing ?? reply)!.body ?? "")}</span>
            </div>
            <button type="button" className="cm-act" aria-label="Bekor qilish" title="Bekor qilish (Esc)" onClick={cancelCompose}>
              <X size={16} aria-hidden />
            </button>
          </div>
        )}
        <div className="cm-composer__row">
          <label htmlFor={inputId} className="sr-only">
            {editing ? "Xabarni tahrirlash" : reply ? `${reply.author.displayName}ga javob yozing` : "Xabar yozing"}
          </label>
          <Textarea
            ref={inputRef}
            id={inputId}
            className="cm-input"
            rows={1}
            value={text}
            maxLength={MAX_LEN}
            placeholder="Xabar yozing…"
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <Button
            type="submit"
            variant="primary"
            iconOnly
            aria-label={editing ? "Saqlash" : "Yuborish"}
            disabled={!text.trim() || sending}
          >
            <Send size={18} aria-hidden />
          </Button>
        </div>
        {left <= 200 && (
          <div className={cx("cm-count tabular", left <= 0 && "cm-count--max")} aria-live="polite">
            {left} belgi qoldi
          </div>
        )}
      </form>

      <ConfirmDialog
        open={toDelete !== null}
        title="Xabarni o'chirasizmi?"
        confirmLabel="O'chirish"
        danger
        onConfirm={() => void confirmDelete()}
        onClose={() => setToDelete(null)}
      >
        Bu amalni qaytarib bo'lmaydi.
      </ConfirmDialog>
    </div>
  );
}
