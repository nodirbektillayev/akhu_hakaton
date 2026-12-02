import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Bot, Brain, CalendarCheck, Coins, Crown, Swords, Trophy, Users, Zap } from "lucide-react";
import { GAME_NAMES, fmtNum, type GameKind, type GameLeaderboard, type GamesSummary } from "../../api/games";
import { useApi } from "../../api/useApi";
import { useUser } from "../../state/auth";
import { Alert, Avatar, Badge, Card, CardHeader, EmptyState, ProgressBar, Skeleton, Tabs, cx } from "../ui";

type Tone = "memory" | "speed" | "duel" | "battle" | "quests";

interface HubCard {
  tone: Tone;
  icon: ReactNode;
  title: string;
  tag: string;
  rule: string;
  to: string;
  cta: string;
  stats?: ReactNode;
}

export function GamesHub({ summary }: { summary: GamesSummary }) {
  const { coins, games } = summary;
  const firstCourse = summary.courses[0]?.id;

  const gameStats = (game: GameKind) => {
    const g = games[game];
    return (
      <dl className="gm-hubcard__stats">
        <div>
          <dt>Bugungi rekord</dt>
          <dd className="tabular">{g.bestToday !== null ? fmtNum(g.bestToday) : "—"}</dd>
        </div>
        <div>
          <dt>Bugun o'ynaldi</dt>
          <dd className="tabular">{g.playsToday}</dd>
        </div>
        <div>
          <dt>Shaxsiy rekord</dt>
          <dd className="tabular">{g.bestScore !== null ? fmtNum(g.bestScore) : "—"}</dd>
        </div>
      </dl>
    );
  };

  const cards: HubCard[] = [
    {
      tone: "memory",
      icon: <Brain size={24} />,
      title: "Xotira",
      tag: "Yakka o'yin",
      rule: "Atamalarni ularning ta'riflari bilan juftlang. Kam xato va tezlik — ko'proq ball.",
      to: "/games/memory",
      cta: games.memory.activeSessionId ? "Davom ettirish" : "O'ynash",
      stats: gameStats("memory"),
    },
    {
      tone: "speed",
      icon: <Zap size={24} />,
      title: "Tezkor savollar",
      tag: "60 soniya",
      rule: "Bir daqiqada iloji boricha ko'p savolga javob bering. Seriya ballni ×3 gacha oshiradi.",
      to: "/games/speed",
      cta: "O'ynash",
      stats: gameStats("speed"),
    },
    {
      tone: "duel",
      icon: <Users size={24} />,
      title: "Duel",
      tag: "Odam bilan bellashuv",
      rule: "Boshqa o'quvchi bilan jonli bellashing: bir xil savollar, kim tez va to'g'ri javob bersa — g'olib.",
      to: firstCourse ? `/duel?course=${firstCourse}` : "/duel",
      cta: "Raqib topish",
    },
    {
      tone: "battle",
      icon: <Bot size={24} />,
      title: "Battle",
      tag: "Bot bilan",
      rule: "Dars videosini ko'ring va botni yenging — mavzu shu bilan yakunlanadi.",
      to: "/courses",
      cta: "Kurslarga o'tish",
    },
    {
      tone: "quests",
      icon: <CalendarCheck size={24} />,
      title: "Kunlik vazifalar",
      tag: "Har kuni yangi",
      rule: "Bugungi vazifalarni bajaring va qo'shimcha coin oling. O'yinlar ham hisobga o'tadi.",
      to: "/quests",
      cta: "Vazifalarni ko'rish",
    },
  ];

  return (
    <div className="gm-page gm-hub">
      <header className="gm-hub__head">
        <div>
          <h1>O'yinlar</h1>
          <p className="muted">Qisqa o'yinlar bilan o'rganganingizni mustahkamlang va coin yig'ing.</p>
        </div>
        <Card className="gm-cap" pad={false}>
          <span className="gm-cap__icon" aria-hidden>
            <Coins size={20} />
          </span>
          <div className="gm-cap__body">
            <span className="gm-cap__label">Mini o'yinlar coinlari bugun</span>
            <span className="gm-cap__value tabular">
              {coins.earnedToday} / {coins.cap}
            </span>
            <ProgressBar value={(coins.earnedToday / coins.cap) * 100} tone="coin" size="sm" label="Bugungi coin limiti" />
            <span className="gm-cap__meta subtle">
              {coins.leftToday > 0 ? `Yana ${coins.leftToday} coin olish mumkin · har ${coins.pointsPerCoin} ball = 1 coin` : "Bugungi limit tugadi — ertaga yana!"}
            </span>
          </div>
        </Card>
      </header>

      {summary.courses.length === 0 && (
        <Alert tone="info">
          O'yinlar siz yozilgan kurs mavzularidan tuziladi. <Link to="/courses">Kursga yoziling</Link> va birinchi darsni oching.
        </Alert>
      )}

      <ul className="gm-hubgrid">
        {cards.map((c) => (
          <li key={c.tone} className={cx("gm-hubcard", `gm-hubcard--${c.tone}`)}>
            <div className="gm-hubcard__top">
              <span className={cx("gm-icon", `gm-icon--${c.tone}`)} aria-hidden>
                {c.icon}
              </span>
              <Badge tone="neutral">{c.tag}</Badge>
            </div>
            <h2 className="gm-hubcard__title">{c.title}</h2>
            <p className="gm-hubcard__rule">{c.rule}</p>
            {c.stats}
            <Link to={c.to} className="gm-hubcard__cta">
              {c.cta}
              <ArrowRight size={16} aria-hidden />
              <span className="gm-hubcard__hit" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>

      <WeeklyBoard />
    </div>
  );
}

/* ------------------------------------------------------------------ weekly leaderboard */

function WeeklyBoard() {
  const [game, setGame] = useState<GameKind>("memory");
  const board = useApi<GameLeaderboard>(`/games/leaderboard?game=${game}&period=week`);
  const user = useUser();
  const data = board.data?.game === game ? board.data : null;
  const meInTop = data?.entries.some((e) => e.userId === user.id);

  return (
    <Card className="gm-board-card">
      <CardHeader
        title="Haftalik reyting"
        icon={<Trophy size={18} aria-hidden />}
        action={
          <Tabs
            label="O'yin"
            value={game}
            onChange={setGame}
            items={[
              { value: "memory", label: GAME_NAMES.memory },
              { value: "speed", label: GAME_NAMES.speed },
            ]}
          />
        }
      />
      <p className="subtle gm-board-card__sub">Shu haftadagi eng yaxshi natija (dushanbadan yakshanbagacha, Toshkent vaqti).</p>
      {board.error && !data ? (
        <Alert tone="danger">{board.error.message}</Alert>
      ) : !data ? (
        <div className="gm-lb">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={44} />
          ))}
        </div>
      ) : data.entries.length === 0 ? (
        <EmptyState icon={<Swords size={28} />} title="Bu hafta hali hech kim o'ynamadi">
          Birinchi bo'ling — reyting yuqorisida ismingiz turadi.
        </EmptyState>
      ) : (
        <ol className="gm-lb">
          {data.entries.map((e) => (
            <li key={e.userId} className={cx("gm-lb__row", e.userId === user.id && "gm-lb__row--me")}>
              <span className={cx("gm-lb__pos tabular", e.position <= 3 && `gm-lb__pos--${e.position}`)}>
                {e.position === 1 ? <Crown size={16} aria-label="1-o'rin" /> : e.position}
              </span>
              <Avatar name={e.displayName} id={e.userId} size="sm" />
              <span className="gm-lb__name">
                {e.displayName}
                {e.userId === user.id && <span className="gm-lb__you"> (siz)</span>}
              </span>
              <span className="gm-lb__score tabular">{fmtNum(e.score)}</span>
            </li>
          ))}
        </ol>
      )}
      {data && !meInTop && (
        <p className="gm-lb__me">
          {data.me ? (
            <>
              Sizning o'rningiz: <strong className="tabular">{data.me.position}</strong> ·{" "}
              <span className="tabular">{fmtNum(data.me.score)}</span> ball
            </>
          ) : (
            "Bu hafta hali o'ynamadingiz."
          )}
        </p>
      )}
    </Card>
  );
}
