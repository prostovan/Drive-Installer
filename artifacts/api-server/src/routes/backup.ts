import { Router, Request, Response } from "express";
import { execSync } from "child_process";
import fs from "fs";
import path from "path";
import { objectStorageClient } from "../lib/objectStorage";
import { AuthRequest } from "../middlewares/auth";

const router = Router();

const WORKSPACE_ROOT = path.resolve(process.cwd(), "../..");
const BACKUP_DIR = path.join(WORKSPACE_ROOT, "backup");
const MEDIA_DIR = path.join(BACKUP_DIR, "media");

async function isSuperAdmin(userId: number): Promise<boolean> {
  const adminId = Number(process.env.HOMISCR_USER_ID);
  return userId === adminId;
}

function checkBackupAuth(req: Request): boolean {
  const secret = process.env.SESSION_SECRET;
  if (!secret) return false;
  const header = req.headers["x-backup-secret"];
  return header === secret;
}

// POST /backup/start — запустить резервное копирование (внутренний ключ или super-admin)
router.post("/start", async (req: Request, res: Response) => {
  try {
    if (!checkBackupAuth(req)) {
      const authReq = req as AuthRequest;
      if (!authReq.userId || !(await isSuperAdmin(authReq.userId))) {
        res.status(403).json({ error: "Нет доступа — передай X-Backup-Secret заголовок" });
        return;
      }
    }

    res.json({ ok: true, message: "Резервное копирование запущено в фоне. Проверь файлы backup/ через минуту." });

    runBackup().catch(console.error);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// GET /backup/status — статус последней резервной копии
router.get("/status", async (req: Request, res: Response) => {
  try {
    if (!checkBackupAuth(req)) {
      res.status(403).json({ error: "Нет доступа" });
      return;
    }

    const manifestPath = path.join(BACKUP_DIR, "manifest.json");
    if (!fs.existsSync(manifestPath)) {
      res.json({ exists: false });
      return;
    }

    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
    const sqlSize = fs.existsSync(path.join(BACKUP_DIR, "database.sql"))
      ? fs.statSync(path.join(BACKUP_DIR, "database.sql")).size
      : 0;

    let mediaFiles: string[] = [];
    if (fs.existsSync(MEDIA_DIR)) {
      mediaFiles = fs.readdirSync(MEDIA_DIR).filter(f => !f.startsWith("."));
    }

    res.json({
      exists: true,
      manifest,
      sqlSizeBytes: sqlSize,
      mediaFileCount: mediaFiles.length,
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

async function runBackup() {
  console.log("[backup] Запуск резервного копирования...");
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  fs.mkdirSync(MEDIA_DIR, { recursive: true });

  // 1. Дамп БД
  const dbUrl = process.env.DATABASE_URL!;
  const sqlPath = path.join(BACKUP_DIR, "database.sql");
  console.log("[backup] Дампирую БД...");
  execSync(`pg_dump "${dbUrl}" --no-owner --no-acl -f "${sqlPath}"`, {
    env: process.env,
  });
  console.log(`[backup] БД сохранена (${(fs.statSync(sqlPath).size / 1024).toFixed(1)} KB)`);

  // 2. Медиафайлы из GCS
  const bucketId = process.env.DEFAULT_OBJECT_STORAGE_BUCKET_ID;
  const privateDir = process.env.PRIVATE_OBJECT_DIR;
  let mediaCount = 0;

  if (bucketId && privateDir) {
    console.log("[backup] Загружаю медиафайлы из GCS...");
    const privateDirName = privateDir.split("/").slice(2).join("/");
    const bucket = objectStorageClient.bucket(bucketId);
    const prefix = `${privateDirName}/uploads/`;

    const [files] = await bucket.getFiles({ prefix });
    console.log(`[backup] Найдено ${files.length} файлов`);

    for (const file of files) {
      const fileName = path.basename(file.name);
      const destPath = path.join(MEDIA_DIR, fileName);
      try {
        await file.download({ destination: destPath });
        mediaCount++;
      } catch (e: any) {
        console.error(`[backup] Ошибка при загрузке ${file.name}: ${e.message}`);
      }
    }
    console.log(`[backup] Медиафайлы сохранены: ${mediaCount} файлов`);
  }

  // 3. Манифест
  const manifest = {
    createdAt: new Date().toISOString(),
    version: "1.0",
    description: "Connect messenger backup",
    database: { file: "database.sql" },
    media: {
      dir: "media/",
      fileCount: mediaCount,
      originalBucketId: bucketId || "",
    },
    envVars: {
      EXPO_PUBLIC_FIREBASE_API_KEY: process.env.EXPO_PUBLIC_FIREBASE_API_KEY || "",
      EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN || "",
      EXPO_PUBLIC_FIREBASE_PROJECT_ID: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID || "",
      NOTE: "SESSION_SECRET, DATABASE_URL, DEFAULT_OBJECT_STORAGE_BUCKET_ID, PRIVATE_OBJECT_DIR, PUBLIC_OBJECT_SEARCH_PATHS — задать заново на новом аккаунте",
    },
  };

  fs.writeFileSync(path.join(BACKUP_DIR, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log("[backup] ✓ Резервная копия создана!");
}

export default router;
