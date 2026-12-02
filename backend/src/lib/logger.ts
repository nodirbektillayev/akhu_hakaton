import type { LogFormat } from "../config.ts";

export type LogLevel = "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

export interface Logger {
  readonly format: LogFormat;
  info(msg: string, fields?: LogFields): void;
  warn(msg: string, fields?: LogFields): void;
  /** `err` is serialized as name/message/stack (never as an arbitrary object dump). */
  error(msg: string, fields?: LogFields & { err?: unknown }): void;
}

function serializeError(err: unknown): unknown {
  if (err instanceof Error) {
    return { name: err.name, message: err.message, stack: err.stack };
  }
  return err === undefined ? undefined : String(err);
}

function prettyFields(fields: LogFields): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || key === "err") continue;
    parts.push(`${key}=${typeof value === "string" ? value : JSON.stringify(value)}`);
  }
  return parts.length ? ` ${parts.join(" ")}` : "";
}

/**
 * json: one JSON object per line (stdout for info, stderr for warn/error) for log collectors.
 * pretty: short human-readable lines for development.
 * silent: drops info/warn; errors are still printed (tests stay quiet unless something breaks).
 */
export function createLogger(format: LogFormat): Logger {
  const write = (level: LogLevel, msg: string, fields: LogFields = {}) => {
    if (format === "silent" && level !== "error") return;
    const stream = level === "info" ? process.stdout : process.stderr;
    if (format === "json") {
      const { err, ...rest } = fields;
      const line: LogFields = { time: new Date().toISOString(), level, msg, ...rest };
      if (err !== undefined) line.err = serializeError(err);
      stream.write(`${JSON.stringify(line)}\n`);
      return;
    }
    const prefix = level === "info" ? "" : `[${level}] `;
    stream.write(`${prefix}${msg}${prettyFields(fields)}\n`);
    if (fields.err !== undefined) {
      const err = fields.err;
      stream.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
    }
  };
  return {
    format,
    info: (msg, fields) => write("info", msg, fields),
    warn: (msg, fields) => write("warn", msg, fields),
    error: (msg, fields) => write("error", msg, fields),
  };
}

let fallback: Logger | null = null;

/** The logger stored on app.locals by createApp, or a console fallback (apps built without one). */
export function loggerFrom(locals: Record<string, unknown>): Logger {
  const logger = locals.logger as Logger | undefined;
  if (logger) return logger;
  fallback ??= createLogger(process.env.NODE_ENV === "production" ? "json" : "pretty");
  return fallback;
}
