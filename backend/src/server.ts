import { createServer } from "node:http";
import { Server } from "socket.io";
import { loadConfig } from "./config.ts";
import { openDb } from "./db/index.ts";
import { seedIfEmpty } from "./db/seed.ts";
import { createContext } from "./context.ts";
import { createApp } from "./app.ts";
import { createLogger } from "./lib/logger.ts";
import { createClaudeQuizGenerator } from "./modules/quiz/ai.ts";
import { createGoogleVerifier } from "./modules/auth/google.ts";
import { attachCommunitySocket } from "./modules/community/socket.ts";

const config = loadConfig();
const logger = createLogger(config.logFormat);
const db = openDb(config.dbPath);
seedIfEmpty(db, new Date());

const ctx = createContext({
  db,
  config,
  quizGenerator: config.ai.enabled ? createClaudeQuizGenerator(config.ai.model) : null,
  googleVerifier: config.google.clientId ? createGoogleVerifier(config.google.clientId) : null,
});

const app = createApp(ctx, { logger });
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: config.corsOrigins },
  maxHttpBufferSize: 16 * 1024,
});
attachCommunitySocket(io, ctx);

httpServer.on("error", (err) => {
  logger.error("http server error", { err });
  process.exit(1);
});

httpServer.listen(config.port, () => {
  logger.info(
    logger.format === "json"
      ? "listening"
      : `API: http://localhost:${config.port}/api${config.serveStatic ? `  web: http://localhost:${config.port}/` : ""}`,
    {
      port: config.port,
      env: config.env,
      ai: config.ai.enabled ? config.ai.model : "off",
      google: Boolean(config.google.clientId),
      serveStatic: config.serveStatic ? config.staticDir : false,
    },
  );
});

let shuttingDown = false;

/**
 * Graceful shutdown: readiness goes 503, Socket.IO clients are disconnected, the HTTP server
 * stops accepting and idle keep-alive sockets are closed; in-flight requests get up to
 * SHUTDOWN_TIMEOUT_MS (10s) to finish, then remaining connections are cut. The DB is closed last.
 * A second signal exits immediately.
 */
async function shutdown(signal: string) {
  if (shuttingDown) {
    logger.warn("second signal: exiting now", { signal });
    process.exit(1);
  }
  shuttingDown = true;
  app.locals.shuttingDown = true;
  logger.info("shutting down", { signal, timeoutMs: config.shutdownTimeoutMs });

  // io.close() disconnects every socket, then closes the HTTP server (stops accepting);
  // its callback runs once all in-flight HTTP requests have completed.
  const closed = new Promise<void>((resolve) => {
    io.close(() => resolve());
  });
  httpServer.closeIdleConnections();
  let timer: NodeJS.Timeout | undefined;
  const timedOut = await Promise.race([
    closed.then(() => false),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(true), config.shutdownTimeoutMs);
    }),
  ]);
  clearTimeout(timer);
  if (timedOut) {
    logger.warn("in-flight requests did not finish in time: closing connections");
    httpServer.closeAllConnections();
  }

  try {
    db.close();
  } catch (err) {
    logger.error("db close failed", { err });
  }
  logger.info("shutdown complete");
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

// Unhandled rejections become uncaught exceptions (Node default): log them with context, then crash
// so the supervisor (docker restart policy, systemd...) starts a clean process.
process.on("uncaughtException", (err) => {
  logger.error("uncaught exception: exiting", { err });
  process.exit(1);
});
