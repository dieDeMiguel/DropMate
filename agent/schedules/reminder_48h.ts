/**
 * 48h reminder schedule.
 *
 * Cron `0 * * * *` — fires hourly. Scans every Package, finds the ones
 * that have been held for more than 48h without a reminder, and DMs the
 * holder + the recipient (when registered). Marks each `reminded: true`
 * so the next tick doesn't re-fire.
 *
 * The holder side is deliberately NOT model-driven any more. It used to
 * be "DM the holder" followed by "call mark_package_reminded"; in prod
 * on 2026-08-22 the model did the first and skipped the second, so the
 * cron re-fired hourly at a holder who had already handed the package
 * over and had no button to say so. Both effects now live inside
 * `send_holder_reminder`, which also attaches [Übergeben]. A de-dup
 * guarantee should not be a sentence in a prompt.
 *
 * The recipient DM (step 3a) stays model-composed — it has no de-dup
 * responsibility, so the same failure class doesn't apply.
 *
 * No `channel:` field — schedules with a channel send the agent's
 * final stream output to one chat. We need to fan out to many chats
 * (holder + recipient per package, across all streets), which only
 * works via tool calls. The schedule's agent therefore drives Telegram
 * sends via `notify_recipient`, not via the schedule's channel
 * delivery.
 *
 * See PRD §7 "Package lifecycle (Redis + Eve schedules)".
 */

import { defineSchedule } from "eve/schedules";

export default defineSchedule({
  cron: "0 * * * *",
  markdown: `
You are the **48h reminder** cron for DropMate. Your only job is to
remind residents about packages that have been waiting more than 48h.

Procedure — follow exactly, no creative liberties:

1. Call \`scan_due_reminders\` with no arguments. It returns
   \`{ entries, now }\`. Each entry is one package that needs a
   reminder, with holder + recipient summaries pre-resolved.
2. If \`entries\` is empty, stop. Do not post anything.
3. For each entry in \`entries\`:
   a. If \`entry.recipient\` is non-null, call \`notify_recipient\`
      with \`recipientResidentId: entry.recipient.id\` and a short
      DM in \`entry.recipient.language ?? "de"\` telling them the
      package is still waiting at the holder
      (\`entry.holder.name\`, house \`entry.holder.houseNumber\`,
      floor and buzzer when set). Mention the carrier
      (\`entry.carrier\`). Keep it warm and one sentence.
   b. Call \`send_holder_reminder\` with
      \`packageId: entry.packageId\`. That one call DMs the holder
      AND marks the package reminded. Do NOT write the holder's
      message yourself, do NOT use \`notify_recipient\` for the
      holder, and do NOT call \`mark_package_reminded\` — the
      reminder must carry the [Übergeben] button, which only
      \`send_holder_reminder\` attaches, and splitting the two
      effects is what caused the reminder loop this tool replaced.
4. Never post to the group from this schedule. Reminders are private.
5. If any tool call throws, log it in your final reply and move to
   the next entry. Don't let one bad package skip the rest.

Output a single short summary line at the end ("reminded N packages")
so the schedule log is scannable. No other free-text.
`.trim(),
});
