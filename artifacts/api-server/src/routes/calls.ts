import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { callsTable, usersTable } from "@workspace/db/schema";
import { eq, or, desc } from "drizzle-orm";
import { formatUser } from "./auth";
import { getTargetsWhereViewerIsContact } from "../lib/privacy";
import { requireAuth, type AuthRequest } from "../middlewares/auth";

const router: IRouter = Router();

router.get("/calls", requireAuth, async (req: AuthRequest, res) => {
  try {
    const currentUserId = req.userId!;

    const calls = await db.select().from(callsTable)
      .where(or(eq(callsTable.callerId, currentUserId), eq(callsTable.receiverId, currentUserId)))
      .orderBy(desc(callsTable.createdAt))
      .limit(50);

    const otherIds = [...new Set(calls.flatMap(c => [c.callerId, c.receiverId]))].filter(id => id !== currentUserId);
    const contactSet = await getTargetsWhereViewerIsContact(currentUserId, otherIds);
    const fmt = (u: any) => u ? formatUser(u, currentUserId, { viewerIsContact: contactSet.has(u.id) }) : null;
    const formatted = await Promise.all(calls.map(async (c) => {
      const caller = await db.query.usersTable.findFirst({ where: eq(usersTable.id, c.callerId) });
      const receiver = await db.query.usersTable.findFirst({ where: eq(usersTable.id, c.receiverId) });
      return {
        id: c.id,
        callerId: c.callerId,
        receiverId: c.receiverId,
        caller: fmt(caller),
        receiver: fmt(receiver),
        type: c.type,
        status: c.status,
        duration: c.duration,
        startedAt: c.startedAt,
        endedAt: c.endedAt,
        createdAt: c.createdAt,
      };
    }));

    res.json(formatted);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/calls", requireAuth, async (req: AuthRequest, res) => {
  try {
    const currentUserId = req.userId!;
    const { userId, type } = req.body;

    const [call] = await db.insert(callsTable).values({
      callerId: currentUserId,
      receiverId: userId,
      type,
      status: "missed",
      startedAt: new Date(),
    }).returning();

    const caller = await db.query.usersTable.findFirst({ where: eq(usersTable.id, call.callerId) });
    const receiver = await db.query.usersTable.findFirst({ where: eq(usersTable.id, call.receiverId) });

    const otherIds = [call.callerId, call.receiverId].filter(id => id !== currentUserId);
    const contactSet = await getTargetsWhereViewerIsContact(currentUserId, otherIds);
    const fmt = (u: any) => u ? formatUser(u, currentUserId, { viewerIsContact: contactSet.has(u.id) }) : null;

    res.json({
      id: call.id,
      callerId: call.callerId,
      receiverId: call.receiverId,
      caller: fmt(caller),
      receiver: fmt(receiver),
      type: call.type,
      status: call.status,
      duration: call.duration,
      startedAt: call.startedAt,
      endedAt: call.endedAt,
      createdAt: call.createdAt,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
