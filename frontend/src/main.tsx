import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/components.css";
import { WifiOff } from "lucide-react";
import { Button, EmptyState, Spinner, ToastProvider } from "./components/ui";
import { AuthProvider, useAuth } from "./state/auth";
import { ActivityProvider } from "./state/activity";
import { AppShell } from "./layout/AppShell";
import AuthPage from "./pages/Auth";
import DashboardPage from "./pages/Dashboard";
import CoursesPage from "./pages/Courses";
import CoursePage from "./pages/Course";
import CommunityPage from "./pages/Community";
import LeaderboardPage from "./pages/Leaderboard";
import ProfilePage from "./pages/Profile";
import AchievementsPage from "./pages/Achievements";
import CertificatePage from "./pages/Certificate";
import CertificateVerifyPage from "./pages/CertificateVerify";
import ForgotPasswordPage from "./pages/ForgotPassword";
import ResetPasswordPage from "./pages/ResetPassword";
import AdminPage from "./pages/Admin";

/** Shown when a stored token could not be checked because the server is unreachable. */
function OfflineScreen() {
  const { retryBoot, logout } = useAuth();
  return (
    <div style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: "var(--space-4)" }}>
      <EmptyState
        icon={<WifiOff size={28} />}
        title="Server bilan aloqa yo'q"
        action={
          <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)", justifyContent: "center" }}>
            <Button onClick={retryBoot}>Qayta urinish</Button>
            <Button variant="ghost" onClick={logout}>
              Chiqish
            </Button>
          </div>
        }
      >
        Sessiyangiz saqlangan. Aloqa tiklanishi bilan avtomatik davom etamiz.
      </EmptyState>
    </div>
  );
}

function Protected() {
  const { user, token, booting, bootError } = useAuth();
  const location = useLocation();
  if (booting) {
    return (
      <div style={{ minHeight: "100dvh", display: "grid", placeItems: "center" }}>
        <Spinner />
      </div>
    );
  }
  if (!user && token && bootError) return <OfflineScreen />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return (
    <ActivityProvider>
      <AppShell />
    </ActivityProvider>
  );
}

function App() {
  return (
    <Routes>
      <Route path="/login" element={<AuthPage />} />
      <Route path="/register" element={<AuthPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      {/* Public: anyone with the link can verify a certificate */}
      <Route path="/verify/:code" element={<CertificateVerifyPage />} />
      <Route element={<Protected />}>
        <Route index element={<DashboardPage />} />
        <Route path="courses" element={<CoursesPage />} />
        {/* Course page: topics on the left, YouTube video + description, bot battle */}
        <Route path="courses/:courseId" element={<CoursePage />} />
        <Route path="courses/:courseId/topics/:topicId" element={<CoursePage />} />
        {/* Telegram-like community inside a course */}
        <Route path="courses/:courseId/community" element={<CommunityPage />} />
        <Route path="courses/:courseId/community/:channelId" element={<CommunityPage />} />
        <Route path="leaderboard" element={<LeaderboardPage />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="achievements" element={<AchievementsPage />} />
        <Route path="courses/:courseId/certificate" element={<CertificatePage />} />
        {/* Admin only; the page itself checks user.role and the API enforces it. */}
        <Route path="admin/*" element={<AdminPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);
