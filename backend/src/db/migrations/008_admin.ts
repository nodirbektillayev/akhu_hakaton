// Migration 008 (admin roles + course management). Owned by the admin feature. Additive SQL only.
//
// users.role: 'user' | 'admin'. Admins are made with `npm run make-admin -- <username|email>`
// (scripts/make-admin.ts); there is no API to grant the role.
// courses.published: existing courses stay visible (DEFAULT 1). Unpublished courses are
// hidden from the non-admin catalog and cannot be enrolled (enrolled students keep access).
export const MIGRATION_008_SQL = `
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin'));
ALTER TABLE courses ADD COLUMN published INTEGER NOT NULL DEFAULT 1 CHECK (published IN (0, 1));
`;
