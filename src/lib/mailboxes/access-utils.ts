import type { AppDatabase } from "@/db";

/** Self-hosted fork: shared mailboxes are always available; no license check. */
export async function isTeamMailboxSharingEnabled(_db: AppDatabase): Promise<boolean> {
	return true;
}
