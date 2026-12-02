import { useEffect, useRef, useState } from "react";
import { api, errorMessage } from "../api/client";
import { useAuth } from "../state/auth";

/* Minimal typings for Google Identity Services (https://accounts.google.com/gsi/client). */
interface GsiCredentialResponse {
  credential: string;
}
interface GsiId {
  initialize(cfg: { client_id: string; callback: (r: GsiCredentialResponse) => void; ux_mode?: "popup"; context?: string }): void;
  renderButton(el: HTMLElement, opts: Record<string, string | number>): void;
}
declare global {
  interface Window {
    google?: { accounts: { id: GsiId } };
  }
}

const GSI_SRC = "https://accounts.google.com/gsi/client";
let gsiPromise: Promise<void> | null = null;

function loadGsi(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  gsiPromise ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = GSI_SRC;
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => {
      gsiPromise = null;
      reject(new Error("Google skripti yuklanmadi"));
    };
    document.head.appendChild(s);
  });
  return gsiPromise;
}

let configPromise: Promise<string | null> | null = null;
function loadClientId(): Promise<string | null> {
  configPromise ??= api<{ googleClientId: string | null }>("/auth/config")
    .then((r) => r.googleClientId)
    .catch(() => {
      configPromise = null;
      return null;
    });
  return configPromise;
}

/**
 * "Google bilan kirish" button. Renders nothing when the backend has no GOOGLE_CLIENT_ID,
 * so email + password stays the only option until it is configured.
 */
export function GoogleSignIn({ mode, onError }: { mode: "login" | "register"; onError: (message: string) => void }) {
  const { loginWithGoogle } = useAuth();
  const [clientId, setClientId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const slot = useRef<HTMLDivElement>(null);
  const handlers = useRef({ loginWithGoogle, onError });
  handlers.current = { loginWithGoogle, onError };

  useEffect(() => {
    let alive = true;
    void loadClientId().then((id) => alive && setClientId(id));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!clientId) return;
    let alive = true;
    loadGsi()
      .then(() => {
        const gsi = window.google?.accounts.id;
        if (!alive || !gsi || !slot.current) return;
        gsi.initialize({
          client_id: clientId,
          ux_mode: "popup",
          context: mode === "login" ? "signin" : "signup",
          callback: async ({ credential }) => {
            setBusy(true);
            try {
              await handlers.current.loginWithGoogle(credential);
            } catch (err) {
              handlers.current.onError(errorMessage(err));
              setBusy(false);
            }
          },
        });
        slot.current.replaceChildren();
        gsi.renderButton(slot.current, {
          type: "standard",
          theme: "outline",
          size: "large",
          shape: "pill",
          text: mode === "login" ? "signin_with" : "signup_with",
          logo_alignment: "left",
          width: Math.min(360, slot.current.clientWidth || 360),
          locale: "uz",
        });
      })
      .catch((err: Error) => alive && handlers.current.onError(err.message));
    return () => {
      alive = false;
    };
  }, [clientId, mode]);

  if (!clientId) return null;
  return (
    <div className="auth-google">
      <div ref={slot} className="auth-google__slot" aria-busy={busy || undefined} />
      <div className="auth-divider" role="separator">
        <span>yoki email bilan</span>
      </div>
    </div>
  );
}
