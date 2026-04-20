import { Router } from "express";
import { gunzipSync } from "zlib";

const router = Router();

const ALLOWED_ORIGIN = "https://data.chpic.su/";
const MAX_CACHE = 600;

const jsonCache = new Map<string, string>();

function pruneCache() {
  if (jsonCache.size > MAX_CACHE) {
    const firstKey = jsonCache.keys().next().value;
    if (firstKey) jsonCache.delete(firstKey);
  }
}

router.get("/sticker-proxy", async (req, res) => {
  const { url } = req.query;
  if (!url || typeof url !== "string" || !url.startsWith(ALLOWED_ORIGIN)) {
    return void res.status(400).json({ error: "Invalid or disallowed URL" });
  }

  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "public, max-age=604800");
  res.setHeader("Access-Control-Allow-Origin", "*");

  if (jsonCache.has(url)) {
    res.send(jsonCache.get(url)); return;
  }

  try {
    const response = await fetch(url);
    if (!response.ok) {
      return void res.status(502).json({ error: "Upstream error", status: response.status });
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    const decompressed = gunzipSync(buffer);
    const jsonStr = decompressed.toString("utf8");

    pruneCache();
    jsonCache.set(url, jsonStr);

    res.send(jsonStr);
  } catch (err: any) {
    res.status(500).json({ error: "Failed to process sticker", detail: err?.message });
  }
});

export default router;
