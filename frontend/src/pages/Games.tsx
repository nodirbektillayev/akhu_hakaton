import { Navigate, Route, Routes } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import type { GamesSummary } from "../api/games";
import { useApi } from "../api/useApi";
import { Alert, Button, Skeleton } from "../components/ui";
import { GamesHub } from "../components/games/GamesHub";
import { MemoryGame } from "../components/games/MemoryGame";
import { SpeedRound } from "../components/games/SpeedRound";
import "./games.css";

/** Mini games: hub (/games), Xotira (/games/memory), Tezkor savollar (/games/speed). */
export default function GamesPage() {
  const summary = useApi<GamesSummary>("/games/summary");

  if (!summary.data) {
    if (summary.error && !summary.loading) {
      return (
        <div className="gm-page">
          <Alert tone="danger">
            <strong>O'yinlarni yuklab bo'lmadi.</strong> {summary.error.message}
          </Alert>
          <div>
            <Button variant="secondary" icon={<RefreshCw size={16} aria-hidden />} onClick={summary.reload}>
              Qayta urinish
            </Button>
          </div>
        </div>
      );
    }
    return (
      <div className="gm-page" aria-busy>
        <Skeleton width={220} height={32} />
        <div className="gm-hubgrid">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={220} radius={16} />
          ))}
        </div>
      </div>
    );
  }

  const data = summary.data;
  return (
    <Routes>
      <Route index element={<GamesHub summary={data} />} />
      <Route path="memory" element={<MemoryGame summary={data} onChanged={summary.reload} />} />
      <Route path="speed" element={<SpeedRound summary={data} onChanged={summary.reload} />} />
      <Route path="*" element={<Navigate to="/games" replace />} />
    </Routes>
  );
}
