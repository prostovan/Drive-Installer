import { Router, type IRouter, type Request, type Response } from "express";
import { ObjectStorageService, ObjectNotFoundError } from "../lib/objectStorage";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

router.get("/storage/objects/*path", async (req: Request, res: Response) => {
  try {
    const pathParam = (req.params as any).path;
    const objectPath = `/objects/${Array.isArray(pathParam) ? pathParam.join("/") : pathParam}`;
    const objectFile = await objectStorageService.getObjectEntityFile(objectPath);

    const [metadata] = await objectFile.getMetadata();
    const contentType = (metadata.contentType as string) || "application/octet-stream";
    const totalSize = parseInt(String(metadata.size) || "0");
    const rangeHeader = req.headers.range;

    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Content-Type", contentType);
    res.setHeader("Cache-Control", "private, max-age=604800, immutable");

    if (rangeHeader && totalSize > 0) {
      const match = rangeHeader.replace(/bytes=/, "").split("-");
      const start = parseInt(match[0], 10);
      const end = match[1] ? Math.min(parseInt(match[1], 10), totalSize - 1) : totalSize - 1;
      const chunkSize = end - start + 1;

      res.status(206);
      res.setHeader("Content-Range", `bytes ${start}-${end}/${totalSize}`);
      res.setHeader("Content-Length", String(chunkSize));

      objectFile.createReadStream({ start, end }).pipe(res);
    } else {
      if (totalSize > 0) {
        res.setHeader("Content-Length", String(totalSize));
      }
      objectFile.createReadStream().pipe(res);
    }
  } catch (err) {
    if (err instanceof ObjectNotFoundError) {
      res.status(404).json({ error: "Файл не найден" });
    } else {
      console.error("Storage serve error:", err);
      res.status(500).json({ error: "Ошибка сервера" });
    }
  }
});

export default router;
