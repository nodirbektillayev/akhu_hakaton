import { createServer } from "node:http";
import { Server } from "socket.io";
import { loadConfig } from "./config.ts";
import { openDb } from "./db/index.ts";
import { seedIfEmpty } from "./db/seed.ts";
import { createContext } from "./context.ts";
import { createApp } from "./app.ts";
import { createClaudeQuizGenerator } from "./modules/quiz/ai.ts";
import { createGoogleVerifier } from "./modules/auth/google.ts";
import { attachCommunitySocket } from "./modules/community/socket.ts";

const config = loadConfig();
const db = openDb(config.dbPath);
seedIfEmpty(db, new Date());

const ctx = createContext({
  db,
  config,
  quizGenerator: config.ai.enabled ? createClaudeQuizGenerator(config.ai.model) : null,
  googleVerifier: config.google.clientId ? createGoogleVerifier(config.google.clientId) : null,
});

const app = createApp(ctx);
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: config.corsOrigins },
  maxHttpBufferSize: 16 * 1024,
});
attachCommunitySocket(io, ctx);

httpServer.listen(config.port, () => {
  console.log(
    `API: http://localhost:${config.port}/api  (env=${config.env}, ai=${config.ai.enabled ? config.ai.model : "off"})`,
  );
});

function shutdown() {
  io.close();
  httpServer.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
