import { db } from "@workspace/db";
import { contactsTable } from "@workspace/db/schema";
import { and, eq, inArray } from "drizzle-orm";

/**
 * Returns the set of target user IDs whose contact list contains the viewer.
 * In Telegram-style privacy, "Contacts" means: target has added viewer.
 * So when target.privacy === "contacts", we show the field only if
 * target.id is in the returned set.
 */
export async function getTargetsWhereViewerIsContact(
  viewerId: number | undefined,
  targetIds: number[],
): Promise<Set<number>> {
  const result = new Set<number>();
  if (!viewerId || targetIds.length === 0) return result;
  const rows = await db
    .select({ userId: contactsTable.userId })
    .from(contactsTable)
    .where(
      and(
        eq(contactsTable.contactUserId, viewerId),
        inArray(contactsTable.userId, targetIds),
      ),
    );
  for (const r of rows) result.add(r.userId);
  return result;
}

export async function isViewerContactOf(
  viewerId: number | undefined,
  targetId: number,
): Promise<boolean> {
  if (!viewerId) return false;
  const row = await db.query.contactsTable.findFirst({
    where: and(
      eq(contactsTable.userId, targetId),
      eq(contactsTable.contactUserId, viewerId),
    ),
  });
  return !!row;
}

export type PrivacyLevel = "everyone" | "contacts" | "nobody";

export function canSee(
  level: string | null | undefined,
  isSelf: boolean,
  viewerIsContact: boolean,
): boolean {
  if (isSelf) return true;
  const lvl = (level as PrivacyLevel) || "everyone";
  if (lvl === "everyone") return true;
  if (lvl === "contacts") return viewerIsContact;
  return false;
}
