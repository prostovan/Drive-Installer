import sharp from "sharp";
import { encode } from "blurhash";
import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs";
import os from "os";
import path from "path";

const execFileAsync = promisify(execFile);

function generateTmpId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Generate a blurhash string from an image buffer.
 * Returns null on failure (never throws).
 */
export async function blurhashFromImageBuffer(buffer: Buffer): Promise<string | null> {
  try {
    const { data, info } = await sharp(buffer)
      .resize(128, 128, { fit: "inside" })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const hash = encode(
      new Uint8ClampedArray(data),
      info.width,
      info.height,
      6,
      5,
    );
    return hash;
  } catch {
    return null;
  }
}

/**
 * Generate a Telegram-style mini JPEG thumbnail from an image buffer.
 * Returns base64 data URI string (data:image/jpeg;base64,...), or null on failure.
 * The thumbnail is ~90px wide, quality 35 — small but recognizable.
 */
export async function thumbFromImageBuffer(buffer: Buffer): Promise<string | null> {
  try {
    const jpegBuffer = await sharp(buffer)
      .resize(90, 160, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 35, mozjpeg: false })
      .toBuffer();
    return `data:image/jpeg;base64,${jpegBuffer.toString("base64")}`;
  } catch {
    return null;
  }
}

/**
 * Extract first frame of a video and return its blurhash.
 * Returns null on failure.
 */
export async function blurhashFromVideoBuffer(buffer: Buffer, ext = "mp4"): Promise<string | null> {
  const tmpDir = os.tmpdir();
  const inputPath = path.join(tmpDir, `bh_in_${generateTmpId()}.${ext}`);
  const framePath = path.join(tmpDir, `bh_frame_${generateTmpId()}.jpg`);
  try {
    fs.writeFileSync(inputPath, buffer);
    await execFileAsync("ffmpeg", [
      "-y",
      "-ss", "0",
      "-i", inputPath,
      "-vframes", "1",
      "-q:v", "5",
      framePath,
    ], { timeout: 20000 });
    const frameBuffer = fs.readFileSync(framePath);
    return await blurhashFromImageBuffer(frameBuffer);
  } catch {
    return null;
  } finally {
    try { fs.unlinkSync(inputPath); } catch {}
    try { fs.unlinkSync(framePath); } catch {}
  }
}

/**
 * Extract first frame of a video and return blurhash + mini JPEG thumbnail.
 * Both operations share the same frame extraction for efficiency.
 * Returns { blurhash, thumbData } — either field may be null on failure.
 */
export async function mediaMetaFromVideoBuffer(
  buffer: Buffer,
  ext = "mp4"
): Promise<{ blurhash: string | null; thumbData: string | null }> {
  const tmpDir = os.tmpdir();
  const inputPath = path.join(tmpDir, `bh_in_${generateTmpId()}.${ext}`);
  const framePath = path.join(tmpDir, `bh_frame_${generateTmpId()}.jpg`);
  try {
    fs.writeFileSync(inputPath, buffer);
    await execFileAsync("ffmpeg", [
      "-y",
      "-ss", "0",
      "-i", inputPath,
      "-vframes", "1",
      "-q:v", "2",   // higher quality source frame → both thumb and blurhash benefit
      framePath,
    ], { timeout: 20000 });
    const frameBuffer = fs.readFileSync(framePath);
    const [blurhash, thumbData] = await Promise.all([
      blurhashFromImageBuffer(frameBuffer),
      thumbFromImageBuffer(frameBuffer),
    ]);
    return { blurhash, thumbData };
  } catch {
    return { blurhash: null, thumbData: null };
  } finally {
    try { fs.unlinkSync(inputPath); } catch {}
    try { fs.unlinkSync(framePath); } catch {}
  }
}

/**
 * Generate blurhash + thumbnail from image buffer in one call.
 */
export async function mediaMetaFromImageBuffer(
  buffer: Buffer
): Promise<{ blurhash: string | null; thumbData: string | null }> {
  const [blurhash, thumbData] = await Promise.all([
    blurhashFromImageBuffer(buffer),
    thumbFromImageBuffer(buffer),
  ]);
  return { blurhash, thumbData };
}
