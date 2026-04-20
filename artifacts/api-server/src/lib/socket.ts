import { Server as SocketIOServer } from "socket.io";
import { Server as HTTPServer } from "http";
import { verifyToken } from "./jwt";
import { db } from "@workspace/db";
import { messagesTable, usersTable, chatMembersTable, callsTable } from "@workspace/db/schema";
import { eq, ne, and, inArray, desc, sql } from "drizzle-orm";

let io: SocketIOServer | null = null;

export function getIo(): SocketIOServer | null {
  return io;
}

async function setUserOnline(userId: number, isOnline: boolean) {
  await db.update(usersTable).set({
    isOnline,
    lastSeen: isOnline ? undefined : new Date(),
    updatedAt: new Date(),
  }).where(eq(usersTable.id, userId));

  const memberships = await db.select({ chatId: chatMembersTable.chatId })
    .from(chatMembersTable)
    .where(eq(chatMembersTable.userId, userId));

  const chatIds = memberships.map(m => m.chatId);
  if (chatIds.length === 0) return;

  const otherMembers = await db.select({ userId: chatMembersTable.userId })
    .from(chatMembersTable)
    .where(and(
      inArray(chatMembersTable.chatId, chatIds),
      ne(chatMembersTable.userId, userId)
    ));

  const uniqueUserIds = [...new Set(otherMembers.map(m => m.userId))];

  if (io) {
    for (const uid of uniqueUserIds) {
      io.to(`user:${uid}`).emit("user_status", {
        userId,
        isOnline,
        lastSeen: isOnline ? null : new Date().toISOString(),
      });
    }
    io.to(`user:${userId}`).emit("user_status", {
      userId,
      isOnline,
      lastSeen: isOnline ? null : new Date().toISOString(),
    });
  }
}

export function initSocket(httpServer: HTTPServer) {
  io = new SocketIOServer(httpServer, {
    cors: { origin: "*", methods: ["GET", "POST"] },
    pingTimeout: 20000,   // Was 60s — detect disconnects in ~20s
    pingInterval: 10000,  // Was 25s — ping every 10s
  });

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error("Unauthorized"));
    const payload = verifyToken(token);
    if (!payload) return next(new Error("Invalid token"));
    (socket as any).userId = payload.userId;
    next();
  });

  io.on("connection", async (socket) => {
    const userId = (socket as any).userId as number;
    socket.join(`user:${userId}`);

    try {
      await setUserOnline(userId, true);
    } catch (e) {
      console.error("setUserOnline error:", e);
    }

    socket.on("join_chat", (chatId: number) => {
      socket.join(`chat:${chatId}`);
    });

    socket.on("leave_chat", (chatId: number) => {
      socket.leave(`chat:${chatId}`);
    });

    socket.on("mark_read", async ({ chatId }: { chatId: number }) => {
      try {
        const updated = await db.update(messagesTable)
          .set({ status: "read", updatedAt: new Date() })
          .where(and(
            eq(messagesTable.chatId, chatId),
            ne(messagesTable.senderId, userId),
          ))
          .returning({ id: messagesTable.id, senderId: messagesTable.senderId });

        const maxId = updated.length > 0 ? Math.max(...updated.map(m => m.id)) : null;
        if (maxId) {
          await db.execute(
            sql`UPDATE chat_members SET last_read_message_id = GREATEST(COALESCE(last_read_message_id,0), ${maxId}) WHERE chat_id = ${chatId} AND user_id = ${userId}`
          );
        } else {
          const latestMsg = await db.query.messagesTable.findFirst({
            where: eq(messagesTable.chatId, chatId),
            orderBy: [desc(messagesTable.createdAt)],
          });
          if (latestMsg) {
            await db.execute(
              sql`UPDATE chat_members SET last_read_message_id = GREATEST(COALESCE(last_read_message_id,0), ${latestMsg.id}) WHERE chat_id = ${chatId} AND user_id = ${userId}`
            );
          }
        }

        if (updated.length > 0) {
          io?.to(`chat:${chatId}`).emit("messages_read", { chatId, readerId: userId });
          const senderIds = [...new Set(updated.map(m => m.senderId))];
          for (const sid of senderIds) {
            io?.to(`user:${sid}`).emit("messages_read", { chatId, readerId: userId });
          }
        }
      } catch (e) {
        console.error("mark_read error:", e);
      }
    });

    socket.on("mark_delivered", async ({ chatId, messageId }: { chatId: number; messageId: number }) => {
      try {
        const [msg] = await db.update(messagesTable)
          .set({ status: "delivered", updatedAt: new Date() })
          .where(and(
            eq(messagesTable.id, messageId),
            ne(messagesTable.senderId, userId),
            eq(messagesTable.status, "sent"),
          ))
          .returning({ senderId: messagesTable.senderId });

        if (msg) {
          io?.to(`user:${msg.senderId}`).emit("message_delivered", { messageId, chatId });
        }
      } catch (e) {
        console.error("mark_delivered error:", e);
      }
    });

    socket.on("typing", ({ chatId, isTyping, typingType }: { chatId: number; isTyping: boolean; typingType?: string }) => {
      socket.to(`chat:${chatId}`).emit("user_typing", { chatId, userId, isTyping, typingType: typingType || "message" });
    });

    const pendingCallsMap = new Map<number, number>();

    socket.on("call_request", async ({ chatId, callType }: { chatId: number; callType: "audio" | "video" }) => {
      try {
        console.log(`[call_request] caller=${userId} chatId=${chatId} type=${callType}`);
        const members = await db.select({ userId: chatMembersTable.userId })
          .from(chatMembersTable)
          .where(and(eq(chatMembersTable.chatId, chatId), ne(chatMembersTable.userId, userId)));

        const caller = await db.query.usersTable.findFirst({ where: eq(usersTable.id, userId) });

        const receiverId = members[0]?.userId;
        if (receiverId) {
          try {
            const [callRecord] = await db.insert(callsTable).values({
              callerId: userId,
              receiverId,
              type: callType,
              status: "missed",
              startedAt: new Date(),
            }).returning({ id: callsTable.id });
            if (callRecord) pendingCallsMap.set(chatId, callRecord.id);
          } catch {}
        }

        console.log(`[call_request] sending to members:`, members.map(m => m.userId));
        for (const m of members) {
          io?.to(`user:${m.userId}`).emit("incoming_call", {
            chatId,
            callerId: userId,
            callerName: caller ? `${caller.firstName}${caller.lastName ? " " + caller.lastName : ""}` : "Пользователь",
            callerAvatar: caller?.avatarUrl ?? null,
            callType,
          });
        }
        console.log(`[call_request] incoming_call sent`);
      } catch (e) {
        console.error("call_request error:", e);
      }
    });

    socket.on("call_response", async ({ chatId, callerId, accepted }: { chatId: number; callerId: number; accepted: boolean }) => {
      io?.to(`user:${callerId}`).emit("call_response", { chatId, accepted, responderId: userId });
      if (accepted) {
        const callId = pendingCallsMap.get(chatId);
        if (callId) {
          try {
            await db.update(callsTable)
              .set({ status: "answered" })
              .where(eq(callsTable.id, callId));
          } catch {}
        }
      }
    });

    socket.on("call_end", async ({ chatId, duration, callType, missed }: { chatId: number; duration: number; callType: string; missed?: boolean }) => {
      try {
        const members = await db.select({ userId: chatMembersTable.userId })
          .from(chatMembersTable)
          .where(and(eq(chatMembersTable.chatId, chatId), ne(chatMembersTable.userId, userId)));

        for (const m of members) {
          io?.to(`user:${m.userId}`).emit("call_ended", { chatId, duration, missed });
        }

        const callId = pendingCallsMap.get(chatId);
        if (callId) {
          try {
            await db.update(callsTable)
              .set({
                status: missed ? "missed" : "answered",
                duration: duration || 0,
                endedAt: new Date(),
              })
              .where(eq(callsTable.id, callId));
            pendingCallsMap.delete(chatId);
          } catch {}
        }

        const content = missed
          ? JSON.stringify({ callType: callType || "audio", status: "missed" })
          : JSON.stringify({ callType: callType || "audio", status: "answered", duration: duration || 0 });

        const [msg] = await db.insert(messagesTable).values({
          chatId,
          senderId: userId,
          content,
          type: "call" as any,
          status: "sent",
        }).returning();

        const sender = await db.query.usersTable.findFirst({ where: eq(usersTable.id, userId) });

        const fullMsg = { ...msg, sender };
        io?.to(`chat:${chatId}`).emit("new_message", fullMsg);
        for (const m of members) {
          io?.to(`user:${m.userId}`).emit("new_message", fullMsg);
        }
        io?.to(`user:${userId}`).emit("new_message", fullMsg);
      } catch (e) {
        console.error("call_end error:", e);
      }
    });

    socket.on("call_missed", async ({ chatId, callType }: { chatId: number; callType: string }) => {
      try {
        const members = await db.select({ userId: chatMembersTable.userId })
          .from(chatMembersTable)
          .where(and(eq(chatMembersTable.chatId, chatId), ne(chatMembersTable.userId, userId)));

        io?.to(`chat:${chatId}`).emit("call_ended", { chatId, missed: true });
        for (const m of members) {
          io?.to(`user:${m.userId}`).emit("call_ended", { chatId, missed: true });
        }

        const callId = pendingCallsMap.get(chatId);
        if (callId) {
          try {
            await db.update(callsTable)
              .set({ status: "missed", endedAt: new Date() })
              .where(eq(callsTable.id, callId));
            pendingCallsMap.delete(chatId);
          } catch {}
        }

        const content = JSON.stringify({ callType: callType || "audio", status: "missed" });
        const [msg] = await db.insert(messagesTable).values({
          chatId,
          senderId: userId,
          content,
          type: "call" as any,
          status: "sent",
        }).returning();

        const sender = await db.query.usersTable.findFirst({ where: eq(usersTable.id, userId) });
        const fullMsg = { ...msg, sender };

        io?.to(`chat:${chatId}`).emit("new_message", fullMsg);
        for (const m of members) {
          io?.to(`user:${m.userId}`).emit("new_message", fullMsg);
        }
        io?.to(`user:${userId}`).emit("new_message", fullMsg);
      } catch (e) {
        console.error("call_missed error:", e);
      }
    });

    // Cache chat members per call with 30s TTL — avoids DB hit on every chunk
    const chatMembersCache = new Map<number, { ids: number[]; expiry: number }>();
    socket.on("audio_chunk", async ({ chatId, data, ext }: { chatId: number; data: string; ext?: string }) => {
      try {
        const now = Date.now();
        const cached = chatMembersCache.get(chatId);
        let memberIds: number[];
        if (cached && cached.expiry > now) {
          memberIds = cached.ids;
        } else {
          const rows = await db.select({ userId: chatMembersTable.userId })
            .from(chatMembersTable)
            .where(and(eq(chatMembersTable.chatId, chatId), ne(chatMembersTable.userId, userId)));
          memberIds = rows.map(r => r.userId);
          chatMembersCache.set(chatId, { ids: memberIds, expiry: now + 30_000 });
        }
        for (const mid of memberIds) {
          io?.to(`user:${mid}`).emit("audio_chunk", { data, ext, fromUserId: userId });
        }
      } catch {
        socket.to(`chat:${chatId}`).emit("audio_chunk", { data, ext, fromUserId: userId });
      }
    });

    socket.on("webrtc_offer", ({ chatId, sdp }: { chatId: number; sdp: any }) => {
      socket.to(`chat:${chatId}`).emit("webrtc_offer", { sdp, fromUserId: userId });
    });

    socket.on("webrtc_answer", ({ chatId, sdp }: { chatId: number; sdp: any }) => {
      socket.to(`chat:${chatId}`).emit("webrtc_answer", { sdp, fromUserId: userId });
    });

    socket.on("webrtc_ice", ({ chatId, candidate }: { chatId: number; candidate: any }) => {
      socket.to(`chat:${chatId}`).emit("webrtc_ice", { candidate, fromUserId: userId });
    });

    // Peer announces it is ready to negotiate WebRTC (web-only callers).
    // Initiator waits for this before sending the offer to avoid losing it
    // when the answerer hasn't created RTCPeerConnection yet.
    socket.on("webrtc_ready", ({ chatId }: { chatId: number }) => {
      socket.to(`chat:${chatId}`).emit("webrtc_ready", { fromUserId: userId });
    });

    // Either side bails out of WebRTC (peer is mobile / fallback to chunked).
    socket.on("webrtc_bye", ({ chatId }: { chatId: number }) => {
      socket.to(`chat:${chatId}`).emit("webrtc_bye", { fromUserId: userId });
    });

    socket.on("disconnect", async () => {
      const sockets = await io?.in(`user:${userId}`).fetchSockets();
      if (!sockets || sockets.length === 0) {
        try {
          await setUserOnline(userId, false);
        } catch (e) {
          console.error("setUserOffline error:", e);
        }
      }
    });
  });

  return io;
}
