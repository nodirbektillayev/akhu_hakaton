import { loadConfig } from "../config.ts";
import { openDb } from "./index.ts";
import { seedIfEmpty } from "./seed.ts";

const db = openDb(loadConfig().dbPath);
seedIfEmpty(db, new Date());
console.log("Seed tayyor");
db.close();
