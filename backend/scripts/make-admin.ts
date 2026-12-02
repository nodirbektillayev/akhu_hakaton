// Grant the admin role to an existing user.
//   npm run make-admin -- <username|email>
//   node scripts/make-admin.ts <username|email>
// Uses the same database as the server (DB_PATH from the environment / .env, default ./data/app.db).
// Run it from the backend/ directory. The user has to sign out and in (or just reload) to see /admin.
import { loadConfig } from "../src/config.ts";
import { openDb } from "../src/db/index.ts";
import { grantAdmin } from "../src/modules/admin/roles.ts";

const login = process.argv[2]?.trim();
if (!login) {
  console.error("Foydalanish: npm run make-admin -- <username|email>");
  process.exit(2);
}

const db = openDb(loadConfig().dbPath);
try {
  const user = grantAdmin(db, login);
  if (!user) {
    console.error(`Foydalanuvchi topilmadi: ${login}`);
    process.exitCode = 1;
  } else {
    console.log(`Admin qilindi: ${user.username} <${user.email}> (id ${user.id})`);
  }
} finally {
  db.close();
}
