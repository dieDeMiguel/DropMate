/**
 * `send_holder_reminder` — DM the holder of an overdue package and mark
 * it reminded, in one call.
 *
 * Replaces steps 3b + 3c of `agent/schedules/reminder_48h.ts`, which
 * asked the model to send a DM and then, separately, call
 * `mark_package_reminded`. In prod on 2026-08-22 the model did the
 * first and skipped the second, so the hourly cron kept re-firing at
 * the same holder with no way for them to stop it. The bug was not the
 * model being careless; it was a de-dup guarantee expressed as a step
 * in a prompt. A model cannot execute half of one tool call, so fusing
 * the two removes the failure mode structurally rather than by
 * instructing harder.
 *
 * Two further things are deliberately taken away from the model:
 *
 *   - **The text.** Composed by `buildHolderReminderDmText` in the
 *     holder's stored language. The reminder is the surface that
 *     malfunctioned; a fixed string is one less variable.
 *   - **The button.** Every reminder carries `[Übergeben]`
 *     (`confirm_handover:<packageId>`), which is the holder's only way
 *     to close a package addressed to an unregistered neighbour. A
 *     reminder without it is a message the recipient cannot act on.
 *
 * Ordering: send first, mark second. A failed send leaves
 * `reminded: false` so the next tick retries — the opposite order would
 * silently swallow the reminder. The cost of that choice is a possible
 * duplicate DM if the mark fails after a successful send; one extra DM
 * beats a reminder that never arrives.
 *
 * `mark_package_reminded` is intentionally NOT deleted — `escalate_7d`
 * and manual recovery still use it.
 *
 * No session auth — schedules run from cron, not a user message.
 *
 * @see agent/schedules/reminder_48h.ts — sole caller
 * @see lib/pickup.ts::confirmHandover — what the button ends up calling
 */

import { defineTool } from "eve/tools";
import { z } from "zod";

import {
  buildHandoverKeyboard,
  buildHolderReminderDmText,
} from "../../lib/telegram-channel/flow-1-dms.js";
import { dmResident } from "../../lib/telegram-channel/notify.js";
import { getPackage, getResident, setPackage, type Package } from "../../lib/redis.js";

export default defineTool({
  description:
    "DM the holder of an overdue package a reminder carrying the " +
    "[Übergeben] button, and set `reminded: true` on the package — one " +
    "call, both effects. Call once per entry returned by " +
    "`scan_due_reminders`. The text is composed in-tool in the " +
    "holder's language; do NOT pass or pre-write a message. Returns " +
    "`{ sent, alreadyReminded, holderLanguage }`. Returns " +
    "`sent: false` without throwing when the package has no registered " +
    "holder to DM.",
  inputSchema: z.object({
    packageId: z
      .string()
      .min(1)
      .describe(
        "Id of the Package to remind about — the `packageId` field " +
          "returned by `scan_due_reminders`.",
      ),
  }),
  async execute({ packageId }) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) {
      throw new Error(
        "send_holder_reminder: TELEGRAM_BOT_TOKEN is not set; cannot DM the holder.",
      );
    }

    const existing = await getPackage(packageId);
    if (!existing) {
      throw new Error(`send_holder_reminder: no package with id=${packageId}.`);
    }

    // Guard against a stale `scan_due_reminders` result: the holder may
    // have closed the package in the seconds between the scan and this
    // call. Marking it reminded anyway would be wrong — it is already
    // out of the reminder set by status.
    if (existing.status === "picked_up") {
      return {
        sent: false,
        alreadyReminded: existing.reminded,
        holderLanguage: null,
        reason: "package-already-picked-up",
      };
    }

    if (existing.reminded) {
      return {
        sent: false,
        alreadyReminded: true,
        holderLanguage: null,
        reason: "already-reminded",
      };
    }

    if (!existing.holderResidentId) {
      return {
        sent: false,
        alreadyReminded: false,
        holderLanguage: null,
        reason: "no-holder-on-package",
      };
    }

    const holder = await getResident(existing.holderResidentId);
    if (!holder) {
      // Holder de-registered since the package was written. Nothing to
      // DM, and nothing this schedule can do about it — but DO mark it
      // reminded, or the cron re-scans this package hourly forever.
      const updated: Package = { ...existing, reminded: true };
      await setPackage(updated);
      return {
        sent: false,
        alreadyReminded: false,
        holderLanguage: null,
        reason: "holder-not-registered",
      };
    }

    const text = buildHolderReminderDmText({
      carrier: existing.carrier,
      recipientName: existing.recipientName,
      recipientHouseNumber: existing.recipientHouseNumber,
      language: holder.language ?? null,
    });

    await dmResident(
      token,
      holder,
      text,
      buildHandoverKeyboard(existing.id, holder.language ?? null),
    );

    const updated: Package = { ...existing, reminded: true };
    await setPackage(updated);

    return {
      sent: true,
      alreadyReminded: false,
      holderLanguage: holder.language ?? null,
    };
  },
});
