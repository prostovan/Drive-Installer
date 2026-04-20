import { pgTable, text, serial, boolean, timestamp, integer } from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const usersTable = pgTable("users", {
  id: serial("id").primaryKey(),
  phone: text("phone").unique(),
  email: text("email").unique(),
  firstName: text("first_name").notNull(),
  lastName: text("last_name"),
  username: text("username").unique(),
  bio: text("bio"),
  avatarUrl: text("avatar_url"),
  avatarBlurhash: text("avatar_blurhash"),
  avatarVideoUrl: text("avatar_video_url"),
  passwordHash: text("password_hash"),
  isBot: boolean("is_bot").notNull().default(false),
  isVerified: boolean("is_verified").notNull().default(false),
  isScam: boolean("is_scam").notNull().default(false),
  isAdmin: boolean("is_admin").notNull().default(false),
  isSuperAdmin: boolean("is_super_admin").notNull().default(false),
  isOnline: boolean("is_online").notNull().default(true),
  lastSeen: timestamp("last_seen"),
  phonePrivacy: text("phone_privacy").notNull().default("everyone"),
  onlinePrivacy: text("online_privacy").notNull().default("everyone"),
  avatarPrivacy: text("avatar_privacy").notNull().default("everyone"),
  bioPrivacy: text("bio_privacy").notNull().default("everyone"),
  videoPrivacy: text("video_privacy").notNull().default("everyone"),
  storiesPrivacy: text("stories_privacy").notNull().default("everyone"),
  searchPrivacy: text("search_privacy").notNull().default("everyone"),
  callPrivacy: text("call_privacy").notNull().default("everyone"),
  voicePrivacy: text("voice_privacy").notNull().default("everyone"),
  profileColor: text("profile_color"),
  profileEmoji: text("profile_emoji"),
  isBanned: boolean("is_banned").notNull().default(false),
  banReason: text("ban_reason"),
  banReportId: integer("ban_report_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const emailVerificationCodesTable = pgTable("email_verification_codes", {
  id: serial("id").primaryKey(),
  email: text("email").notNull(),
  code: text("code").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  used: boolean("used").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertUserSchema = createInsertSchema(usersTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof usersTable.$inferSelect;

export const contactsTable = pgTable("contacts", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  contactUserId: integer("contact_user_id").notNull().references(() => usersTable.id),
  customFirstName: text("custom_first_name"),
  customLastName: text("custom_last_name"),
  customAvatarUrl: text("custom_avatar_url"),
  note: text("note"),
  showPhone: boolean("show_phone").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertContactSchema = createInsertSchema(contactsTable).omit({ id: true, createdAt: true });
export type InsertContact = z.infer<typeof insertContactSchema>;
export type Contact = typeof contactsTable.$inferSelect;

export const blocksTable = pgTable("blocks", {
  id: serial("id").primaryKey(),
  blockerUserId: integer("blocker_user_id").notNull().references(() => usersTable.id),
  blockedUserId: integer("blocked_user_id").notNull().references(() => usersTable.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type Block = typeof blocksTable.$inferSelect;

export const pushTokensTable = pgTable("push_tokens", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  token: text("token").notNull(),
  platform: text("platform").notNull().default("unknown"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type PushToken = typeof pushTokensTable.$inferSelect;

export const userAvatarsTable = pgTable("user_avatars", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  avatarUrl: text("avatar_url").notNull(),
  isMain: boolean("is_main").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type UserAvatar = typeof userAvatarsTable.$inferSelect;

export const userSessionsTable = pgTable("user_sessions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  sessionToken: text("session_token").notNull(),
  deviceName: text("device_name").notNull().default("Неизвестное устройство"),
  platform: text("platform").notNull().default("unknown"),
  osVersion: text("os_version"),
  appVersion: text("app_version"),
  ip: text("ip").notNull().default(""),
  country: text("country"),
  city: text("city"),
  isCurrent: boolean("is_current").notNull().default(false),
  lastSeen: timestamp("last_seen").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type UserSession = typeof userSessionsTable.$inferSelect;

export const reportsTable = pgTable("reports", {
  id: serial("id").primaryKey(),
  reporterUserId: integer("reporter_user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  targetType: text("target_type").notNull().default("user"),
  targetUserId: integer("target_user_id").references(() => usersTable.id, { onDelete: "cascade" }),
  targetChatId: integer("target_chat_id"),
  reason: text("reason").notNull(),
  comment: text("comment"),
  status: text("status").notNull().default("pending"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type Report = typeof reportsTable.$inferSelect;

export const usersRelations = relations(usersTable, ({ many }) => ({
  contacts: many(contactsTable, { relationName: "userContacts" }),
  blocksGiven: many(blocksTable, { relationName: "blocksGiven" }),
  blocksReceived: many(blocksTable, { relationName: "blocksReceived" }),
  sessions: many(userSessionsTable),
}));

export const userSessionsRelations = relations(userSessionsTable, ({ one }) => ({
  user: one(usersTable, { fields: [userSessionsTable.userId], references: [usersTable.id] }),
}));

export const blocksRelations = relations(blocksTable, ({ one }) => ({
  blocker: one(usersTable, {
    fields: [blocksTable.blockerUserId],
    references: [usersTable.id],
    relationName: "blocksGiven",
  }),
  blocked: one(usersTable, {
    fields: [blocksTable.blockedUserId],
    references: [usersTable.id],
    relationName: "blocksReceived",
  }),
}));

export const contactsRelations = relations(contactsTable, ({ one }) => ({
  owner: one(usersTable, {
    fields: [contactsTable.userId],
    references: [usersTable.id],
    relationName: "userContacts",
  }),
  user: one(usersTable, {
    fields: [contactsTable.contactUserId],
    references: [usersTable.id],
    relationName: "contactUser",
  }),
}));

export const qrLoginSessionsTable = pgTable("qr_login_sessions", {
  id: serial("id").primaryKey(),
  token: text("token").notNull().unique(),
  status: text("status").notNull().default("pending"),
  userId: integer("user_id").references(() => usersTable.id, { onDelete: "cascade" }),
  sessionToken: text("session_token"),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type QrLoginSession = typeof qrLoginSessionsTable.$inferSelect;

export const hiddenStoryUsersTable = pgTable("hidden_story_users", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  hiddenUserId: integer("hidden_user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
