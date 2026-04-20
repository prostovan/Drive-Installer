import pg from "pg";
import fs from "fs";

const { Client } = pg;

const DATA_PATH =
  process.env.DATA_PATH ||
  new URL("../data-export/db.json", import.meta.url).pathname;

// Order matters because of FK constraints. Tables not listed here are
// imported afterwards in alphabetical order.
const PREFERRED_ORDER = [
  "users",
  "user_sessions",
  "user_avatars",
  "push_tokens",
  "contacts",
  "blocks",
  "chats",
  "chat_members",
  "messages",
  "message_views",
  "reactions",
  "calls",
  "stories",
  "story_views",
  "hidden_story_users",
  "join_requests",
  "channel_admin_log",
  "bots",
  "bot_invoices",
  "bot_updates",
  "qr_login_sessions",
  "email_verification_codes",
  "reports",
];

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  console.log("Connected to DB");

  const data: Record<string, any[]> = JSON.parse(
    fs.readFileSync(DATA_PATH, "utf8"),
  );
  const allTables = Object.keys(data);
  const ordered = [
    ...PREFERRED_ORDER.filter((t) => allTables.includes(t)),
    ...allTables.filter((t) => !PREFERRED_ORDER.includes(t)).sort(),
  ];

  // Detect each table's primary key column for ON CONFLICT.
  async function getPk(table: string): Promise<string | null> {
    const r = await client.query<{ column_name: string }>(
      `SELECT a.attname AS column_name
       FROM pg_index i
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
       WHERE i.indrelid = $1::regclass AND i.indisprimary`,
      [`"${table}"`],
    );
    if (r.rows.length === 1) return r.rows[0].column_name;
    return null;
  }

  async function insertRows(table: string, rows: any[]) {
    if (!rows || rows.length === 0) {
      console.log(`  ${table}: empty, skipping`);
      return;
    }
    const pk = await getPk(table);
    const allCols = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
    const updates =
      pk &&
      allCols
        .filter((c) => c !== pk)
        .map((c) => `"${c}" = EXCLUDED."${c}"`)
        .join(", ");
    const conflict = pk
      ? updates
        ? `ON CONFLICT ("${pk}") DO UPDATE SET ${updates}`
        : `ON CONFLICT ("${pk}") DO NOTHING`
      : `ON CONFLICT DO NOTHING`;
    const BATCH = 200;
    let inserted = 0;
    for (let i = 0; i < rows.length; i += BATCH) {
      const batch = rows.slice(i, i + BATCH);
      const params: any[] = [];
      const valuesSql = batch
        .map((row) => {
          const ph = allCols.map((c) => {
            params.push(row[c] === undefined ? null : row[c]);
            return `$${params.length}`;
          });
          return `(${ph.join(",")})`;
        })
        .join(",");
      const sql = `INSERT INTO "${table}" (${allCols
        .map((c) => `"${c}"`)
        .join(",")}) VALUES ${valuesSql} ${conflict}`;
      try {
        const r = await client.query(sql, params);
        inserted += r.rowCount || batch.length;
      } catch (e: any) {
        console.error(
          `  Batch error in ${table}: ${e.message}. Falling back to per-row.`,
        );
        for (const row of batch) {
          const cols = Object.keys(row);
          const ph = cols.map((_, j) => `$${j + 1}`);
          const upd =
            pk &&
            cols
              .filter((c) => c !== pk)
              .map((c) => `"${c}" = EXCLUDED."${c}"`)
              .join(", ");
          const single = pk
            ? upd
              ? `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(",")}) VALUES (${ph.join(",")}) ON CONFLICT ("${pk}") DO UPDATE SET ${upd}`
              : `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(",")}) VALUES (${ph.join(",")}) ON CONFLICT ("${pk}") DO NOTHING`
            : `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(",")}) VALUES (${ph.join(",")}) ON CONFLICT DO NOTHING`;
          try {
            await client.query(
              single,
              cols.map((c) => row[c]),
            );
            inserted++;
          } catch (e2: any) {
            console.error(
              `    row id=${pk ? row[pk] : "?"}: ${e2.message}`,
            );
          }
        }
      }
    }
    if (pk) {
      try {
        await client.query(
          `SELECT setval(pg_get_serial_sequence('"${table}"', '${pk}'), COALESCE((SELECT MAX("${pk}") FROM "${table}"), 0) + 1, false)`,
        );
      } catch {
        // not a serial column — ignore
      }
    }
    console.log(`  ${table}: ${inserted}/${rows.length} rows`);
  }

  for (const t of ordered) {
    console.log(`Importing ${t}...`);
    await insertRows(t, data[t]);
  }

  await client.end();
  console.log("\n✅ Import complete!");
}

main().catch((e) => {
  console.error("Fatal:", e);
  process.exit(1);
});
