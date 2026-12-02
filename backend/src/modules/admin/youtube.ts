/**
 * Best-effort YouTube playlist import: fetch the public playlist page and read the
 * video list out of its embedded `ytInitialData` JSON. No API key needed, but YouTube
 * may change the page at any time, so every failure maps to a clear 502 upstream.
 *
 * SSRF: the only URL ever fetched is https://www.youtube.com/playlist?list=<id>, where
 * <id> passed PLAYLIST_ID_RE. Redirects are not followed.
 */

import { get as httpsGet } from "node:https";

export const PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{10,64}$/;

const FETCH_TIMEOUT_MS = 10_000;
const MAX_PAGE_BYTES = 8 * 1024 * 1024;
export const MAX_PLAYLIST_ITEMS = 200;

/** Fetches the playlist page HTML. Injectable so tests never touch the network. */
export type PlaylistFetcher = (url: string) => Promise<string>;

export interface PlaylistItem {
  videoId: string;
  title: string;
  /** 0 when YouTube did not report a length (e.g. live/private). */
  durationSec: number;
}

export interface PlaylistPreview {
  playlistId: string;
  title: string | null;
  items: PlaylistItem[];
}

/**
 * Extract the playlist id from a playlist/watch URL (youtube.com, m., music., youtu.be)
 * or accept a bare id. Returns null for anything that does not validate.
 */
export function parsePlaylistId(input: string): string | null {
  const raw = input.trim();
  if (PLAYLIST_ID_RE.test(raw)) return raw;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase();
  const allowed = ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"];
  if (!allowed.includes(host)) return null;
  const list = u.searchParams.get("list");
  return list && PLAYLIST_ID_RE.test(list) ? list : null;
}

export const playlistPageUrl = (playlistId: string) =>
  `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}`;

/**
 * Default fetcher: 10 s overall timeout, no redirects, response size capped. Uses
 * node:https rather than fetch(): YouTube's response headers (huge CSP / report-to)
 * overflow undici's default 16 KB header limit.
 */
export const defaultPlaylistFetcher: PlaylistFetcher = (url) =>
  new Promise<string>((resolve, reject) => {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.hostname !== "www.youtube.com") {
      reject(new Error("refusing to fetch a non-YouTube URL"));
      return;
    }
    const req = httpsGet(
      parsed,
      {
        maxHeaderSize: 256 * 1024,
        headers: {
          "Accept-Language": "en-US,en;q=0.9",
          "User-Agent": "Mozilla/5.0 (compatible; BilimPlaylistImport/1.0)",
          // Skip the EU cookie-consent interstitial.
          Cookie: "CONSENT=YES+1; SOCS=CAI",
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`YouTube responded ${res.statusCode}`));
          return;
        }
        const declared = Number(res.headers["content-length"] ?? "0");
        if (declared > MAX_PAGE_BYTES) {
          res.destroy();
          reject(new Error("playlist page too large"));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_PAGE_BYTES) {
            res.destroy();
            reject(new Error("playlist page too large"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        res.on("error", reject);
        // Destroyed mid-body (timeout / size cap): never hang waiting for "end".
        res.on("close", () => {
          if (!res.complete) reject(new Error("incomplete response from YouTube"));
        });
      },
    );
    const timer = setTimeout(() => req.destroy(new Error("YouTube request timed out")), FETCH_TIMEOUT_MS);
    req.on("error", reject);
    req.on("close", () => clearTimeout(timer));
  });

/** The JSON object assigned to ytInitialData in the page, or null. */
function extractInitialData(html: string): unknown {
  const markers = ["var ytInitialData = ", 'window["ytInitialData"] = ', "ytInitialData = "];
  for (const marker of markers) {
    const at = html.indexOf(marker);
    if (at === -1) continue;
    const start = at + marker.length;
    if (html[start] !== "{") continue;
    const end = matchingBrace(html, start);
    if (end === -1) continue;
    try {
      return JSON.parse(html.slice(start, end + 1));
    } catch {
      /* try next marker */
    }
  }
  return null;
}

/** Index of the `}` closing the object that starts at `start` (string-aware), or -1. */
function matchingBrace(s: string, start: number): number {
  let depth = 0;
  let inStr = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (ch === "\\") i++;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** YouTube text: {simpleText} or {runs:[{text}]} or {content}. */
function text(v: unknown): string | null {
  if (!isObj(v)) return typeof v === "string" ? v : null;
  if (typeof v.simpleText === "string") return v.simpleText;
  if (typeof v.content === "string") return v.content;
  if (Array.isArray(v.runs)) return v.runs.map((r) => (isObj(r) && typeof r.text === "string" ? r.text : "")).join("");
  return null;
}

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/** "1:02:03" / "12:34" -> seconds. */
function clockToSeconds(s: string): number {
  if (!/^\d+(:\d{1,2}){0,2}$/.test(s.trim())) return 0;
  return s
    .trim()
    .split(":")
    .reduce((acc, part) => acc * 60 + Number(part), 0);
}

function fromPlaylistVideoRenderer(r: Json): PlaylistItem | null {
  const videoId = r.videoId;
  if (typeof videoId !== "string" || !VIDEO_ID_RE.test(videoId)) return null;
  const title = text(r.title)?.trim();
  if (!title) return null;
  let durationSec = Number(typeof r.lengthSeconds === "string" ? r.lengthSeconds : 0);
  if (!Number.isFinite(durationSec) || durationSec < 0) durationSec = 0;
  if (!durationSec) durationSec = clockToSeconds(text(r.lengthText) ?? "");
  return { videoId, title, durationSec: Math.floor(durationSec) };
}

/** Newer layout: lockupViewModel {contentId, metadata.lockupMetadataViewModel.title.content}. */
function fromLockup(r: Json): PlaylistItem | null {
  const videoId = r.contentId;
  if (typeof videoId !== "string" || !VIDEO_ID_RE.test(videoId)) return null;
  if (typeof r.contentType === "string" && r.contentType !== "LOCKUP_CONTENT_TYPE_VIDEO") return null;
  const meta = isObj(r.metadata) && isObj(r.metadata.lockupMetadataViewModel) ? r.metadata.lockupMetadataViewModel : null;
  const title = meta ? text(meta.title)?.trim() : null;
  if (!title) return null;
  // Duration sits in a thumbnail overlay badge, e.g. {text: "12:34"}.
  const m = /"text":"(\d+(?::\d{1,2}){1,2})"/.exec(JSON.stringify(r.contentImage ?? {}));
  return { videoId, title, durationSec: m ? clockToSeconds(m[1]) : 0 };
}

function playlistTitle(data: Json): string | null {
  const meta = isObj(data.metadata) ? data.metadata.playlistMetadataRenderer : null;
  if (isObj(meta) && typeof meta.title === "string" && meta.title.trim()) return meta.title.trim();
  return null;
}

/**
 * Parse the playlist page. Returns null when no ytInitialData is found at all
 * (consent page, captcha, layout change); an empty item list means "found, but empty".
 */
export function parsePlaylistHtml(html: string, playlistId: string): PlaylistPreview | null {
  const data = extractInitialData(html);
  if (!isObj(data)) return null;
  const items: PlaylistItem[] = [];
  const seen = new Set<string>();
  const add = (item: PlaylistItem | null) => {
    if (!item || seen.has(item.videoId) || items.length >= MAX_PLAYLIST_ITEMS) return;
    seen.add(item.videoId);
    items.push(item);
  };
  // Iterative walk: the tree is deep and we only care about two renderer shapes.
  const stack: unknown[] = [data];
  let visited = 0;
  while (stack.length && visited < 2_000_000) {
    visited++;
    const node = stack.pop();
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
      continue;
    }
    if (!isObj(node)) continue;
    if (isObj(node.playlistVideoRenderer)) {
      add(fromPlaylistVideoRenderer(node.playlistVideoRenderer));
      continue;
    }
    if (isObj(node.lockupViewModel)) {
      add(fromLockup(node.lockupViewModel));
      continue;
    }
    const values = Object.values(node);
    for (let i = values.length - 1; i >= 0; i--) {
      if (typeof values[i] === "object" && values[i] !== null) stack.push(values[i]);
    }
  }
  return { playlistId, title: playlistTitle(data), items };
}
