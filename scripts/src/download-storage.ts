import { Storage } from "@google-cloud/storage";
import fs from "fs";
import path from "path";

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

const OUT_DIR =
  process.env.OUT_DIR ||
  new URL("../data-export/storage", import.meta.url).pathname;

const MANIFEST_PATH =
  process.env.MANIFEST_PATH ||
  new URL("../data-export/storage-manifest.json", import.meta.url).pathname;

const bucketId = process.env.DEFAULT_OBJECT_STORAGE_BUCKET_ID;
if (!bucketId) {
  console.error("DEFAULT_OBJECT_STORAGE_BUCKET_ID is not set");
  process.exit(1);
}

async function main() {
  const bucket = storageClient.bucket(bucketId!);
  console.log(`Listing objects in ${bucketId}...`);

  const [files] = await bucket.getFiles();
  console.log(`Found ${files.length} objects`);

  fs.mkdirSync(OUT_DIR, { recursive: true });

  const manifest = {
    bucket: bucketId,
    privateDir: process.env.PRIVATE_OBJECT_DIR || null,
    publicPaths: process.env.PUBLIC_OBJECT_SEARCH_PATHS || null,
    exportedAt: new Date().toISOString(),
    objects: [] as { name: string; size: number; contentType: string | null }[],
  };

  let ok = 0;
  let skipped = 0;
  let failed = 0;
  const CONCURRENCY = 8;
  const queue = [...files];

  async function worker(id: number) {
    while (queue.length > 0) {
      const f = queue.shift();
      if (!f) break;
      const localPath = path.join(OUT_DIR, f.name);
      try {
        fs.mkdirSync(path.dirname(localPath), { recursive: true });
        const [meta] = await f.getMetadata();
        const remoteSize = Number(meta.size || 0);
        manifest.objects.push({
          name: f.name,
          size: remoteSize,
          contentType: (meta.contentType as string | undefined) || null,
        });
        if (
          fs.existsSync(localPath) &&
          fs.statSync(localPath).size === remoteSize
        ) {
          skipped++;
          continue;
        }
        await f.download({ destination: localPath });
        ok++;
        if ((ok + skipped) % 25 === 0) {
          process.stdout.write(
            `\r  downloaded=${ok} skipped=${skipped} failed=${failed} remaining=${queue.length}   `,
          );
        }
      } catch (e: any) {
        failed++;
        console.error(`\n  ! ${f.name}: ${e.message}`);
      }
    }
  }

  await Promise.all(
    Array.from({ length: CONCURRENCY }, (_, i) => worker(i)),
  );

  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
  console.log(
    `\n\nDone. downloaded=${ok} skipped=${skipped} failed=${failed} total=${files.length}`,
  );
  console.log(`Manifest: ${MANIFEST_PATH}`);
  console.log(`Files dir: ${OUT_DIR}`);
}

main().catch((e) => {
  console.error("Fatal:", e);
  process.exit(1);
});
