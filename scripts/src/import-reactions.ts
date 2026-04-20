import pg from "pg";
import fs from "fs";

const { Client } = pg;
const DATA_PATH = "/tmp/extracted/Drive-Project/scripts/data-export/db.json";

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  console.log("Connected");

  const data = JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));

  // Batch import reactions
  const rows: any[] = data.reactions || [];
  console.log(`Importing ${rows.length} reactions...`);
  const BATCH = 500;
  let total = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    const cols = Object.keys(batch[0]);
    const values: any[] = [];
    const placeholders = batch.map((row: any, ri: number) =>
      "(" + cols.map((c, ci) => { values.push(row[c]); return "$" + (ri * cols.length + ci + 1); }).join(",") + ")"
    ).join(",");
    try {
      await client.query(
        `INSERT INTO reactions (${cols.join(",")}) VALUES ${placeholders} ON CONFLICT DO NOTHING`,
        values
      );
      total += batch.length;
      if (i % 10000 === 0) process.stdout.write(`\r  ${total}/${rows.length}...`);
    } catch (e: any) { console.error("\nbatch error:", e.message); }
  }
  console.log(`\n  reactions: ${total}/${rows.length} done`);
  await client.query(`SELECT setval(pg_get_serial_sequence('reactions','id'), COALESCE((SELECT MAX(id) FROM reactions),0)+1, false)`);

  // Stories
  const stories: any[] = data.stories || [];
  for (const row of stories) {
    const cols = Object.keys(row);
    const vals = cols.map((_,i) => `$${i+1}`);
    try { await client.query(`INSERT INTO stories (${cols.join(",")}) VALUES (${vals.join(",")}) ON CONFLICT (id) DO NOTHING`, cols.map((c: string) => row[c])); } catch {}
  }
  if (stories.length) { await client.query(`SELECT setval(pg_get_serial_sequence('stories','id'), COALESCE((SELECT MAX(id) FROM stories),0)+1, false)`); }
  console.log(`stories: ${stories.length}`);

  // Story views
  const sv: any[] = data.story_views || [];
  for (const row of sv) {
    const cols = Object.keys(row);
    const vals = cols.map((_,i) => `$${i+1}`);
    try { await client.query(`INSERT INTO story_views (${cols.join(",")}) VALUES (${vals.join(",")}) ON CONFLICT DO NOTHING`, cols.map((c: string) => row[c])); } catch {}
  }
  console.log(`story_views: ${sv.length}`);

  await client.end();
  console.log("✅ All done!");
}

main().catch(e => { console.error("Fatal:", e); process.exit(1); });
