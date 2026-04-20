import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { usersTable, contactsTable, blocksTable, pushTokensTable, userAvatarsTable, chatsTable, reportsTable } from "@workspace/db/schema";
import { eq, ilike, ne, and, desc, isNotNull } from "drizzle-orm";
import { formatUser } from "./auth";
import { requireAuth, type AuthRequest } from "../middlewares/auth";
import { getIo } from "../lib/socket";
import { getTargetsWhereViewerIsContact, isViewerContactOf } from "../lib/privacy";

const router: IRouter = Router();

/** Emit user_updated to all clients with privacy applied per-recipient. */
async function broadcastUserUpdated(updated: any) {
  const io = getIo();
  if (!io) return;
  // Target's contacts (rows where userId=target.id) get full visibility.
  const contactRows = await db
    .select({ contactUserId: contactsTable.contactUserId })
    .from(contactsTable)
    .where(eq(contactsTable.userId, updated.id));
  const privilegedRooms = new Set<string>([`user:${updated.id}`]);
  for (const r of contactRows) {
    if (r.contactUserId === updated.id) continue;
    privilegedRooms.add(`user:${r.contactUserId}`);
  }
  // Public payload (no viewer): privacy fields default to "everyone" only.
  // Emit public to everyone EXCEPT target & contacts to avoid overwrite races.
  const publicPayload = formatUser(updated);
  io.except(Array.from(privilegedRooms)).emit("user_updated", publicPayload);
  // Self always sees own data fully.
  io.to(`user:${updated.id}`).emit("user_updated", formatUser(updated, updated.id));
  for (const r of contactRows) {
    if (r.contactUserId === updated.id) continue;
    io.to(`user:${r.contactUserId}`).emit(
      "user_updated",
      formatUser(updated, r.contactUserId, { viewerIsContact: true }),
    );
  }
}

export { broadcastUserUpdated };

router.get("/users/search", requireAuth, async (req: AuthRequest, res) => {
  try {
    const raw = (req.query.q as string || "").trim();
    const q = raw.startsWith("@") ? raw.slice(1) : raw;
    if (!q) { res.json([]); return; }

    // Users are searchable by username only (privacy: name is not searchable)
    const users = await db.select().from(usersTable).where(
      and(
        ne(usersTable.id, req.userId!),
        isNotNull(usersTable.username),
        ilike(usersTable.username, `%${q}%`)
      )
    ).limit(20);

    const contactSet = await getTargetsWhereViewerIsContact(req.userId, users.map(u => u.id));
    res.json(users.map(u => formatUser(u, req.userId, { viewerIsContact: contactSet.has(u.id) })));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/users/me", requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await db.query.usersTable.findFirst({ where: eq(usersTable.id, req.userId!) });
    if (!user) { res.status(404).json({ error: "Не найден" }); return; }
    res.json(formatUser(user, req.userId));
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.put("/users/me", requireAuth, async (req: AuthRequest, res) => {
  try {
    const { firstName, lastName, username, bio, avatarUrl, avatarVideoUrl, phone, profileColor, profileEmoji } = req.body;

    let cleanUsername: string | undefined;
    if (username !== undefined) {
      cleanUsername = username.toLowerCase();
      if (!/^[a-z0-9_]{3,32}$/.test(cleanUsername!)) {
        res.status(400).json({ error: "Юзернейм: только буквы, цифры и _ (3-32 символа)" });
        return;
      }
      const existing = await db.query.usersTable.findFirst({ where: ilike(usersTable.username, cleanUsername!) });
      if (existing && existing.id !== req.userId) {
        res.status(409).json({ error: "Этот юзернейм уже занят" });
        return;
      }
      const existingChat = await db.query.chatsTable.findFirst({ where: ilike(chatsTable.username, cleanUsername!) });
      if (existingChat) {
        res.status(409).json({ error: "Этот юзернейм уже занят" });
        return;
      }
    }

    const {
      phonePrivacy, onlinePrivacy, avatarPrivacy, bioPrivacy,
      videoPrivacy, storiesPrivacy, searchPrivacy, callPrivacy, voicePrivacy,
    } = req.body;

    const validLevel = (v: any) =>
      v === "everyone" || v === "contacts" || v === "nobody";

    const updates: any = { updatedAt: new Date() };
    if (firstName !== undefined) updates.firstName = firstName;
    if (lastName !== undefined) updates.lastName = lastName;
    if (cleanUsername !== undefined) updates.username = cleanUsername;
    if (bio !== undefined) updates.bio = bio;
    if (avatarUrl !== undefined) updates.avatarUrl = avatarUrl;
    if (avatarVideoUrl !== undefined) updates.avatarVideoUrl = avatarVideoUrl;
    if (phone !== undefined) updates.phone = phone;
    if (validLevel(phonePrivacy))   updates.phonePrivacy   = phonePrivacy;
    if (validLevel(onlinePrivacy))  updates.onlinePrivacy  = onlinePrivacy;
    if (validLevel(avatarPrivacy))  updates.avatarPrivacy  = avatarPrivacy;
    if (validLevel(bioPrivacy))     updates.bioPrivacy     = bioPrivacy;
    if (validLevel(videoPrivacy))   updates.videoPrivacy   = videoPrivacy;
    if (validLevel(storiesPrivacy)) updates.storiesPrivacy = storiesPrivacy;
    if (validLevel(searchPrivacy))  updates.searchPrivacy  = searchPrivacy;
    if (validLevel(callPrivacy))    updates.callPrivacy    = callPrivacy;
    if (validLevel(voicePrivacy))   updates.voicePrivacy   = voicePrivacy;
    if (profileColor !== undefined) updates.profileColor = profileColor;
    if (profileEmoji !== undefined) updates.profileEmoji = profileEmoji;

    const [updated] = await db.update(usersTable).set(updates).where(eq(usersTable.id, req.userId!)).returning();
    await broadcastUserUpdated(updated);
    res.json(formatUser(updated, req.userId));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.put("/users/bot", requireAuth, async (req: AuthRequest, res) => {
  try {
    const HOMISCR_USER_ID = 2;
    const BOT_USER_ID = 6;
    if (req.userId !== HOMISCR_USER_ID) {
      res.status(403).json({ error: "Нет доступа" }); return;
    }
    const { firstName, lastName, bio, avatarUrl } = req.body;
    const updates: any = { updatedAt: new Date() };
    if (firstName !== undefined) updates.firstName = firstName;
    if (lastName !== undefined) updates.lastName = lastName;
    if (bio !== undefined) updates.bio = bio;
    if (avatarUrl !== undefined) updates.avatarUrl = avatarUrl;
    const [updated] = await db.update(usersTable).set(updates).where(eq(usersTable.id, BOT_USER_ID)).returning();
    res.json(formatUser(updated));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.put("/users/support-bot", requireAuth, async (req: AuthRequest, res) => {
  try {
    const HOMISCR_USER_ID = 2;
    const SUPPORT_BOT_USER_ID = 8;
    if (req.userId !== HOMISCR_USER_ID) {
      res.status(403).json({ error: "Нет доступа" }); return;
    }
    const { firstName, lastName, bio, avatarUrl } = req.body;
    const updates: any = { updatedAt: new Date() };
    if (firstName !== undefined) updates.firstName = firstName;
    if (lastName !== undefined) updates.lastName = lastName;
    if (bio !== undefined) updates.bio = bio;
    if (avatarUrl !== undefined) updates.avatarUrl = avatarUrl;
    const [updated] = await db.update(usersTable).set(updates).where(eq(usersTable.id, SUPPORT_BOT_USER_ID)).returning();
    res.json(formatUser(updated));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/users/by-username/:username", requireAuth, async (req: AuthRequest, res) => {
  try {
    const username = String(req.params.username).toLowerCase();
    const user = await db.query.usersTable.findFirst({ where: ilike(usersTable.username, username) });
    if (!user) { res.status(404).json({ error: "Пользователь не найден" }); return; }
    const viewerIsContact = await isViewerContactOf(req.userId, user.id);
    res.json(formatUser(user, req.userId, { viewerIsContact }));
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/users/:userId/avatars", requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = parseInt(String(req.params.userId));
    const target = await db.query.usersTable.findFirst({ where: eq(usersTable.id, userId) });
    if (!target) { res.json([]); return; }
    const isSelf = req.userId === userId;
    const isBot = (target as any).isBot === true;
    const level = (target as any).avatarPrivacy ?? "everyone";
    let allowed = isSelf || isBot || level === "everyone";
    if (!allowed && level === "contacts") {
      allowed = await isViewerContactOf(req.userId, userId);
    }
    if (!allowed) { res.json([]); return; }
    const avatars = await db.select().from(userAvatarsTable)
      .where(eq(userAvatarsTable.userId, userId))
      .orderBy(desc(userAvatarsTable.createdAt));
    res.json(avatars);
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/users/:userId", requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = parseInt(String(req.params.userId));
    const user = await db.query.usersTable.findFirst({ where: eq(usersTable.id, userId) });
    if (!user) { res.status(404).json({ error: "Не найден" }); return; }
    const viewerIsContact = await isViewerContactOf(req.userId, userId);
    res.json(formatUser(user, req.userId, { viewerIsContact }));
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

function serializeContact(c: any, user: any, viewerId?: number, viewerIsContact = false) {
  return {
    id: c.id,
    userId: c.userId,
    contactUserId: c.contactUserId,
    customFirstName: c.customFirstName ?? null,
    customLastName: c.customLastName ?? null,
    customAvatarUrl: c.customAvatarUrl ?? null,
    note: c.note ?? null,
    showPhone: c.showPhone ?? true,
    user: user ? formatUser(user, viewerId, { viewerIsContact }) : null,
    createdAt: c.createdAt,
  };
}

router.get("/contacts", requireAuth, async (req: AuthRequest, res) => {
  try {
    const contacts = await db.query.contactsTable.findMany({
      where: eq(contactsTable.userId, req.userId!),
      with: { user: true },
    });
    const targetIds = contacts.map((c: any) => c.contactUserId).filter((id: number) => id !== req.userId);
    const contactSet = await getTargetsWhereViewerIsContact(req.userId, targetIds);
    res.json(contacts.map(c => serializeContact(c, (c as any).user, req.userId, contactSet.has(c.contactUserId))));
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/contacts", requireAuth, async (req: AuthRequest, res) => {
  try {
    const { userId, customFirstName, customLastName, customAvatarUrl, note, showPhone } = req.body;
    const trim = (v: any) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
    const overrides = {
      customFirstName: trim(customFirstName),
      customLastName: trim(customLastName),
      customAvatarUrl: trim(customAvatarUrl),
      note: trim(note),
      showPhone: typeof showPhone === "boolean" ? showPhone : true,
    };
    const existing = await db.query.contactsTable.findFirst({
      where: and(eq(contactsTable.userId, req.userId!), eq(contactsTable.contactUserId, userId)),
    });
    let contact;
    if (existing) {
      [contact] = await db.update(contactsTable)
        .set(overrides)
        .where(eq(contactsTable.id, existing.id))
        .returning();
    } else {
      [contact] = await db.insert(contactsTable).values({
        userId: req.userId!, contactUserId: userId, ...overrides,
      }).returning();
    }
    const user = await db.query.usersTable.findFirst({ where: eq(usersTable.id, userId) });
    res.json(serializeContact(contact, user));
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.patch("/contacts/:contactUserId", requireAuth, async (req: AuthRequest, res) => {
  try {
    const contactUserId = parseInt(String(req.params.contactUserId));
    const { customFirstName, customLastName, customAvatarUrl, note, showPhone } = req.body;
    const trim = (v: any) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
    const patch: any = {};
    if (customFirstName !== undefined) patch.customFirstName = trim(customFirstName);
    if (customLastName !== undefined) patch.customLastName = trim(customLastName);
    if (customAvatarUrl !== undefined) patch.customAvatarUrl = trim(customAvatarUrl);
    if (note !== undefined) patch.note = trim(note);
    if (typeof showPhone === "boolean") patch.showPhone = showPhone;
    const [contact] = await db.update(contactsTable)
      .set(patch)
      .where(and(eq(contactsTable.userId, req.userId!), eq(contactsTable.contactUserId, contactUserId)))
      .returning();
    if (!contact) { res.status(404).json({ error: "Контакт не найден" }); return; }
    const user = await db.query.usersTable.findFirst({ where: eq(usersTable.id, contactUserId) });
    res.json(serializeContact(contact, user));
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.delete("/contacts/:contactUserId", requireAuth, async (req: AuthRequest, res) => {
  try {
    const contactUserId = parseInt(String(req.params.contactUserId));
    await db.delete(contactsTable).where(
      and(eq(contactsTable.userId, req.userId!), eq(contactsTable.contactUserId, contactUserId))
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/blocks", requireAuth, async (req: AuthRequest, res) => {
  try {
    const rows = await db.select().from(blocksTable).where(eq(blocksTable.blockerUserId, req.userId!));
    const users = await Promise.all(
      rows.map(async (r) => {
        const u = await db.query.usersTable.findFirst({ where: eq(usersTable.id, r.blockedUserId) });
        return u ? formatUser(u) : null;
      })
    );
    res.json(users.filter(Boolean));
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/blocks/check/:targetUserId", requireAuth, async (req: AuthRequest, res) => {
  try {
    const targetUserId = parseInt(String(req.params.targetUserId));
    const iBlockedThem = await db.query.blocksTable.findFirst({
      where: and(eq(blocksTable.blockerUserId, req.userId!), eq(blocksTable.blockedUserId, targetUserId)),
    });
    const theyBlockedMe = await db.query.blocksTable.findFirst({
      where: and(eq(blocksTable.blockerUserId, targetUserId), eq(blocksTable.blockedUserId, req.userId!)),
    });
    res.json({
      iBlockedThem: !!iBlockedThem,
      theyBlockedMe: !!theyBlockedMe,
    });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/blocks", requireAuth, async (req: AuthRequest, res) => {
  try {
    const { userId } = req.body;
    await db.insert(blocksTable).values({
      blockerUserId: req.userId!,
      blockedUserId: userId,
    }).onConflictDoNothing();
    const io = getIo();
    if (io) {
      io.to(`user:${userId}`).emit("user_blocked", { blockerUserId: req.userId });
    }
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.delete("/blocks/:targetUserId", requireAuth, async (req: AuthRequest, res) => {
  try {
    const targetUserId = parseInt(String(req.params.targetUserId));
    await db.delete(blocksTable).where(
      and(eq(blocksTable.blockerUserId, req.userId!), eq(blocksTable.blockedUserId, targetUserId))
    );
    const io = getIo();
    if (io) {
      io.to(`user:${targetUserId}`).emit("user_unblocked", { blockerUserId: req.userId });
    }
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/push-tokens", requireAuth, async (req: AuthRequest, res) => {
  try {
    const { token, platform } = req.body;
    if (!token) { res.status(400).json({ error: "Токен не указан" }); return; }
    const plat = platform || "unknown";
    // Удаляем этот токен у ЛЮБОГО пользователя (устройство сменило аккаунт)
    await db.delete(pushTokensTable).where(eq(pushTokensTable.token, token));
    await db.insert(pushTokensTable).values({
      userId: req.userId!,
      token,
      platform: plat,
    });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.delete("/push-tokens", requireAuth, async (req: AuthRequest, res) => {
  try {
    const { token } = req.body;
    if (token) {
      await db.delete(pushTokensTable).where(
        and(eq(pushTokensTable.userId, req.userId!), eq(pushTokensTable.token, token))
      );
    } else {
      await db.delete(pushTokensTable).where(eq(pushTokensTable.userId, req.userId!));
    }
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/users/me/avatars", requireAuth, async (req: AuthRequest, res) => {
  try {
    const avatars = await db.select().from(userAvatarsTable)
      .where(eq(userAvatarsTable.userId, req.userId!))
      .orderBy(desc(userAvatarsTable.createdAt));
    res.json(avatars);
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/users/me/avatars", requireAuth, async (req: AuthRequest, res) => {
  try {
    const { avatarUrl } = req.body;
    if (!avatarUrl) { res.status(400).json({ error: "URL не указан" }); return; }
    await db.update(userAvatarsTable)
      .set({ isMain: false })
      .where(eq(userAvatarsTable.userId, req.userId!));
    const [avatar] = await db.insert(userAvatarsTable).values({
      userId: req.userId!,
      avatarUrl,
      isMain: true,
    }).returning();
    const [updatedUser] = await db.update(usersTable).set({ avatarUrl, updatedAt: new Date() }).where(eq(usersTable.id, req.userId!)).returning();
    if (updatedUser) await broadcastUserUpdated(updatedUser);
    res.json(avatar);
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.put("/users/me/avatars/:avatarId/main", requireAuth, async (req: AuthRequest, res) => {
  try {
    const avatarId = parseInt(String(req.params.avatarId));
    const avatar = await db.query.userAvatarsTable.findFirst({
      where: and(eq(userAvatarsTable.id, avatarId), eq(userAvatarsTable.userId, req.userId!)),
    });
    if (!avatar) { res.status(404).json({ error: "Не найдено" }); return; }
    await db.update(userAvatarsTable).set({ isMain: false }).where(eq(userAvatarsTable.userId, req.userId!));
    await db.update(userAvatarsTable).set({ isMain: true }).where(eq(userAvatarsTable.id, avatarId));
    const [updatedUser] = await db.update(usersTable).set({ avatarUrl: avatar.avatarUrl, updatedAt: new Date() }).where(eq(usersTable.id, req.userId!)).returning();
    if (updatedUser) await broadcastUserUpdated(updatedUser);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.delete("/users/me/avatars/:avatarId", requireAuth, async (req: AuthRequest, res) => {
  try {
    const avatarId = parseInt(String(req.params.avatarId));
    const avatar = await db.query.userAvatarsTable.findFirst({
      where: and(eq(userAvatarsTable.id, avatarId), eq(userAvatarsTable.userId, req.userId!)),
    });
    if (!avatar) { res.status(404).json({ error: "Не найдено" }); return; }
    await db.delete(userAvatarsTable).where(eq(userAvatarsTable.id, avatarId));
    if (avatar.isMain) {
      const next = await db.query.userAvatarsTable.findFirst({
        where: eq(userAvatarsTable.userId, req.userId!),
        orderBy: [desc(userAvatarsTable.createdAt)],
      });
      let updatedUser;
      if (next) {
        await db.update(userAvatarsTable).set({ isMain: true }).where(eq(userAvatarsTable.id, next.id));
        [updatedUser] = await db.update(usersTable).set({ avatarUrl: next.avatarUrl, updatedAt: new Date() }).where(eq(usersTable.id, req.userId!)).returning();
      } else {
        [updatedUser] = await db.update(usersTable).set({ avatarUrl: null, updatedAt: new Date() }).where(eq(usersTable.id, req.userId!)).returning();
      }
      if (updatedUser) await broadcastUserUpdated(updatedUser);
    }
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/users/:userId/report", requireAuth, async (req: AuthRequest, res) => {
  try {
    const targetUserId = parseInt(String(req.params.userId));
    const { reason, comment } = req.body;
    if (!targetUserId || !reason) { res.status(400).json({ error: "Не хватает данных" }); return; }
    const validReasons = ["spam", "violence", "fake", "fraud", "drugs", "illegal", "offensive", "harassment", "threats", "copyright", "other"];
    if (!validReasons.includes(reason)) { res.status(400).json({ error: "Неверная причина" }); return; }
    await db.insert(reportsTable).values({
      reporterUserId: req.userId!,
      targetType: "user",
      targetUserId,
      reason,
      comment: comment?.trim() || null,
    });
    console.log(`[Report] user=${req.userId} reported user=${targetUserId} reason=${reason}`);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/appeals", requireAuth, async (req: AuthRequest, res) => {
  try {
    const { message } = req.body;
    if (!message?.trim()) { res.status(400).json({ error: "Текст апелляции обязателен" }); return; }
    console.log(`[Appeal] userId=${req.userId} message="${message.trim()}"`);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

export default router;
