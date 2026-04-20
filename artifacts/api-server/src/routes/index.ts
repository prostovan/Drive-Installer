import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import usersRouter from "./users";
import chatsRouter from "./chats";
import messagesRouter from "./messages";
import callsRouter from "./calls";
import uploadRouter from "./upload";
import storageRouter from "./storage";
import adminRouter from "./admin";
import backupRouter from "./backup";
import storiesRouter from "./stories";
import sessionsRouter from "./sessions";
import stickersRouter from "./stickers";
import botsRouter from "./bots";

const router: IRouter = Router();

router.use(stickersRouter);
router.use(botsRouter);
router.use(healthRouter);
router.use(authRouter);
router.use(usersRouter);
router.use(chatsRouter);
router.use(messagesRouter);
router.use(callsRouter);
router.use(uploadRouter);
router.use(storageRouter);
router.use(adminRouter);
router.use("/backup", backupRouter);
router.use("/stories", storiesRouter);
router.use(sessionsRouter);

export default router;
