import { Router } from "express";
import multer from "multer";
import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs";
import os from "os";
import path from "path";
import { objectStorageClient, ObjectStorageService } from "../lib/objectStorage";
import { requireAuth, AuthRequest } from "../middlewares/auth";
import { mediaMetaFromImageBuffer, mediaMetaFromVideoBuffer } from "../lib/blurhash";

const execFileAsync = promisify(execFile);
const router = Router();
const objectStorageService = new ObjectStorageService();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 200 * 1024 * 1024 },
});

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

async function trimVideoTo8Seconds(inputBuffer: Buffer, ext: string, startTime?: number): Promise<Buffer> {
  const tmpDir = os.tmpdir();
  const inputPath = path.join(tmpDir, `input_${generateId()}.${ext}`);
  const outputPath = path.join(tmpDir, `output_${generateId()}.mp4`);

  try {
    fs.writeFileSync(inputPath, inputBuffer);

    await execFileAsync("ffprobe", [
      "-v", "error",
      "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1",
      inputPath,
    ]).then(async ({ stdout }) => {
      const duration = parseFloat(stdout.trim());
      const start = startTime ?? 0;
      const args: string[] = ["-y"];
      if (start > 0) {
        args.push("-ss", String(start));
      }
      args.push("-i", inputPath);
      if (duration - start > 8) {
        args.push("-t", "8");
      }
      args.push(
        "-c:v", "libx264",
        "-preset", "ultrafast",
        "-crf", "23",
        "-c:a", "aac",
        "-b:a", "128k",
        "-movflags", "+faststart",
        outputPath,
      );
      await execFileAsync("ffmpeg", args);
    });

    const result = fs.readFileSync(outputPath);
    return result;
  } finally {
    try { fs.unlinkSync(inputPath); } catch {}
    try { fs.unlinkSync(outputPath); } catch {}
  }
}

async function saveToStorage(
  bucketId: string,
  privateDir: string,
  buffer: Buffer,
  mimeType: string,
  ext: string
): Promise<string> {
  const fileId = generateId();
  const fileName = `${fileId}.${ext}`;
  const privateDirName = privateDir.split("/").slice(2).join("/");
  const objectName = `${privateDirName}/uploads/${fileName}`;
  const bucket = objectStorageClient.bucket(bucketId);
  const file = bucket.file(objectName);
  await file.save(buffer, { metadata: { contentType: mimeType }, contentType: mimeType });
  return `/objects/uploads/${fileName}`;
}

// ─── Upload ───────────────────────────────────────────────────────────────────

router.post("/upload", requireAuth, upload.single("file"), async (req: AuthRequest, res) => {
  try {
    const qtype = req.query.type;
    console.log(`[upload] type=${qtype} file=${req.file?.originalname} size=${req.file?.size} mime=${req.file?.mimetype}`);
    if (!req.file) {
      res.status(400).json({ error: "Файл не предоставлен" });
      return;
    }

    const bucketId = process.env.DEFAULT_OBJECT_STORAGE_BUCKET_ID;
    const privateDir = process.env.PRIVATE_OBJECT_DIR;
    if (!bucketId || !privateDir) {
      res.status(500).json({ error: "Хранилище не настроено" });
      return;
    }

    const isVideo = req.file.mimetype.startsWith("video/");
    // Skip 8s trim for video_note (circle messages) and story uploads — they have their own limits
    const skipTrim = req.query.type === "video_note" || req.query.type === "story";
    let fileBuffer = req.file.buffer;
    let ext = req.file.originalname.split(".").pop()?.toLowerCase() || "bin";
    let mimeType = req.file.mimetype;

    // Generate blurhash + thumbnail from original buffer (before re-encode for speed)
    let blurhash: string | null = null;
    let thumbData: string | null = null;
    if (isVideo) {
      const meta = await mediaMetaFromVideoBuffer(fileBuffer, ext);
      blurhash = meta.blurhash;
      thumbData = meta.thumbData;
    } else {
      const meta = await mediaMetaFromImageBuffer(fileBuffer);
      blurhash = meta.blurhash;
      thumbData = meta.thumbData;
    }

    if (isVideo && !skipTrim) {
      // Regular chat video upload. No duration limit, but if the client sent
      // explicit trim bounds (from the in-app video editor), apply them
      // server-side via ffmpeg before storing.
      const startSec = parseFloat((req.query.startTime as string) || "0") || 0;
      const endSec   = parseFloat((req.query.endTime   as string) || "0") || 0;
      const hasTrim  = endSec > startSec && endSec > 0;
      if (hasTrim) {
        const tmpDir = os.tmpdir();
        const inputPath = path.join(tmpDir, `input_${generateId()}.${ext}`);
        const outputPath = path.join(tmpDir, `output_${generateId()}.mp4`);
        try {
          fs.writeFileSync(inputPath, fileBuffer);
          // -ss before -i = fast input seek (snaps to nearest keyframe).
          // -t = duration of the slice. We re-encode to guarantee a clean cut
          // even when the start point isn't on a keyframe.
          const args: string[] = ["-y"];
          if (startSec > 0) args.push("-ss", String(startSec));
          args.push("-i", inputPath, "-t", String(endSec - startSec));
          args.push(
            "-c:v", "libx264", "-preset", "ultrafast", "-crf", "23",
            "-c:a", "aac", "-b:a", "128k",
            "-movflags", "+faststart",
            outputPath,
          );
          console.log(`[upload] chat video trim args: ${args.join(" ")}`);
          await execFileAsync("ffmpeg", args, { timeout: 120000 });
          fileBuffer = fs.readFileSync(outputPath);
          ext = "mp4";
          mimeType = "video/mp4";
        } catch (trimErr) {
          console.warn("[upload] chat video trim failed, sending original:", trimErr);
        } finally {
          try { fs.unlinkSync(inputPath); } catch {}
          try { fs.unlinkSync(outputPath); } catch {}
        }
      }
    } else if (isVideo && skipTrim) {
      const isVideoNote = qtype === "video_note";
      if (isVideoNote) {
        // Video notes (circles): stream-copy into MP4 container — no re-encode needed
        const tmpDir = os.tmpdir();
        const inputPath = path.join(tmpDir, `input_${generateId()}.${ext}`);
        const outputPath = path.join(tmpDir, `output_${generateId()}.mp4`);
        try {
          fs.writeFileSync(inputPath, fileBuffer);
          await execFileAsync("ffmpeg", [
            "-y", "-i", inputPath,
            "-c", "copy",
            "-movflags", "+faststart",
            outputPath,
          ], { timeout: 30000 });
          fileBuffer = fs.readFileSync(outputPath);
        } catch (copyErr) {
          console.warn("[upload] video_note stream copy failed, falling back to transcode:", copyErr);
          try {
            const inputPath2 = path.join(tmpDir, `input_${generateId()}.${ext}`);
            const outputPath2 = path.join(tmpDir, `output_${generateId()}.mp4`);
            fs.writeFileSync(inputPath2, fileBuffer);
            await execFileAsync("ffmpeg", [
              "-y", "-i", inputPath2,
              "-c:v", "libx264", "-preset", "ultrafast", "-crf", "23",
              "-c:a", "aac", "-b:a", "128k",
              "-movflags", "+faststart",
              outputPath2,
            ], { timeout: 60000 });
            fileBuffer = fs.readFileSync(outputPath2);
            try { fs.unlinkSync(inputPath2); } catch {}
            try { fs.unlinkSync(outputPath2); } catch {}
          } catch {
            console.warn("[upload] video_note transcode fallback also failed, using original buffer");
          }
        } finally {
          try { fs.unlinkSync(inputPath); } catch {}
          try { fs.unlinkSync(outputPath); } catch {}
        }
      } else {
        // Story uploads: optionally trim via fast input seeking
        const tmpDir = os.tmpdir();
        const inputPath = path.join(tmpDir, `input_${generateId()}.${ext}`);
        const outputPath = path.join(tmpDir, `output_${generateId()}.mp4`);
        try {
          fs.writeFileSync(inputPath, fileBuffer);

          const startSec = parseFloat((req.query.startTime as string) || "0") || 0;
          const endSec   = parseFloat((req.query.endTime   as string) || "0") || 0;
          const hasTrim  = endSec > startSec && endSec > 0;

          // Phone-camera videos can be 4K @ 60fps HDR/HEVC — too heavy for
          // expo-av on device. Downscale to ≤1080p, cap fps at 30, force
          // 8-bit yuv420p + bt709 so any HDR source is tone-mapped to SDR.
          const args: string[] = ["-y", "-i", inputPath];
          if (hasTrim && startSec > 0) args.push("-ss", String(startSec));
          if (hasTrim) args.push("-t", String(endSec - startSec));
          args.push(
            "-vf", "scale='if(gt(iw,ih),min(1920,iw),-2)':'if(gt(iw,ih),-2,min(1920,ih))':flags=lanczos,format=yuv420p",
            "-r", "30",
            "-pix_fmt", "yuv420p",
            "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
            "-c:v", "libx264", "-profile:v", "high", "-level", "4.0",
            "-preset", "ultrafast", "-crf", "23",
            "-c:a", "aac", "-b:a", "128k", "-ac", "2",
            "-movflags", "+faststart",
            outputPath,
          );

          console.log(`[upload] story remux args: ${args.join(" ")}`);
          await execFileAsync("ffmpeg", args, { timeout: 180000 });
          fileBuffer = fs.readFileSync(outputPath);
        } catch (remuxErr) {
          console.warn("[upload] story remux failed, falling back to transcode:", remuxErr);
          const inputPath2 = path.join(os.tmpdir(), `input_${generateId()}.${ext}`);
          const outputPath2 = path.join(os.tmpdir(), `output_${generateId()}.mp4`);
          try {
            fs.writeFileSync(inputPath2, req.file!.buffer);
            const startSec = parseFloat((req.query.startTime as string) || "0") || 0;
            const endSec   = parseFloat((req.query.endTime   as string) || "0") || 0;
            const hasTrim  = endSec > startSec && endSec > 0;
            const args2: string[] = ["-y", "-i", inputPath2];
            if (hasTrim && startSec > 0) args2.push("-ss", String(startSec));
            if (hasTrim) args2.push("-t", String(endSec - startSec));
            args2.push(
              "-vf", "scale='if(gt(iw,ih),min(1280,iw),-2)':'if(gt(iw,ih),-2,min(1280,ih))':flags=fast_bilinear,format=yuv420p",
              "-r", "30",
              "-pix_fmt", "yuv420p",
              "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
              "-c:v", "libx264", "-profile:v", "main", "-level", "4.0",
              "-preset", "ultrafast", "-crf", "28",
              "-c:a", "aac", "-b:a", "96k", "-ac", "2",
              "-movflags", "+faststart",
              outputPath2,
            );
            await execFileAsync("ffmpeg", args2, { timeout: 180000 });
            fileBuffer = fs.readFileSync(outputPath2);
          } finally {
            try { fs.unlinkSync(inputPath2); } catch {}
            try { fs.unlinkSync(outputPath2); } catch {}
          }
        } finally {
          try { fs.unlinkSync(inputPath); } catch {}
          try { fs.unlinkSync(outputPath); } catch {}
        }
      }
      ext = "mp4";
      mimeType = "video/mp4";
    }

    const [objectPath] = await Promise.all([
      saveToStorage(bucketId, privateDir, fileBuffer, mimeType, ext),
    ]);

    res.json({ objectPath, fileName: objectPath.split("/").pop(), blurhash, thumbData });
  } catch (err) {
    console.error("Upload error:", err);
    res.status(500).json({ error: "Ошибка загрузки файла" });
  }
});

// ─── Merge video segments (for circle recordings with camera flip) ────────────

router.post("/merge-video", requireAuth, async (req: AuthRequest, res) => {
  const { objectPaths } = req.body as { objectPaths: string[] };

  if (!Array.isArray(objectPaths) || objectPaths.length < 1) {
    res.status(400).json({ error: "objectPaths must be a non-empty array" });
    return;
  }

  // If only one segment, just return it as-is
  if (objectPaths.length === 1) {
    res.json({ objectPath: objectPaths[0] });
    return;
  }

  const bucketId = process.env.DEFAULT_OBJECT_STORAGE_BUCKET_ID;
  const privateDir = process.env.PRIVATE_OBJECT_DIR;
  if (!bucketId || !privateDir) {
    res.status(500).json({ error: "Хранилище не настроено" });
    return;
  }

  const tmpDir = os.tmpdir();
  const downloadedPaths: string[] = [];
  let concatListPath: string | null = null;
  let outputPath: string | null = null;

  try {
    // Download each segment from object storage to temp files
    for (const objectPath of objectPaths) {
      const localPath = path.join(tmpDir, `seg_${generateId()}.mp4`);
      const objectFile = await objectStorageService.getObjectEntityFile(objectPath);
      await new Promise<void>((resolve, reject) => {
        const ws = fs.createWriteStream(localPath);
        objectFile.createReadStream().pipe(ws);
        ws.on("finish", resolve);
        ws.on("error", reject);
      });
      downloadedPaths.push(localPath);
    }

    // Write FFmpeg concat list
    concatListPath = path.join(tmpDir, `concat_${generateId()}.txt`);
    const concatContent = downloadedPaths.map(f => `file '${f}'`).join("\n");
    fs.writeFileSync(concatListPath, concatContent);

    // Merge all segments into one mp4
    outputPath = path.join(tmpDir, `merged_${generateId()}.mp4`);
    await execFileAsync("ffmpeg", [
      "-y",
      "-f", "concat",
      "-safe", "0",
      "-i", concatListPath,
      "-c:v", "libx264",
      "-preset", "fast",
      "-crf", "23",
      "-c:a", "aac",
      "-b:a", "128k",
      "-movflags", "+faststart",
      outputPath,
    ]);

    // Upload merged file to object storage
    const mergedBuffer = fs.readFileSync(outputPath);
    const resultObjectPath = await saveToStorage(bucketId, privateDir, mergedBuffer, "video/mp4", "mp4");

    console.log(`[merge-video] merged ${objectPaths.length} segments → ${resultObjectPath}`);
    res.json({ objectPath: resultObjectPath });

  } catch (err) {
    console.error("[merge-video] error:", err);
    res.status(500).json({ error: "Ошибка слияния видео" });
  } finally {
    for (const f of downloadedPaths) { try { fs.unlinkSync(f); } catch {} }
    if (concatListPath) { try { fs.unlinkSync(concatListPath); } catch {} }
    if (outputPath) { try { fs.unlinkSync(outputPath); } catch {} }
  }
});

export default router;
