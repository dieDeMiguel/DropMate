/**
 * Deterministic templates for the channel-side Flow 1 pickup-tap
 * surface.
 *
 * v2.1 #108 (Slice 4 of #105): when the recipient taps `[Abgeholt]`
 * on the recipient DM, the channel writes the holder thanks DM
 * itself instead of handing the agent a `[button-tap] …` synthetic
 * and letting the model compose it. Same shape pattern that closed
 * Flow 2's text-leak surface (#96 Part A, #100): the model never
 * runs on the happy path, so it cannot fire a welcome wall,
 * paraphrase the card text, or name deleted tools.
 *
 * v2.1 #114 (Slice 1 of #113) narrowed the surface further: the
 * group ack is announce-only (no keyboard, no edit on pickup), so
 * the only tap surface is the recipient's 1:1 DM. Pickup is private
 * business between the recipient and the bot.
 *
 * Localised to de/en/es/tr — same set as `flow-2-dms.ts`,
 * `volunteer-accept-dms.ts`, and `flow-1-dms.ts::HOLDER_NOT_REGISTERED_NUDGES`.
 * A fifth language only has to be added in lockstep across those
 * four files.
 *
 * @see lib/telegram-channel/process-update.ts — handleCallbackQuery
 * @see lib/pickup.ts                           — confirmPickup core
 */

import type {
  PickupHolderSummary,
  PickupRecipientSummary,
} from "../pickup.js";

type SupportedLanguage = "de" | "en" | "es" | "tr";

const SUPPORTED_LANGUAGES: ReadonlySet<string> = new Set<SupportedLanguage>([
  "de",
  "en",
  "es",
  "tr",
]);

function pickLanguage(raw: string | null | undefined): SupportedLanguage {
  if (raw && SUPPORTED_LANGUAGES.has(raw)) {
    return raw as SupportedLanguage;
  }
  return "de";
}

/**
 * Per-language thanks DM the channel sends to the holder when the
 * recipient closes the package. Names the recipient so the holder
 * knows which neighbour just collected. One sentence — the DM is a
 * close-the-loop confirmation, not a procedural handoff.
 */
const HOLDER_THANKS_DM_TEMPLATES: Readonly<Record<
  SupportedLanguage,
  (recipientName: string) => string
>> = {
  de: (recipientName) =>
    `${recipientName} hat das Paket abgeholt – danke fürs Annehmen!`,
  en: (recipientName) =>
    `${recipientName} has picked up the package — thanks for taking it in!`,
  es: (recipientName) =>
    `${recipientName} ha recogido el paquete — ¡gracias por aceptarlo!`,
  tr: (recipientName) =>
    `${recipientName} paketi aldı — kabul ettiğin için teşekkürler!`,
};

/**
 * Build the thanks DM the channel sends to the holder. Language
 * picked off the holder's stored language with German fallback.
 */
export function buildHolderThanksDmText(args: {
  readonly holder: PickupHolderSummary;
  readonly recipient: PickupRecipientSummary;
}): string {
  const language = pickLanguage(args.holder.language);
  return HOLDER_THANKS_DM_TEMPLATES[language](args.recipient.name);
}

/**
 * Per-language toast for the `PICKUP_NOT_RECIPIENT` failure case
 * (caller is not the package's recipient). Permanent rejection —
 * the channel strips the keyboard alongside this toast so the
 * caller doesn't keep re-tapping.
 */
const PICKUP_NOT_RECIPIENT_TOASTS: Readonly<Record<
  SupportedLanguage,
  string
>> = {
  de: "Du bist nicht der Empfänger dieses Pakets.",
  en: "You are not the recipient of this package.",
  es: "No eres el destinatario de este paquete.",
  tr: "Bu paketin alıcısı sen değilsin.",
};

export function pickupNotRecipientToast(
  raw: string | null | undefined,
): string {
  const language = pickLanguage(raw);
  return PICKUP_NOT_RECIPIENT_TOASTS[language];
}

/**
 * Per-language toast for the `PICKUP_ALREADY_DONE` failure case
 * (package is already in `status: "picked_up"`). Keyboard should
 * already be stripped from the previous success; no further
 * keyboard action needed.
 */
const PICKUP_ALREADY_DONE_TOASTS: Readonly<Record<
  SupportedLanguage,
  string
>> = {
  de: "Dieses Paket wurde schon abgeholt.",
  en: "This package has already been picked up.",
  es: "Este paquete ya ha sido recogido.",
  tr: "Bu paket zaten alınmış.",
};

export function pickupAlreadyDoneToast(
  raw: string | null | undefined,
): string {
  const language = pickLanguage(raw);
  return PICKUP_ALREADY_DONE_TOASTS[language];
}

/**
 * Per-language generic retry toast for the recoverable failure
 * class (Redis hiccup, `getRegisteredResident` race vs gate, …).
 * Keyboard stays live in this branch so the caller can re-tap once
 * the underlying hiccup clears.
 *
 * Mirrors `ACCEPT_RETRY_TOASTS` in `process-update.ts` verbatim;
 * exported separately here so the pickup callback site doesn't
 * have to import the volunteer-accept retry table.
 */
const PICKUP_RETRY_TOASTS: Readonly<Record<SupportedLanguage, string>> = {
  de: "Etwas ist schiefgelaufen. Bitte erneut versuchen.",
  en: "Something went wrong. Please try again.",
  es: "Algo salió mal. Por favor inténtalo de nuevo.",
  tr: "Bir şeyler ters gitti. Lütfen tekrar deneyin.",
};

export function pickupRetryToast(raw: string | null | undefined): string {
  const language = pickLanguage(raw);
  return PICKUP_RETRY_TOASTS[language];
}

/**
 * v2.1 #121 (Flow 2 → Flow 1 volunteer DM-text early-arrival): when
 * the volunteer DMs the bot that the requester's package has already
 * arrived AND they have it, the channel writes the Package, flips the
 * ReceptionRequest to "fulfilled", and DMs the requester this template
 * — telling them they can come pick it up + naming the volunteer who
 * received it. The DM is sent alongside the standard Flow 1
 * `[Abgeholt]` inline keyboard (built by `buildPickupKeyboard`) so the
 * requester can close the loop with a tap from their own thread.
 *
 *   en: Lukas Schmidt has picked up the package — you can now pick it up.
 *   de: Lukas Schmidt hat das Paket abgeholt – du kannst es jetzt abholen.
 *   es: Lukas Schmidt ha recogido el paquete — ya puedes recogerlo.
 *   tr: Lukas Schmidt paketi aldı — şimdi alabilirsin.
 *
 * Localised de/en/es/tr, same set as the rest of the channel; falls
 * back to German.
 */
const RECIPIENT_READY_TO_PICK_UP_TEMPLATES: Readonly<
  Record<SupportedLanguage, (volunteerName: string) => string>
> = {
  de: (volunteerName) =>
    `${volunteerName} hat das Paket abgeholt – du kannst es jetzt abholen.`,
  en: (volunteerName) =>
    `${volunteerName} has picked up the package — you can now pick it up.`,
  es: (volunteerName) =>
    `${volunteerName} ha recogido el paquete — ya puedes recogerlo.`,
  tr: (volunteerName) =>
    `${volunteerName} paketi aldı — şimdi alabilirsin.`,
};

export function buildRecipientReadyToPickUpDmText(args: {
  readonly volunteerName: string;
  readonly language: string | null | undefined;
}): string {
  const language = pickLanguage(args.language);
  return RECIPIENT_READY_TO_PICK_UP_TEMPLATES[language](args.volunteerName);
}

/**
 * v2.1 #121: short confirmation DM the channel sends to the volunteer
 * after the early-arrival branch has registered the Package + flipped
 * the ReceptionRequest. Names the requester so the volunteer knows the
 * loop closed; no inline keyboard, no procedural follow-up.
 *
 *   en: Got it — Anna Müller has been notified.
 *   de: Alles klar — Anna Müller wurde benachrichtigt.
 *   es: Listo — Anna Müller ha sido notificado.
 *   tr: Tamam — Anna Müller'e bildirildi.
 *
 * Localised de/en/es/tr; falls back to German.
 */
const VOLUNTEER_EARLY_ARRIVAL_ACK_TEMPLATES: Readonly<
  Record<SupportedLanguage, (requesterName: string) => string>
> = {
  de: (requesterName) =>
    `Alles klar — ${requesterName} wurde benachrichtigt.`,
  en: (requesterName) =>
    `Got it — ${requesterName} has been notified.`,
  es: (requesterName) =>
    `Listo — ${requesterName} ha sido notificado.`,
  tr: (requesterName) =>
    `Tamam — ${requesterName}'e bildirildi.`,
};

export function buildVolunteerEarlyArrivalAckDmText(args: {
  readonly requesterName: string;
  readonly language: string | null | undefined;
}): string {
  const language = pickLanguage(args.language);
  return VOLUNTEER_EARLY_ARRIVAL_ACK_TEMPLATES[language](args.requesterName);
}

/**
 * Toast for `HANDOVER_NOT_HOLDER` — the caller tapped `[Übergeben]` on
 * a package someone else is holding (stale keyboard, forwarded
 * message). Permanent, like `pickupNotRecipientToast`: the channel
 * strips the keyboard.
 */
const HANDOVER_NOT_HOLDER_TOASTS: Readonly<Record<SupportedLanguage, string>> = {
  de: "Dieses Paket liegt nicht bei dir.",
  en: "You're not the one holding this package.",
  es: "No eres quien guarda este paquete.",
  tr: "Bu paket sende değil.",
};

export function handoverNotHolderToast(
  raw: string | null | undefined,
): string {
  return HANDOVER_NOT_HOLDER_TOASTS[pickLanguage(raw)];
}

/**
 * Courtesy DM to a **registered** recipient after the holder closed the
 * package from their side. Purely informational — the holder's word is
 * taken as authoritative, so there is no dispute button here. It exists
 * so the recipient isn't left with a package that silently vanished
 * from their status view.
 *
 * Skipped entirely when the recipient never registered, which is the
 * case that motivated holder-side handover in the first place.
 */
const HANDOVER_RECIPIENT_NOTICE_TEMPLATES: Readonly<
  Record<SupportedLanguage, (holderName: string) => string>
> = {
  de: (holder) =>
    `${holder} hat notiert, dass du dein Paket bekommen hast. Damit ist es bei mir abgeschlossen.`,
  en: (holder) =>
    `${holder} noted that you've received your package, so I've closed it out.`,
  es: (holder) =>
    `${holder} anotó que ya recibiste tu paquete, así que lo doy por cerrado.`,
  tr: (holder) =>
    `${holder}, paketini aldığını not etti. Bende kapattım.`,
};

export function buildHandoverRecipientNoticeDmText(args: {
  readonly holderName: string;
  readonly language: string | null | undefined;
}): string {
  return HANDOVER_RECIPIENT_NOTICE_TEMPLATES[pickLanguage(args.language)](
    args.holderName,
  );
}
