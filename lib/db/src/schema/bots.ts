import { pgTable, text, serial, boolean, timestamp, integer, jsonb } from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import { usersTable } from "./users";
import { chatsTable, messagesTable } from "./chats";

export const botsTable = pgTable("bots", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  ownerId: integer("owner_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  username: text("username").notNull().unique(),
  name: text("name").notNull(),
  description: text("description"),
  aboutText: text("about_text"),
  webhookUrl: text("webhook_url"),
  webhookSecret: text("webhook_secret"),
  commands: jsonb("commands").$type<{ command: string; description: string }[]>(),
  webAppUrl: text("web_app_url"),
  menuButtonText: text("menu_button_text"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export type Bot = typeof botsTable.$inferSelect;

export const botUpdatesTable = pgTable("bot_updates", {
  id: serial("id").primaryKey(),
  botId: integer("bot_id").notNull().references(() => botsTable.id, { onDelete: "cascade" }),
  updateType: text("update_type").notNull().default("message"),
  payload: jsonb("payload").notNull(),
  isDelivered: boolean("is_delivered").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type BotUpdate = typeof botUpdatesTable.$inferSelect;

export const botInvoicesTable = pgTable("bot_invoices", {
  id: serial("id").primaryKey(),
  botId: integer("bot_id").notNull().references(() => botsTable.id, { onDelete: "cascade" }),
  chatId: integer("chat_id").notNull().references(() => chatsTable.id),
  messageId: integer("message_id"),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  title: text("title").notNull(),
  description: text("description").notNull(),
  currency: text("currency").notNull().default("XTR"),
  amount: integer("amount").notNull(),
  payload: text("payload"),
  status: text("status").notNull().default("pending"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  paidAt: timestamp("paid_at"),
});

export type BotInvoice = typeof botInvoicesTable.$inferSelect;

export const botsRelations = relations(botsTable, ({ one }) => ({
  user: one(usersTable, { fields: [botsTable.userId], references: [usersTable.id] }),
  owner: one(usersTable, {
    fields: [botsTable.ownerId],
    references: [usersTable.id],
    relationName: "botOwner",
  }),
}));

export const botUpdatesRelations = relations(botUpdatesTable, ({ one }) => ({
  bot: one(botsTable, { fields: [botUpdatesTable.botId], references: [botsTable.id] }),
}));

export const botInvoicesRelations = relations(botInvoicesTable, ({ one }) => ({
  bot: one(botsTable, { fields: [botInvoicesTable.botId], references: [botsTable.id] }),
  chat: one(chatsTable, { fields: [botInvoicesTable.chatId], references: [chatsTable.id] }),
  user: one(usersTable, { fields: [botInvoicesTable.userId], references: [usersTable.id] }),
}));
