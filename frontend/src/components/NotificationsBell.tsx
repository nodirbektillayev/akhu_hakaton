import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { Socket } from "socket.io-client";
import { Award, Bell, CheckCheck, Info, RefreshCw } from "lucide-react";
import {
  fetchNotifications,
  markNotificationsRead,
  timeAgo,
  type AppNotification,
} from "../api/achievements";
import { errorMessage } from "../api/client";
import { createChatSocket, SOCKET_TOO_MANY, SOCKET_UNAUTHORIZED } from "../api/socket";
import { useActivity } from "../state/activity";
import { Alert, Button, Skeleton, cx, useToast } from "./ui";
import "../pages/achievements.css";

/* Bell in the top bar: unread badge, popover with the latest notifications.
   Data: GET /notifications (on mount, every 60 s while the tab is visible, when opened)
   plus the "notification:new" socket event when a socket can be opened (realtime is
   optional — polling alone keeps it correct). */

const LIST_LIMIT = 20;
const POLL_MS = 60_000;

export function NotificationsBell() {
  const toast = useToast();
  const activity = useActivity();
  const navigate = useNavigate();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [, setNowTick] = useState(0);

  /** Highest notification id seen so far; newer achievement notifications get a toast. */
  const maxSeen = useRef<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const titleId = useId();

  // Keep the latest callbacks without re-subscribing the socket / timers.
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const refreshRef = useRef(activity.refresh);
  refreshRef.current = activity.refresh;

  /** Toast fresh achievements and refresh the coin counter (rewards changed it). */
  const announce = useCallback((fresh: AppNotification[]) => {
    const achievements = fresh.filter((n) => n.kind === "achievement" && !n.readAt);
    for (const n of achievements.slice(0, 3).reverse()) {
      toastRef.current({ tone: "coin", title: n.title, body: n.body });
    }
    if (achievements.length > 0) void refreshRef.current().catch(() => {});
  }, []);

  /** Merge server data; returns notifications newer than anything seen before. */
  const absorb = useCallback((list: AppNotification[]) => {
    const prevMax = maxSeen.current;
    const fresh = prevMax === null ? [] : list.filter((n) => n.id > prevMax);
    const top = list.reduce((m, n) => Math.max(m, n.id), prevMax ?? 0);
    maxSeen.current = top;
    return fresh;
  }, []);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      try {
        const res = await fetchNotifications({ limit: LIST_LIMIT, signal });
        const fresh = absorb(res.notifications);
        setItems(res.notifications);
        setUnread(res.unreadCount);
        setError(null);
        setLoaded(true);
        announce(fresh);
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        setError(errorMessage(e));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [absorb, announce],
  );

  // Initial load + polling (skipped while the tab is hidden; catches up when shown).
  useEffect(() => {
    const ctrl = new AbortController();
    void load(ctrl.signal);
    const timer = window.setInterval(() => {
      if (!document.hidden) void load(ctrl.signal);
    }, POLL_MS);
    const onVisible = () => {
      if (!document.hidden) void load(ctrl.signal);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      ctrl.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  // Realtime push (best effort).
  useEffect(() => {
    let socket: Socket;
    try {
      socket = createChatSocket() as unknown as Socket;
    } catch {
      return;
    }
    const onNew = (n: AppNotification) => {
      if (!n || typeof n.id !== "number") return;
      if (maxSeen.current !== null && n.id <= maxSeen.current) return;
      maxSeen.current = Math.max(maxSeen.current ?? 0, n.id);
      setItems((xs) => [n, ...xs.filter((x) => x.id !== n.id)].slice(0, LIST_LIMIT));
      if (!n.readAt) setUnread((u) => u + 1);
      announce([n]);
    };
    const onConnectError = (err: Error) => {
      // Too many tabs or a bad token: polling keeps working, stop retrying.
      if (err.message === SOCKET_TOO_MANY || err.message === SOCKET_UNAUTHORIZED) socket.disconnect();
    };
    let revokeRetry = 0;
    const onRevoked = () => {
      window.clearTimeout(revokeRetry);
      revokeRetry = window.setTimeout(() => socket.connect(), 1500);
    };
    socket.on("notification:new", onNew);
    socket.on("connect_error", onConnectError);
    socket.on("auth:revoked", onRevoked);
    socket.connect();
    return () => {
      window.clearTimeout(revokeRetry);
      socket.off("auth:revoked", onRevoked);
      socket.off("notification:new", onNew);
      socket.off("connect_error", onConnectError);
      socket.disconnect();
    };
  }, [announce]);

  // Close on outside click / Escape; re-render "time ago" labels while open.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    const tick = window.setInterval(() => setNowTick((t) => t + 1), 30_000);
    panelRef.current?.focus();
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.clearInterval(tick);
    };
  }, [open]);

  const toggle = () => {
    if (!open) void load();
    setOpen(!open);
  };

  const openItem = (n: AppNotification) => {
    setOpen(false);
    if (!n.readAt) {
      const readAt = new Date().toISOString();
      setItems((xs) => xs.map((x) => (x.id === n.id ? { ...x, readAt } : x)));
      setUnread((u) => Math.max(0, u - 1));
      markNotificationsRead([n.id])
        .then((r) => setUnread(r.unreadCount))
        .catch(() => {});
    }
    if (n.link && n.link.startsWith("/") && !n.link.startsWith("//")) navigate(n.link);
  };

  const markAll = async () => {
    setMarkingAll(true);
    try {
      const r = await markNotificationsRead();
      const readAt = new Date().toISOString();
      setItems((xs) => xs.map((x) => (x.readAt ? x : { ...x, readAt })));
      setUnread(r.unreadCount);
    } catch (e) {
      toast({ tone: "danger", title: "Bajarib bo'lmadi", body: errorMessage(e) });
    } finally {
      setMarkingAll(false);
    }
  };

  const badge = unread > 99 ? "99+" : String(unread);
  const label = unread > 0 ? `Bildirishnomalar, ${unread} ta o'qilmagan` : "Bildirishnomalar";

  return (
    <div className="nb" ref={rootRef}>
      <Button
        ref={buttonRef}
        variant="ghost"
        iconOnly
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={toggle}
        className="nb-trigger"
      >
        <Bell size={18} aria-hidden />
        {unread > 0 && (
          <span className="nb-count tabular" aria-hidden>
            {badge}
          </span>
        )}
      </Button>

      {open && (
        <div
          id={panelId}
          ref={panelRef}
          className="nb-panel"
          role="dialog"
          aria-labelledby={titleId}
          tabIndex={-1}
        >
          <div className="nb-panel__head">
            <h2 id={titleId} className="nb-panel__title">
              Bildirishnomalar
            </h2>
            <Button
              variant="ghost"
              size="sm"
              icon={<CheckCheck size={14} aria-hidden />}
              onClick={markAll}
              loading={markingAll}
              disabled={unread === 0}
            >
              Hammasini o'qilgan qilish
            </Button>
          </div>

          <div className="nb-panel__body">
            {!loaded && loading ? (
              <div className="nb-skeleton" aria-busy="true">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="nb-skeleton__row">
                    <Skeleton width={32} height={32} radius={8} />
                    <div style={{ flex: 1, display: "grid", gap: "var(--space-2)" }}>
                      <Skeleton width="70%" height={12} />
                      <Skeleton width="40%" height={10} />
                    </div>
                  </div>
                ))}
              </div>
            ) : !loaded && error ? (
              <div className="nb-error">
                <Alert tone="danger">{error}</Alert>
                <Button variant="secondary" size="sm" icon={<RefreshCw size={14} aria-hidden />} onClick={() => void load()}>
                  Qayta urinish
                </Button>
              </div>
            ) : items.length === 0 ? (
              <div className="nb-empty">
                <Bell size={24} aria-hidden />
                <p>Hozircha bildirishnoma yo'q</p>
                <p className="subtle">Yutuqlarni ochganingizda shu yerda ko'rasiz.</p>
              </div>
            ) : (
              <ul className="nb-list">
                {items.map((n) => {
                  const Icon = n.kind === "achievement" ? Award : Info;
                  return (
                    <li key={n.id}>
                      <button
                        type="button"
                        className={cx("nb-item", !n.readAt && "nb-item--unread")}
                        onClick={() => openItem(n)}
                      >
                        <span className={cx("nb-item__icon", n.kind === "achievement" && "nb-item__icon--achievement")} aria-hidden>
                          <Icon size={16} />
                        </span>
                        <span className="nb-item__text">
                          <span className="nb-item__title">{n.title}</span>
                          {n.body && <span className="nb-item__body">{n.body}</span>}
                          <time className="nb-item__time" dateTime={n.createdAt}>
                            {timeAgo(n.createdAt)}
                          </time>
                        </span>
                        {!n.readAt && (
                          <span className="nb-item__dot">
                            <span className="sr-only">o'qilmagan</span>
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {loaded && error && <p className="nb-stale subtle">Yangilab bo'lmadi: {error}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
