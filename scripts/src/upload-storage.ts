import { Storage } from "@google-cloud/storage";
import { createReadStream, readdirSync, statSync, existsSync } from "fs";
import { join, relative, sep } from "path";
import { lookup } from "mime-types";

const REPLIT_SIDECAR_ENDPOINT = "http://127.0.0.1:1106";

const storageClient = new Storage({
  credentials: {
    audience: "replit",
    subject_token_type: "access_token",
    token_url: `${REPLIT_SIDECAR_ENDPOINT}/token`,
    type: "external_account",
    credential_source: {
      url: `${REPLIT_SIDECAR_ENDPOINT}/credential`,
      format: {
        type: "json",
        subject_token_field_name: "access_token",
      },
    },
    universe_domain: "googleapis.com",
  } as any,
  projectId: "",
});

const SRC_DIR =
  process.env.SRC_DIR ||
  new URL("../data-export/storage", import.meta.url).pathname;

const TARGET_BUCKET = process.env.DEFAULT_OBJECT_STORAGE_BUCKET_ID;
if (!TARGET_BUCKET) {
  console.error("DEFAULT_OBJECT_STORAGE_BUCKET_ID is not set");
  process.exit(1);
}

function listAllFiles(dir: string): string[] {
  const out: string[] = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const s = statSync(full);
    if (s.isDirectory()) out.push(...listAllFiles(full));
    else if (s.isFile()) out.push(full);
  }
  return out;
}

async function main() {
  if (!existsSync(SRC_DIR)) {
    console.error(`Source dir does not exist: ${SRC_DIR}`);
    process.exit(1);
  }

  const allFiles = listAllFiles(SRC_DIR);
  console.log(
    `Found ${allFiles.length} local files in ${SRC_DIR}. Target bucket: ${TARGET_BUCKET}`,
  );

  const bucket = storageClient.bucket(TARGET_BUCKET!);
  let ok = 0;
  let skipped = 0;
  let failed = 0;
  const CONCURRENCY = 8;
  const queue = [...allFiles];

  async function worker() {
    while (queue.length > 0) {
      const local = queue.shift();
      if (!local) break;
      // Object name = path relative to SRC_DIR (using forward slashes)
      const objectName = relative(SRC_DIR, local).split(sep).join("/");
      try {
        const file = bucket.file(objectName);
        const [exists] = await file.exists();
        if (exists) {
          skipped++;
          continue;
        }
        const contentType = (lookup(local) ||
          "application/octet-stream") as string;
        await new Promise<void>((resolve, reject) => {
          const stream = createReadStream(local);
          const ws = file.createWriteStream({ contentType, resumable: false });
          stream.on("error", reject);
          ws.on("error", reject);
          ws.on("finish", resolve);
          stream.pipe(ws);
        });
        ok++;
        if ((ok + skipped) % 25 === 0) {
          process.stdout.write(
            `\r  uploaded=${ok} skipped=${skipped} failed=${failed} remaining=${queue.length}   `,
          );
        }
      } catch (e: any) {
        failed++;
        console.error(`\n  ! ${objectName}: ${e.message}`);
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  console.log(
    `\n\nDone. uploaded=${ok} skipped=${skipped} failed=${failed} total=${allFiles.length}`,
  );
}

main().catch((e) => {
  console.error("Fatal:", e);
  process.exit(1);
});
