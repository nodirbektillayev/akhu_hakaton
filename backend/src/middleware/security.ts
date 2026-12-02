import helmet from "helmet";
import type { RequestHandler } from "express";
import type { Config } from "../config.ts";

/**
 * helmet with a CSP that fits the SPA:
 * - scripts: own bundle + inline theme script (by hash), YouTube IFrame API, Google Identity Services
 * - frames: YouTube (privacy host + www) and Google sign-in
 * - connect: same origin (REST + Socket.IO websocket; CSP3 'self' covers ws/wss on this host, and the
 *   APP_URL ws/wss origin is listed explicitly for older browsers) + GIS
 * - styles/fonts: Google Fonts; styles also allow inline (React style props, GIS button)
 * - images/media: any https (course covers, avatars, lesson video URLs are data-driven); media also
 *   'self' + blob: for WebRTC / MediaStream playback
 * Referrer-Policy strict-origin-when-cross-origin: YouTube embeds refuse to play without a referrer.
 * COOP same-origin-allow-popups: the Google sign-in popup must be able to talk back to the opener.
 */
/**
 * Permissions-Policy: camera / microphone / screen capture for this origin only (live video calls
 * use getUserMedia / getDisplayMedia); clearly unused powerful features are off. Features YouTube
 * embeds need (autoplay, fullscreen, encrypted-media, picture-in-picture) are left at the browser
 * default so the iframe's allow="" attribute keeps working.
 */
export const PERMISSIONS_POLICY =
  "camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=()";

/** ws(s):// origin of APP_URL, or null when it is not a valid http(s) URL. */
function websocketOrigin(publicUrl: string): string | null {
  try {
    const url = new URL(publicUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return `${url.protocol === "https:" ? "wss:" : "ws:"}//${url.host}`;
  } catch {
    return null;
  }
}

export function securityHeaders(config: Config, inlineScriptHashes: string[] = []): RequestHandler {
  const https = config.publicUrl.startsWith("https://");
  const ws = websocketOrigin(config.publicUrl);
  const helmetMw = helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'self'"],
        formAction: ["'self'"],
        scriptSrc: [
          "'self'",
          ...inlineScriptHashes,
          "https://www.youtube.com",
          "https://s.ytimg.com",
          "https://accounts.google.com/gsi/client",
        ],
        scriptSrcAttr: ["'none'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://accounts.google.com/gsi/style"],
        fontSrc: ["'self'", "data:", "https://fonts.gstatic.com"],
        imgSrc: ["'self'", "data:", "blob:", "https:"],
        mediaSrc: ["'self'", "blob:", "https:"],
        frameSrc: ["https://www.youtube-nocookie.com", "https://www.youtube.com", "https://accounts.google.com/gsi/"],
        connectSrc: ["'self'", ...(ws ? [ws] : []), "https://accounts.google.com/gsi/"],
        workerSrc: ["'self'", "blob:"],
        manifestSrc: ["'self'"],
        // Only behind TLS: on plain http (LAN / docker without a proxy) it would break every request.
        ...(https ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  });
  return (req, res, next) => {
    res.setHeader("Permissions-Policy", PERMISSIONS_POLICY);
    helmetMw(req, res, next);
  };
}
