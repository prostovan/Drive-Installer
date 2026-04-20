/**
 * Автоматическое резервное копирование / восстановление
 *
 * При запуске сервера:
 *  1. Если база ПУСТАЯ и файл data-export/db.json СУЩЕСТВУЕТ → авто-импорт (новый аккаунт)
 *  2. Если база НЕ пустая → сохранить свежий экспорт (чтобы всегда было актуально)
 */
import pg from "pg";
import { Storage } from "@google-cloud/storage";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const { Client } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Путь к папке data-export (хранится в scripts/data-export/)
const WORKSPACE_ROOT = path.resolve(__dirname, "../../../");
const EXPORT_DIR     = path.join(WORKSPACE_ROOT, "scripts", "data-export");
const DB_FILE        = path.join(EXPORT_DIR, "db.json");
const ST_DIR         = path.join(EXPORT_DIR, "storage");

const TABLES_EXPORT = [
  "users", "email_verification_codes", "contacts", "blocks",
  "push_tokens", "user_avatars", "chats", "chat_members",
  "messages", "message_views", "reactions", "calls",
  "stories", "story_views", "channel_admin_log",
];

const TABLES_DELETE = [...TABLES_EXPORT].reverse();
const TABLES_INSERT = TABLES_EXPORT;

const SEQUENCES = [
  { table: "users",                    seq: "users_id_seq" },
  { table: "email_verification_codes", seq: "email_verification_codes_id_seq" },
  { table: "contacts",                 seq: "contacts_id_seq" },
  { table: "blocks",                   seq: "blocks_id_seq" },
  { table: "push_tokens",              seq: "push_tokens_id_seq" },
  { table: "user_avatars",             seq: "user_avatars_id_seq" },
  { table: "chats",                    seq: "chats_id_seq" },
  { table: "chat_members",             seq: "chat_members_id_seq" },
  { table: "messages",                 seq: "messages_id_seq" },
  { table: "message_views",            seq: "message_views_id_seq" },
  { table: "reactions",                seq: "reactions_id_seq" },
  { table: "calls",                    seq: "calls_id_seq" },
  { table: "stories",                  seq: "stories_id_seq" },
  { table: "story_views",              seq: "story_views_id_seq" },
  { table: "channel_admin_log",        seq: "channel_admin_log_id_seq" },
];

const SIDECAR = "http://127.0.0.1:1106";

function makeStorageClient() {
  return new Storage({
    credentials: {
      audience: "replit",
      subject_token_type: "access_token",
      token_url:         `${SIDECAR}/token`,
      type:              "external_account",
      credential_source: {
        url:    `${SIDECAR}/credential`,
        format: { type: "json", subject_token_field_name: "access_token" },
      },
      universe_domain: "googleapis.com",
    } as never,
    projectId: "",
  });
}

function walkDir(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const result: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...walkDir(full));
    else result.push(full);
  }
  return result;
}

function toSqlValue(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "number") return String(v);
  const s = String(v);
  return `'${s.replace(/'/g, "''")}'`;
}

// ─── Экспорт ─────────────────────────────────────────────────────────────────

async function exportDatabase(client: pg.Client): Promise<void> {
  const dump: Record<string, unknown[]> = {};
  for (const table of TABLES_EXPORT) {
    const { rows } = await client.query(`SELECT * FROM "${table}"`);
    dump[table] = rows;
  }
  fs.mkdirSync(EXPORT_DIR, { recursive: true });
  fs.writeFileSync(DB_FILE, JSON.stringify(dump, null, 2), "utf-8");
}

async function exportStorage(): Promise<void> {
  const privateDir = process.env.PRIVATE_OBJECT_DIR;
  const publicPaths = process.env.PUBLIC_OBJECT_SEARCH_PATHS;
  if (!privateDir && !publicPaths) return;

  const bucketNames = new Set<string>();
  const parseBucket = (p: string) => {
    const b = p.replace(/^\//, "").split("/")[0];
    if (b) bucketNames.add(b);
  };
  if (privateDir)  privateDir.split(",").forEach(s => parseBucket(s.trim()));
  if (publicPaths) publicPaths.split(",").forEach(s => parseBucket(s.trim()));

  const storage = makeStorageClient();
  fs.mkdirSync(ST_DIR, { recursive: true });

  const manifest = { privateDir, publicPaths, buckets: [...bucketNames] };
  fs.writeFileSync(
    path.join(EXPORT_DIR, "storage-manifest.json"),
    JSON.stringify(manifest, null, 2)
  );

  for (const bucketName of bucketNames) {
    const bucket = storage.bucket(bucketName);
    const [files] = await bucket.getFiles();
    for (const file of files) {
      if (file.name.endsWith("/")) continue; // пропускаем директорные маркеры GCS
      const destPath = path.join(ST_DIR, bucketName, file.name);
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      if (!fs.existsSync(destPath) || fs.statSync(destPath).isDirectory()) {
        await file.download({ destination: destPath });
      }
    }
  }
}

// ─── Импорт ──────────────────────────────────────────────────────────────────

async function importDatabase(client: pg.Client): Promise<number> {
  const dump: Record<string, Record<string, unknown>[]> = JSON.parse(
    fs.readFileSync(DB_FILE, "utf-8")
  );

  await client.query("SET session_replication_role = replica;");
  for (const table of TABLES_DELETE) {
    await client.query(`DELETE FROM "${table}"`);
  }

  let totalRows = 0;
  for (const table of TABLES_INSERT) {
    const rows = dump[table] ?? [];
    if (rows.length === 0) continue;

    const cols = Object.keys(rows[0]);
    const colNames = cols.map(c => `"${c}"`).join(", ");

    for (let i = 0; i < rows.length; i += 100) {
      const batch = rows.slice(i, i + 100);
      const values = batch.map(
        row => `(${cols.map(c => toSqlValue(row[c])).join(", ")})`
      ).join(",\n");
      await client.query(
        `INSERT INTO "${table}" (${colNames}) VALUES ${values} ON CONFLICT DO NOTHING`
      );
    }
    totalRows += rows.length;
  }

  for (const { table, seq } of SEQUENCES) {
    const { rows } = await client.query(`SELECT MAX(id) as max FROM "${table}"`);
    const max = rows[0]?.max ?? 0;
    if (max > 0) await client.query(`SELECT setval('${seq}', ${max})`);
  }

  await client.query("SET session_replication_role = DEFAULT;");
  return totalRows;
}

async function importStorage(): Promise<void> {
  const manifestPath = path.join(EXPORT_DIR, "storage-manifest.json");
  if (!fs.existsSync(manifestPath)) return;

  const manifest: { buckets: string[] } = JSON.parse(
    fs.readFileSync(manifestPath, "utf-8")
  );
  const privateDir = process.env.PRIVATE_OBJECT_DIR || "";
  const newBucket = privateDir.replace(/^\//, "").split("/")[0];
  if (!newBucket || manifest.buckets.includes(newBucket)) return; // same bucket — nothing to migrate

  const storage = makeStorageClient();
  const bucket = storage.bucket(newBucket);

  for (const oldBucket of manifest.buckets) {
    const bucketDir = path.join(ST_DIR, oldBucket);
    for (const localPath of walkDir(bucketDir)) {
      const objectName = path.relative(bucketDir, localPath).replace(/\\/g, "/");
      await bucket.upload(localPath, { destination: objectName });
    }
  }
}

// ─── Только экспорт (для периодических бэкапов) ──────────────────────────────

export async function runPeriodicExport(): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  try {
    await client.connect();
    const { rows } = await client.query("SELECT COUNT(*) as cnt FROM users");
    const userCount = parseInt(rows[0].cnt, 10);
    if (userCount === 0) return; // Не перезаписываем бэкап пустой БД
    await exportDatabase(client);
    await exportStorage();
    console.log(`[AutoBackup] 💾 Периодический бэкап сохранён (${userCount} пользователей)`);
  } catch (err) {
    console.error("[AutoBackup] ❌ Ошибка периодического бэкапа:", err);
  } finally {
    await client.end().catch(() => {});
  }
}

// ─── Главная функция ─────────────────────────────────────────────────────────

export async function runAutoBackup(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    console.log("[AutoBackup] DATABASE_URL не задан — пропускаем");
    return;
  }

  const client = new Client({ connectionString: process.env.DATABASE_URL });

  try {
    await client.connect();

    // Проверяем: есть ли таблица users и есть ли в ней записи
    let userCount = 0;
    try {
      const { rows } = await client.query("SELECT COUNT(*) as cnt FROM users");
      userCount = parseInt(rows[0].cnt, 10);
    } catch {
      // Таблица ещё не создана — миграции не запускались
      console.log("[AutoBackup] Таблица users не найдена — пропускаем");
      await client.end();
      return;
    }

    const hasExport = fs.existsSync(DB_FILE);

    if (userCount === 0 && hasExport) {
      // ─── Новый аккаунт: авто-импорт ────────────────────────────────────
      console.log("[AutoBackup] 🔄 База пустая — восстанавливаю данные из резервной копии...");
      try {
        const totalRows = await importDatabase(client);
        await importStorage();
        console.log(`[AutoBackup] ✅ Данные восстановлены (${totalRows} строк)`);
      } catch (err) {
        console.error("[AutoBackup] ❌ Ошибка импорта:", err);
      }
    } else if (userCount > 0) {
      // ─── Обычный запуск: авто-экспорт ──────────────────────────────────
      console.log(`[AutoBackup] 💾 Сохраняю резервную копию (${userCount} пользователей)...`);
      try {
        await exportDatabase(client);
        await exportStorage();
        console.log("[AutoBackup] ✅ Резервная копия обновлена");
      } catch (err) {
        console.error("[AutoBackup] ❌ Ошибка экспорта:", err);
      }
    }
  } catch (err) {
    console.error("[AutoBackup] Ошибка подключения:", err);
  } finally {
    await client.end().catch(() => {});
  }
}
