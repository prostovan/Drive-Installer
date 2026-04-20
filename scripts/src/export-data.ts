import pg from "pg";
import fs from "fs";
import path from "path";

const { Client } = pg;

const OUT_PATH =
  process.env.OUT_PATH ||
  new URL("../data-export/db.json", import.meta.url).pathname;

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  console.log("Connected to DB");

  const tablesRes = await client.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema='public' AND table_type='BASE TABLE'
     ORDER BY table_name`
  );
  const tables = tablesRes.rows.map((r) => r.table_name);
  console.log(`Found ${tables.length} tables: ${tables.join(", ")}`);

  const dump: Record<string, unknown[]> = {};
  for (const t of tables) {
    const r = await client.query(`SELECT * FROM "${t}"`);
    dump[t] = r.rows;
    console.log(`  ${t}: ${r.rows.length} rows`);
  }

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(dump, null, 2));
  const sizeMb = (fs.statSync(OUT_PATH).size / 1024 / 1024).toFixed(2);
  console.log(`\nWrote ${OUT_PATH} (${sizeMb} MB)`);

  await client.end();
}

main().catch((e) => {
  console.error("Fatal:", e);
  process.exit(1);
});
