import { pgTable, text, serial, boolean, timestamp, integer, pgEnum, uniqueIndex, jsonb } from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";

export const chatTypeEnum = pgEnum("chat_type", ["direct", "group", "channel", "saved"]);
export const memberRoleEnum = pgEnum("member_role", ["member", "admin", "owner"]);
export const messageTypeEnum = pgEnum("message_type", ["text", "image", "video", "video_note", "audio", "document", "sticker", "gif", "album", "call"]);
export const messageStatusEnum = pgEnum("message_status", ["sent", "delivered", "read"]);
export const callTypeEnum = pgEnum("call_type", ["audio", "video"]);
export const callStatusEnum = pgEnum("call_status", ["missed", "answered", "declined", "ongoing"]);

export const chatsTable = pgTable("chats", {
  id: serial("id").primaryKey(),
  type: chatTypeEnum("type").notNull(),
  name: text("name"),
  username: text("username").unique(),
  description: text("description"),
  avatarUrl: text("avatar_url"),
  avatarBlurhash: text("avatar_blurhash"),
  isVerified: boolean("is_verified").notNull().default(false),
  isScam: boolean("is_scam").notNull().default(false),
  isPinned: boolean("is_pinned").notNull().default(false),
  isArchived: boolean("is_archived").notNull().default(false),
  isPrivate: boolean("is_private").notNull().default(false),
  inviteHash: text("invite_hash").unique(),
  discussionEnabled: boolean("discussion_enabled").notNull().default(false),
  pinnedMessageId: integer("pinned_message_id"),
  subscriberCount: integer("subscriber_count"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertChatSchema = createInsertSchema(chatsTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertChat = z.infer<typeof insertChatSchema>;
export type Chat = typeof chatsTable.$inferSelect;

export const chatMembersTable = pgTable("chat_members", {
  id: serial("id").primaryKey(),
  chatId: integer("chat_id").notNull().references(() => chatsTable.id),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  role: memberRoleEnum("role").notNull().default("member"),
  joinedAt: timestamp("joined_at").notNull().defaultNow(),
  isPinned: boolean("is_pinned").notNull().default(false),
  isArchived: boolean("is_archived").notNull().default(false),
  isMuted: boolean("is_muted").notNull().default(false),
  lastReadMessageId: integer("last_read_message_id"),
});

export const insertChatMemberSchema = createInsertSchema(chatMembersTable).omit({ id: true, joinedAt: true });
export type InsertChatMember = z.infer<typeof insertChatMemberSchema>;
export type ChatMember = typeof chatMembersTable.$inferSelect;

export const messagesTable = pgTable("messages", {
  id: serial("id").primaryKey(),
  chatId: integer("chat_id").notNull().references(() => chatsTable.id),
  senderId: integer("sender_id").notNull().references(() => usersTable.id),
  content: text("content"),
  type: messageTypeEnum("type").notNull().default("text"),
  mediaUrl: text("media_url"),
  mediaBlurhash: text("media_blurhash"),
  mediaThumbData: text("media_thumb_data"), // base64 JPEG thumbnail (Telegram-style mini preview)
  replyToId: integer("reply_to_id"),
  supportSourceChatId: integer("support_source_chat_id"),
  forwardedFromUserId: integer("forwarded_from_user_id"),
  forwardedFromChatId: integer("forwarded_from_chat_id"),
  isEdited: boolean("is_edited").notNull().default(false),
  isDeleted: boolean("is_deleted").notNull().default(false),
  status: messageStatusEnum("status").notNull().default("sent"),
  inlineKeyboard: jsonb("inline_keyboard"),
  viewCount: integer("view_count").notNull().default(0),
  transcription: text("transcription"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertMessageSchema = createInsertSchema(messagesTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertMessage = z.infer<typeof insertMessageSchema>;
export type Message = typeof messagesTable.$inferSelect;

export const messageViewsTable = pgTable("message_views", {
  id: serial("id").primaryKey(),
  messageId: integer("message_id").notNull().references(() => messagesTable.id, { onDelete: "cascade" }),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("message_views_msg_user_idx").on(t.messageId, t.userId)]);

export const reactionsTable = pgTable("reactions", {
  id: serial("id").primaryKey(),
  messageId: integer("message_id").notNull().references(() => messagesTable.id),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  emoji: text("emoji").notNull(),
  isBoosted: boolean("is_boosted").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const callsTable = pgTable("calls", {
  id: serial("id").primaryKey(),
  callerId: integer("caller_id").notNull().references(() => usersTable.id),
  receiverId: integer("receiver_id").notNull().references(() => usersTable.id),
  type: callTypeEnum("type").notNull(),
  status: callStatusEnum("status").notNull().default("missed"),
  duration: integer("duration"),
  startedAt: timestamp("started_at"),
  endedAt: timestamp("ended_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertCallSchema = createInsertSchema(callsTable).omit({ id: true, createdAt: true });
export type InsertCall = z.infer<typeof insertCallSchema>;
export type Call = typeof callsTable.$inferSelect;

export const chatsRelations = relations(chatsTable, ({ many }) => ({
  members: many(chatMembersTable),
  messages: many(messagesTable),
}));

export const chatMembersRelations = relations(chatMembersTable, ({ one }) => ({
  chat: one(chatsTable, {
    fields: [chatMembersTable.chatId],
    references: [chatsTable.id],
  }),
  user: one(usersTable, {
    fields: [chatMembersTable.userId],
    references: [usersTable.id],
  }),
}));

export const messagesRelations = relations(messagesTable, ({ one }) => ({
  chat: one(chatsTable, {
    fields: [messagesTable.chatId],
    references: [chatsTable.id],
  }),
  sender: one(usersTable, {
    fields: [messagesTable.senderId],
    references: [usersTable.id],
  }),
}));

export const reactionsRelations = relations(reactionsTable, ({ one }) => ({
  message: one(messagesTable, {
    fields: [reactionsTable.messageId],
    references: [messagesTable.id],
  }),
  user: one(usersTable, {
    fields: [reactionsTable.userId],
    references: [usersTable.id],
  }),
}));

export const storiesTable = pgTable("stories", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  mediaUrl: text("media_url").notNull(),
  blurhash: text("blurhash"),
  thumbData: text("thumb_data"), // base64 JPEG thumbnail (Telegram-style mini preview)
  type: text("type").notNull().default("image"), // "image" | "video"
  caption: text("caption"),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const storyViewsTable = pgTable("story_views", {
  id: serial("id").primaryKey(),
  storyId: integer("story_id").notNull().references(() => storiesTable.id, { onDelete: "cascade" }),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("story_views_story_user_idx").on(t.storyId, t.userId)]);

export const storiesRelations = relations(storiesTable, ({ one }) => ({
  user: one(usersTable, { fields: [storiesTable.userId], references: [usersTable.id] }),
}));

export const joinRequestStatusEnum = pgEnum("join_request_status", ["pending", "accepted", "rejected"]);

export const joinRequestsTable = pgTable("join_requests", {
  id: serial("id").primaryKey(),
  chatId: integer("chat_id").notNull().references(() => chatsTable.id, { onDelete: "cascade" }),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  status: joinRequestStatusEnum("status").notNull().default("pending"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("join_requests_chat_user_idx").on(t.chatId, t.userId)]);

export const channelAdminLogTable = pgTable("channel_admin_log", {
  id: serial("id").primaryKey(),
  chatId: integer("chat_id").notNull(),
  actorId: integer("actor_id").notNull(),
  targetId: integer("target_id"),
  action: text("action").notNull(),
  details: text("details"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const callsRelations = relations(callsTable, ({ one }) => ({
  caller: one(usersTable, {
    fields: [callsTable.callerId],
    references: [usersTable.id],
    relationName: "caller",
  }),
  receiver: one(usersTable, {
    fields: [callsTable.receiverId],
    references: [usersTable.id],
    relationName: "receiver",
  }),
}));
