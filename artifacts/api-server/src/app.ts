import express, { type Express } from "express";
import cors from "cors";
import { createServer } from "http";
import { initSocket } from "./lib/socket";
import router from "./routes";
import botsRouter from "./routes/bots";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app: Express = express();

app.use(cors({ origin: "*" }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/static", express.static(path.join(__dirname, "../public")));

app.use(botsRouter);
app.use("/api", router);

const httpServer = createServer(app);
initSocket(httpServer);

export { httpServer };
export default app;
