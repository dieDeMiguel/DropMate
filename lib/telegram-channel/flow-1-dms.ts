/**
 * Deterministic group ack + recipient DM templates for the
 * channel-side Flow 1 register-package path.
 *
 * v2.1 #106 Slice 1: when `classify_group_message` returns a
 * high-confidence package-registration verdict and the recipient
 * resolves to a registered Resident, the channel writes the group
 * ack + recipient DM itself instead of handing the agent a synthetic
 * and letting the model compose them. Same fix pattern that closed
 * Flow 2's text-leak surface (#96 Part A, #100): the model never
 * runs on the happy path, so it cannot fire a welcome wall,
 * paraphrase the card text, or name deleted tools.
 *
 * Only the recipient DM carries the `[Abgeholt]` inline keyboard (one
 * row, one button) with `callback_data: confirm_pickup:<package.id>`
 * since v2.1 #114 — the group ack is announce-only and pickup is
 * private. The existing `handleCallbackQuery` path in
 * `process-update.ts` routes the action (#24).
 *
 * de-only for Slice 1 — en/es/tr land alongside Slice 3 (#109) or as
 * a follow-up. Falls back to German silently when the recipient's
 * stored language isn't German; that's the dominant case on the MVP
 * street.
 *
 * @see lib/telegram-channel/process-update.ts — channel-side call site
 * @see lib/package.ts                          — registerPackage core
 */

import type { InlineKeyboardMarkup } from "./send.js";
import type {
  HolderSummary,
  PackageDuplicateMatch,
  ResidentRecipientSummary,
} from "../package.js";

/**
 * Single-button `[Abgeholt]` inline keyboard. `callback_data` is
 * `confirm_pickup:<package.id>`. v2.1 #114: this keyboard now lands
 * ONLY on the recipient's DM — never on the group ack. Pickup is
 * private business between the recipient and the bot; the group
 * stays at announce-only.
 *
 * Per Telegram spec: callback_data max 64 bytes. `pkg_<timestamp>_<rand>`
 * is well within budget.
 */
export function buildPickupKeyboard(packageId: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        {
          text: "Abgeholt",
          callback_data: `confirm_pickup:${packageId}`,
        },
      ],
    ],
  };
}

/**
 * Compose the group ack body. Public, neutral: names both holder +
 * recipient + their house numbers, no buzzer / floor (those are
 * private — PRD §9). Posted to the street group with the
 * `[Abgeholt]` button attached.
 *
 *     📦 Paket von <holder.name> (<holder.houseNumber>) an
 *     <recipient.name> (<recipient.houseNumber>).
 */
export function buildGroupAckText(args: {
  readonly holder: HolderSummary;
  readonly recipient: ResidentRecipientSummary;
}): string {
  return `📦 Paket von ${args.holder.name} (${args.holder.houseNumber}) an ${args.recipient.name} (${args.recipient.houseNumber}).`;
}

/**
 * Compose the recipient DM body. Private — names the holder + their
 * address details (house number, floor, buzzer) so the recipient can
 * walk over and collect. Includes the `[Abgeholt]` button only in
 * this DM (v2.1 #114: the group ack no longer carries the button;
 * pickup is private business between the recipient and the bot).
 *
 * Slice 1 ships de-only. Recipients on the MVP street are almost all
 * German-speakers; the en/es/tr variants land alongside Slice 3
 * (#109) which introduces the broader Flow 1 disambiguation surface
 * and the localised templates the agent's clarification synthetic
 * needs.
 *
 *     Hi <recipient.name>! <holder.name> hat ein Paket für dich
 *     angenommen.
 *
 *     📍 <holder.houseNumber>[, Stock <floor>][ — Klingel <buzzer>]
 *
 *     Melde dich, wenn du es abgeholt hast — tippe einfach auf
 *     [Abgeholt].
 */
export function buildRecipientDmText(args: {
  readonly holder: HolderSummary;
  readonly recipient: ResidentRecipientSummary;
}): string {
  const { holder, recipient } = args;
  const floorClause = holder.floor ? `, Stock ${holder.floor}` : "";
  const buzzerClause = holder.buzzerName
    ? ` — Klingel ${holder.buzzerName}`
    : "";
  return [
    `Hi ${recipient.name}! ${holder.name} hat ein Paket für dich angenommen.`,
    "",
    `📍 ${holder.houseNumber}${floorClause}${buzzerClause}`,
    "",
    "Melde dich, wenn du es abgeholt hast — tippe einfach auf [Abgeholt].",
  ].join("\n");
}

/**
 * One-sentence localised nudge for an unregistered holder who tried
 * to register a package. Sent ONCE (best-effort) when
 * `registerPackage` throws `REGISTER_PACKAGE_HOLDER_NOT_REGISTERED`
 * so the user has a clear next step. Same de/en/es/tr language set as
 * the rest of the v2.1 channel; falls back to German.
 */
const HOLDER_NOT_REGISTERED_NUDGES: Readonly<Record<string, string>> = {
  de: "Um Pakete für andere zu registrieren, registriere dich zuerst mit /register.",
  en: "To register packages for neighbours, please /register first.",
  es: "Para registrar paquetes para vecinos, primero usa /register.",
  tr: "Komşular için paket kaydetmek için önce /register komutunu kullan.",
};

export function buildHolderNotRegisteredNudge(
  raw: string | null | undefined,
): string {
  if (raw && HOLDER_NOT_REGISTERED_NUDGES[raw]) {
    return HOLDER_NOT_REGISTERED_NUDGES[raw]!;
  }
  return HOLDER_NOT_REGISTERED_NUDGES["de"]!;
}

/**
 * v2.1 #110: DM-text pickup confirmation responses. When a registered
 * resident DMs "Hab abgeholt" / "Picked up" / etc., the classifier
 * routes them through the same `lib/pickup.ts::confirmPickup` lib the
 * button-tap path uses (#108). The DM-text surface has different UX
 * surfaces from the button tap, so it gets its own template set:
 *
 *   - 0 open packages → tell the user there's nothing to close.
 *   - 1 open package  → confirm + thanks (the holder gets the same
 *                       thanks DM via `pickup-dms.ts::buildHolderThanksDmText`).
 *   - 2+ open packages → ask the user to disambiguate by tapping
 *                        [Abgeholt] in the per-package DM the bot
 *                        already sent above (v2.1 #115: the group ack
 *                        no longer carries the button after #114, so
 *                        the recipient's own DM thread is the only
 *                        surface with a button per package).
 *   - already done   → idempotent — the package is already closed.
 *   - retry          → recoverable failure (Redis hiccup, lookup
 *                       throws). User can re-send the DM.
 *
 * Localised de/en/es/tr, same set as flow-2-dms.ts /
 * volunteer-accept-dms.ts / pickup-dms.ts; falls back to German.
 */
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

const DM_TEXT_PICKUP_NO_OPEN_PACKAGES: Readonly<
  Record<SupportedLanguage, string>
> = {
  de: "Du hast aktuell kein offenes Paket bei mir.",
  en: "You don't have any open packages with me right now.",
  es: "Ahora mismo no tienes ningún paquete pendiente conmigo.",
  tr: "Şu anda bende açık bir paketin yok.",
};

export function buildDmTextPickupNoOpenPackagesText(
  raw: string | null | undefined,
): string {
  return DM_TEXT_PICKUP_NO_OPEN_PACKAGES[pickLanguage(raw)];
}

const DM_TEXT_PICKUP_MULTIPLE_PACKAGES: Readonly<
  Record<SupportedLanguage, string>
> = {
  de: "Du hast mehrere offene Pakete. Bitte tippe [Abgeholt] in der entsprechenden DM oben — ich habe dir für jedes Paket eine eigene Nachricht geschickt.",
  en: "You have multiple open packages. Please tap [Abgeholt] in the corresponding DM above — I sent you a separate message for each one.",
  es: "Tienes varios paquetes pendientes. Por favor toca [Abgeholt] en el DM correspondiente arriba — te envié un mensaje aparte para cada uno.",
  tr: "Birden fazla açık paketin var. Lütfen yukarıdaki ilgili DM'de [Abgeholt] düğmesine dokun — her paket için ayrı bir mesaj gönderdim.",
};

export function buildDmTextPickupMultiplePackagesText(
  raw: string | null | undefined,
): string {
  return DM_TEXT_PICKUP_MULTIPLE_PACKAGES[pickLanguage(raw)];
}

const DM_TEXT_PICKUP_CONFIRMED: Readonly<
  Record<SupportedLanguage, string>
> = {
  de: "Hab notiert — danke!",
  en: "Got it — thanks!",
  es: "Anotado — ¡gracias!",
  tr: "Not aldım — teşekkürler!",
};

export function buildDmTextPickupConfirmedText(
  raw: string | null | undefined,
): string {
  return DM_TEXT_PICKUP_CONFIRMED[pickLanguage(raw)];
}

const DM_TEXT_PICKUP_ALREADY_DONE: Readonly<
  Record<SupportedLanguage, string>
> = {
  de: "Dieses Paket wurde schon abgeholt.",
  en: "This package has already been picked up.",
  es: "Este paquete ya ha sido recogido.",
  tr: "Bu paket zaten alınmış.",
};

export function buildDmTextPickupAlreadyDoneText(
  raw: string | null | undefined,
): string {
  return DM_TEXT_PICKUP_ALREADY_DONE[pickLanguage(raw)];
}

const DM_TEXT_PICKUP_RETRY: Readonly<Record<SupportedLanguage, string>> = {
  de: "Etwas ist schiefgelaufen. Bitte gleich nochmal versuchen.",
  en: "Something went wrong. Please try again in a moment.",
  es: "Algo salió mal. Por favor inténtalo de nuevo en un momento.",
  tr: "Bir şeyler ters gitti. Lütfen birazdan tekrar dene.",
};

export function buildDmTextPickupRetryText(
  raw: string | null | undefined,
): string {
  return DM_TEXT_PICKUP_RETRY[pickLanguage(raw)];
}

/**
 * v2.1 #122: defensive copy for the 0-match branch when the caller
 * actually has a `matched` ReceptionRequest as requester — there is
 * no held Package for them yet because the volunteer hasn't reported
 * the arrival. The pre-#122 copy ("you have no open packages") was
 * confusing in this scenario; the bot has the context to say
 * something useful instead. Names the volunteer; no keyboard, no
 * state change — pure informational DM.
 *
 * Falls back to a volunteer-name-free phrasing when the volunteer
 * record is unresolvable (e.g. `getResident` returned null mid-race).
 */
const DM_TEXT_PICKUP_WAITING_ON_VOLUNTEER: Readonly<
  Record<SupportedLanguage, (volunteerName: string) => string>
> = {
  de: (volunteerName) =>
    `Dein Paket ist noch nicht da – ${volunteerName} nimmt es für dich an. Ich melde mich, sobald sie es übergibt.`,
  en: (volunteerName) =>
    `Your package isn't here yet — ${volunteerName} is collecting it for you. I'll DM you the moment they hand it over.`,
  es: (volunteerName) =>
    `Tu paquete aún no ha llegado — ${volunteerName} lo está recogiendo para ti. Te aviso en cuanto te lo entregue.`,
  tr: (volunteerName) =>
    `Paketin henüz gelmedi — ${volunteerName} onu senin için alıyor. Sana teslim eder etmez yazarım.`,
};

const DM_TEXT_PICKUP_WAITING_ON_VOLUNTEER_GENERIC: Readonly<
  Record<SupportedLanguage, string>
> = {
  de: "Dein Paket ist noch nicht da – ein:e Nachbar:in nimmt es für dich an. Ich melde mich, sobald es übergeben wird.",
  en: "Your package isn't here yet — a neighbour is collecting it for you. I'll DM you the moment they hand it over.",
  es: "Tu paquete aún no ha llegado — un/a vecino/a lo está recogiendo para ti. Te aviso en cuanto te lo entreguen.",
  tr: "Paketin henüz gelmedi — bir komşun onu senin için alıyor. Sana teslim edilir edilmez yazarım.",
};

export function buildDmTextPickupWaitingOnVolunteerText(args: {
  readonly volunteerName: string | null | undefined;
  readonly language: string | null | undefined;
}): string {
  const language = pickLanguage(args.language);
  const trimmed = args.volunteerName?.trim();
  if (!trimmed) {
    return DM_TEXT_PICKUP_WAITING_ON_VOLUNTEER_GENERIC[language];
  }
  return DM_TEXT_PICKUP_WAITING_ON_VOLUNTEER[language](trimmed);
}

/**
 * v2.1 #128: private DM nudge sent to a group member who posted a
 * shipping-label photo to the street group. Package labels carry PII
 * (recipient name + house number) and must not land in the group;
 * after #128 the privacy-correct surface for registering Flow 1 from a
 * photo is a 1:1 DM with the bot. This template tells the sender that
 * directly and asks them to resend the photo to the bot in DM.
 *
 * The bot has no admin powers — we can't delete the original group
 * post. The best we can do is nudge the sender privately so the same
 * mistake doesn't repeat. If the user has never DM'd the bot before,
 * Telegram will refuse the outbound message; the channel's outer
 * try/catch logs that case and the group post stays untouched. Still
 * worth the attempt: registered residents have a chat with the bot
 * already, and the nudge lands.
 *
 * Localised de/en/es/tr; falls back to German.
 */
const GROUP_LABEL_PRIVACY_NUDGES: Readonly<Record<SupportedLanguage, string>> = {
  de:
    "Hi! Bitte schicke mir Paket-Etiketten direkt als DM — nicht in die Gruppe. " +
    "Auf dem Etikett stehen Name und Hausnummer der empfangenden Person, das gehört nicht in den öffentlichen Chat. " +
    "Schicke mir das Foto hier in der DM, und ich kümmere mich um die Gruppenmeldung.",
  en:
    "Hi! Please send package labels to me directly in DM — not to the group. " +
    "The label shows the recipient's name and house number, which shouldn't land in public chat. " +
    "Send the photo here in DM and I'll handle the group announcement on your behalf.",
  es:
    "¡Hola! Por favor envíame las etiquetas de paquete directamente por DM — no al grupo. " +
    "La etiqueta muestra el nombre y número de casa del destinatario, eso no debería estar en el chat público. " +
    "Envíame la foto aquí por DM y yo me encargo del aviso al grupo.",
  tr:
    "Selam! Lütfen paket etiketlerini bana doğrudan DM ile gönder — gruba değil. " +
    "Etikette alıcının adı ve ev numarası var, bunlar açık sohbete uygun değil. " +
    "Fotoğrafı bana DM olarak gönder; grup duyurusunu senin adına ben yaparım.",
};

export function buildGroupLabelPrivacyNudge(
  raw: string | null | undefined,
): string {
  return GROUP_LABEL_PRIVACY_NUDGES[pickLanguage(raw)];
}

/**
 * v2.1 #109 (Slice 3 of #105): localised group question the channel
 * posts when a Flow 1 inbound's recipient name doesn't resolve to any
 * known street identity (`recipientResolution.kind === "unknown"`). The
 * post is neutral — no DM, no inline keyboard — and asks the group to
 * surface someone who knows the named recipient. The existing
 * `scan_unresolved_recipient_packages`-style 3-day cleanup
 * (or equivalent) handles unanswered questions; this slice just emits
 * the question.
 *
 * Posted in the holder's language (whoever uploaded the label is the
 * one most likely to share a language with the rest of the group);
 * falls back to German.
 */
const UNKNOWN_RECIPIENT_GROUP_QUESTIONS: Readonly<
  Record<SupportedLanguage, (name: string) => string>
> = {
  de: (name) => `📦 Paket für ${name} – kennt jemand ${name}?`,
  en: (name) => `📦 Package for ${name} – does anyone know ${name}?`,
  es: (name) => `📦 Paquete para ${name} – ¿alguien conoce a ${name}?`,
  tr: (name) => `📦 ${name} için paket – ${name} adında birini tanıyan var mı?`,
};

export function buildUnknownRecipientGroupQuestion(
  recipientName: string,
  rawLanguage: string | null | undefined,
): string {
  return UNKNOWN_RECIPIENT_GROUP_QUESTIONS[pickLanguage(rawLanguage)](
    recipientName,
  );
}

export type HolderPackageRecipientStatus =
  | "registered"
  | "known_telegram"
  | "unknown";

/**
 * Immediate status feedback after a DM label has been saved. This is always
 * sent to the uploader before any group announcement or recipient DM so a
 * successful image submission never appears to disappear.
 */
const HOLDER_PACKAGE_STATUS_TEMPLATES: Readonly<
  Record<
    SupportedLanguage,
    Record<
      HolderPackageRecipientStatus,
      (name: string, groupAsked: boolean) => string
    >
  >
> = {
  de: {
    registered: (name) =>
      `✅ Paket für ${name} registriert. ${name} ist bei DropMate registriert, daher kann ich die Abholdetails privat senden.`,
    known_telegram: (name) =>
      `✅ Paket für ${name} registriert. Ich kenne ${name} aus Telegram, aber die Person ist noch nicht bei DropMate registriert. Kontaktiere sie bitte direkt und bitte sie, /register zu verwenden.`,
    unknown: (name, groupAsked) =>
      `✅ Paket für ${name} registriert. ${name} ist nicht bei DropMate registriert — kontaktiere die Person bitte direkt.${groupAsked ? " Ich frage außerdem in der Gruppe, ob jemand sie kennt." : ""}`,
  },
  en: {
    registered: (name) =>
      `✅ Package for ${name} registered. ${name} is registered with DropMate, so I can send the pickup details privately.`,
    known_telegram: (name) =>
      `✅ Package for ${name} registered. I recognise ${name} from Telegram, but they are not registered with DropMate yet. Please contact them directly and ask them to use /register.`,
    unknown: (name, groupAsked) =>
      `✅ Package for ${name} registered. ${name} is not registered with DropMate — please contact them directly.${groupAsked ? " I’ll also ask the group if anyone knows them." : ""}`,
  },
  es: {
    registered: (name) =>
      `✅ Paquete para ${name} registrado. ${name} está registrado/a en DropMate, así que puedo enviarle los detalles de recogida por privado.`,
    known_telegram: (name) =>
      `✅ Paquete para ${name} registrado. Reconozco a ${name} de Telegram, pero aún no está registrado/a en DropMate. Contáctale directamente y pídele que use /register.`,
    unknown: (name, groupAsked) =>
      `✅ Paquete para ${name} registrado. ${name} no está registrado/a en DropMate — contáctale directamente.${groupAsked ? " También preguntaré en el grupo si alguien le conoce." : ""}`,
  },
  tr: {
    registered: (name) =>
      `✅ ${name} için paket kaydedildi. ${name} DropMate'e kayıtlı, bu yüzden teslim alma bilgilerini özel olarak gönderebilirim.`,
    known_telegram: (name) =>
      `✅ ${name} için paket kaydedildi. ${name} kişisini Telegram'dan tanıyorum, ancak henüz DropMate'e kayıtlı değil. Lütfen doğrudan iletişime geçip /register kullanmasını iste.`,
    unknown: (name, groupAsked) =>
      `✅ ${name} için paket kaydedildi. ${name} DropMate'e kayıtlı değil — lütfen doğrudan iletişime geç.${groupAsked ? " Ayrıca gruba bu kişiyi tanıyan olup olmadığını soracağım." : ""}`,
  },
};

export function buildHolderPackageStatusDmText(args: {
  readonly recipientName: string;
  readonly language: string | null | undefined;
  readonly status: HolderPackageRecipientStatus;
  readonly groupAsked?: boolean;
}): string {
  return HOLDER_PACKAGE_STATUS_TEMPLATES[pickLanguage(args.language)][
    args.status
  ](args.recipientName, args.groupAsked ?? false);
}

const DUPLICATE_PACKAGE_PROMPTS: Readonly<
  Record<SupportedLanguage, (name: string) => string>
> = {
  de: (name) =>
    `⚠️ Das sieht nach demselben Paket für ${name} aus, das bereits registriert wurde. Ist es dasselbe Paket?`,
  en: (name) =>
    `⚠️ This looks like the same package for ${name} that was already registered. Is it the same package?`,
  es: (name) =>
    `⚠️ Parece el mismo paquete para ${name} que ya fue registrado. ¿Es el mismo paquete?`,
  tr: (name) =>
    `⚠️ Bu, ${name} için daha önce kaydedilen paketle aynı görünüyor. Aynı paket mi?`,
};

const DUPLICATE_PACKAGE_BUTTONS: Readonly<
  Record<SupportedLanguage, { same: string; different: string }>
> = {
  de: { same: "Gleiches Paket", different: "Nein, anderes Paket" },
  en: { same: "Same package", different: "No, different package" },
  es: { same: "Mismo paquete", different: "No, paquete distinto" },
  tr: { same: "Aynı paket", different: "Hayır, farklı paket" },
};

export function buildDuplicatePackagePrompt(args: {
  readonly pendingId: string;
  readonly duplicate: PackageDuplicateMatch;
  readonly language: string | null | undefined;
}): { text: string; keyboard: InlineKeyboardMarkup } {
  const language = pickLanguage(args.language);
  const labels = DUPLICATE_PACKAGE_BUTTONS[language];
  return {
    text: DUPLICATE_PACKAGE_PROMPTS[language](
      args.duplicate.package.recipientName,
    ),
    keyboard: {
      inline_keyboard: [
        [
          {
            text: labels.same,
            callback_data: `duplicate_same:${args.pendingId}`,
          },
          {
            text: labels.different,
            callback_data: `duplicate_different:${args.pendingId}`,
          },
        ],
      ],
    },
  };
}

const DUPLICATE_PACKAGE_SAME_CONFIRMATIONS: Readonly<
  Record<SupportedLanguage, string>
> = {
  de: "Alles klar — ich habe das Paket nicht noch einmal gepostet.",
  en: "Got it — I didn’t post the package again.",
  es: "Entendido — no volví a publicar el paquete.",
  tr: "Tamam — paketi tekrar paylaşmadım.",
};

export function buildDuplicatePackageSameConfirmation(
  language: string | null | undefined,
): string {
  return DUPLICATE_PACKAGE_SAME_CONFIRMATIONS[pickLanguage(language)];
}

const DUPLICATE_PACKAGE_EXPIRED_TOASTS: Readonly<
  Record<SupportedLanguage, string>
> = {
  de: "Diese Bestätigung ist abgelaufen oder wurde bereits verwendet.",
  en: "This confirmation expired or was already used.",
  es: "Esta confirmación caducó o ya fue utilizada.",
  tr: "Bu onayın süresi doldu veya daha önce kullanıldı.",
};

export function duplicatePackageExpiredToast(
  language: string | null | undefined,
): string {
  return DUPLICATE_PACKAGE_EXPIRED_TOASTS[pickLanguage(language)];
}

/**
 * v2.1 #109 (Slice 3 of #105): discriminator for the
 * `[FLOW_1 CLARIFICATION]` synthetic the channel hands the agent when
 * it genuinely can't deterministically resolve a Flow 1 inbound.
 *
 *   - `low-conf`         — classifier/vision returned medium or low
 *                          confidence with a non-resident resolution
 *                          (or an unknown recipient at low/medium
 *                          confidence; high-conf unknowns go to the
 *                          group-question branch instead).
 *   - `missing-recipient`— classifier/vision was positive but the
 *                          recipient name field is absent (or there
 *                          are zero recipients on a positive
 *                          registration verdict).
 *   - `ambiguous-multi`  — the inbound names two or more recipients
 *                          but the channel only parsed one (typical
 *                          photo case: caption says "Paket für Anna
 *                          und Beate", label says just "Anna").
 *   - `parse-failed`     — vision tool threw on both primary +
 *                          fallback. Channel can't even tell what's
 *                          on the label; the agent asks the holder
 *                          to retype the recipient.
 */
export type Flow1ClarificationReason =
  | "low-conf"
  | "missing-recipient"
  | "ambiguous-multi"
  | "parse-failed";

/**
 * Synthetic the channel hands the agent on a Flow 1 disambiguation
 * fallthrough. Kept in English regardless of the holder's language:
 * the agent's reply uses `args.language` and the system prompt
 * localises the *output*, so this scaffolding text never reaches
 * end users.
 *
 * The shape matches the design in #109's body — recipient/confidence/
 * caption fields are embedded so the agent can quote them in its
 * clarifying question without re-running classification.
 */
export function buildFlow1ClarificationSynthetic(args: {
  readonly language: string;
  readonly reason: Flow1ClarificationReason;
  readonly source: "text" | "photo";
  readonly carrier?: string;
  readonly recipientName?: string;
  readonly confidence?: "low" | "medium" | "high";
  readonly caption?: string;
  readonly holderName?: string;
  readonly holderHouseNumber?: string;
}): string {
  const recipient = args.recipientName ?? "none";
  const confidence = args.confidence ?? "low";
  const carrier = args.carrier ?? "unknown";
  const fieldLabel = args.source === "photo" ? "Caption" : "Text";
  const captionLine =
    args.caption && args.caption.length > 0 ? args.caption : "(no caption)";
  const holder = args.holderName ?? "(unknown)";
  const holderHouse = args.holderHouseNumber ?? "?";
  return [
    `[FLOW_1 CLARIFICATION language=${args.language} reason=${args.reason}]`,
    `The channel parsed: carrier=${carrier} recipientName=${recipient} confidence=${confidence}.`,
    `${fieldLabel}: ${captionLine}.`,
    `Holder: ${holder} (house ${holderHouse}).`,
    `Your only job: ONE short clarifying question in ${args.language} to the holder.`,
    `Do NOT call any tools. Do NOT post to the group. Do NOT mention finding`,
    `neighbours, availability, or absence.`,
  ].join("\n");
}

/**
 * v2.1 #116 (Slice 3 of #113): private confirmation DM the channel
 * sends to the holder when a Flow 1 registration LINKS to a Flow 2
 * `ReceptionRequest` (the holder is fulfilling a pre-announced
 * "I won't be home" ask). The group ack is suppressed on that branch —
 * the original Flow 2 group post is the announcement — so the holder
 * needs a private ack so they know the channel registered the package
 * and the recipient was DM'd.
 *
 *     📦 Paket für <recipient> erkannt — <recipient> wurde benachrichtigt.
 *
 * Localised de/en/es/tr, same set as the other Flow 1 templates;
 * falls back to German.
 */
const HOLDER_CONFIRMATION_DM_TEMPLATES: Readonly<
  Record<SupportedLanguage, (recipientName: string) => string>
> = {
  de: (recipientName) =>
    `📦 Paket für ${recipientName} erkannt — ${recipientName} wurde benachrichtigt.`,
  en: (recipientName) =>
    `📦 Package for ${recipientName} recognised — ${recipientName} has been notified.`,
  es: (recipientName) =>
    `📦 Paquete para ${recipientName} reconocido — ${recipientName} ha sido avisado/a.`,
  tr: (recipientName) =>
    `📦 ${recipientName} için paket tanındı — ${recipientName} bilgilendirildi.`,
};

export function buildHolderConfirmationDmText(args: {
  readonly recipientName: string;
  readonly language: string | null | undefined;
}): string {
  return HOLDER_CONFIRMATION_DM_TEMPLATES[pickLanguage(args.language)](
    args.recipientName,
  );
}

/**
 * Cheap regex heuristic for "the caption names 2+ recipients but the
 * vision tool only returned 1". Detects:
 *
 *   - "Anna und Beate" / "Anna and Beate" (German/English conjunction)
 *   - "Anna, Beate" (comma between two capitalised words)
 *
 * Used by the photo route to upgrade a low-conf or missing-recipient
 * fallthrough to `reason=ambiguous-multi` so the agent's clarifying
 * question can ask about the second label directly ("Sehe ich noch
 * ein zweites Etikett?"). Returning false here means the channel
 * reports the primary reason; nothing breaks if the heuristic misses.
 */
export function captionLooksLikeMultiRecipient(
  caption: string | undefined,
): boolean {
  if (!caption) return false;
  // Two capitalised name-shaped tokens joined by "und" / "and" / comma.
  const re =
    /[A-ZÄÖÜ][\p{L}-]+(?:\s+[A-ZÄÖÜ][\p{L}-]+)?\s+(?:und|and|y|ve)\s+[A-ZÄÖÜ][\p{L}-]+|[A-ZÄÖÜ][\p{L}-]+\s*,\s*[A-ZÄÖÜ][\p{L}-]+/u;
  return re.test(caption);
}

// ---------------------------------------------------------------------------
// Holder-side handover — the counterpart to the `[Abgeholt]` surface above.
//
// `confirmPickup` authorises on `recipientResidentId`, which is `null` for
// every package addressed to someone who never registered. Those packages
// could not be closed by anyone, so the 48h reminder chased the holder
// indefinitely. These templates give the holder the exit: a `[Übergeben]`
// button on the reminder itself, plus copy for the DM-text equivalent.
// ---------------------------------------------------------------------------

/**
 * Single-button `[Übergeben]` keyboard, `callback_data:
 * confirm_handover:<package.id>`. Lands on the 48h reminder DM and on
 * the per-package disambiguation rows below.
 */
const HANDOVER_BUTTON_LABEL: Readonly<Record<SupportedLanguage, string>> = {
  de: "Übergeben",
  en: "Handed over",
  es: "Entregado",
  tr: "Teslim ettim",
};

export function buildHandoverKeyboard(
  packageId: string,
  raw?: string | null,
): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        {
          text: HANDOVER_BUTTON_LABEL[pickLanguage(raw)],
          callback_data: `confirm_handover:${packageId}`,
        },
      ],
    ],
  };
}

/**
 * Minimal package shape the disambiguation keyboard needs. Deliberately
 * narrower than `Package` so tests can build one inline.
 */
export interface HandoverChoice {
  readonly id: string;
  readonly recipientName: string;
  readonly recipientHouseNumber: string;
}

/**
 * One row per held package so a holder with several can close the right
 * one in a single tap. The pickup equivalent
 * (`buildDmTextPickupMultiplePackagesText`) instead points the user back
 * at earlier DMs, which is a dead end on the holder side — the holder
 * never received a per-package DM to scroll back to.
 *
 * Telegram caps `callback_data` at 64 bytes; `confirm_handover:` (17) plus
 * a `pkg_<ts36>_<rand6>` id (~20) leaves ample headroom. Rows are capped
 * at 8 to keep the keyboard tappable — beyond that the holder is told to
 * name the recipient instead.
 */
export const HANDOVER_CHOICE_LIMIT = 8;

export function buildHandoverDisambiguationKeyboard(
  choices: readonly HandoverChoice[],
): InlineKeyboardMarkup {
  return {
    inline_keyboard: choices.slice(0, HANDOVER_CHOICE_LIMIT).map((choice) => [
      {
        text: `${choice.recipientName} (Hs.${choice.recipientHouseNumber})`,
        callback_data: `confirm_handover:${choice.id}`,
      },
    ]),
  };
}

/**
 * Body of the 48h holder reminder. Composed here rather than by the
 * schedule's model: the reminder is the surface that malfunctioned in
 * prod, and a deterministic string is one less thing the model can
 * improvise. `carrier: "unknown"` drops the carrier word instead of
 * rendering "unknown package".
 */
const HOLDER_REMINDER_TEMPLATES: Readonly<
  Record<SupportedLanguage, (parcel: string, name: string, house: string) => string>
> = {
  de: (parcel, name, house) =>
    `Kleine Erinnerung: Du hast noch ${parcel} für ${name} (Hs.${house}). Schon übergeben? Dann tippe unten — dann höre ich mit den Erinnerungen auf.`,
  en: (parcel, name, house) =>
    `Quick reminder: you still have ${parcel} for ${name} (Hs.${house}). Already handed it over? Tap below and I'll stop reminding you.`,
  es: (parcel, name, house) =>
    `Recordatorio: todavía tienes ${parcel} para ${name} (Hs.${house}). ¿Ya lo entregaste? Toca abajo y dejo de recordártelo.`,
  tr: (parcel, name, house) =>
    `Küçük bir hatırlatma: ${name} için hâlâ ${parcel} var (Hs.${house}). Teslim ettin mi? Aşağıya dokun, hatırlatmayı keseyim.`,
};

const PARCEL_PHRASE: Readonly<
  Record<SupportedLanguage, (carrier: string | null) => string>
> = {
  de: (c) => (c ? `ein ${c}-Paket` : "ein Paket"),
  en: (c) => (c ? `a ${c} package` : "a package"),
  es: (c) => (c ? `un paquete de ${c}` : "un paquete"),
  tr: (c) => (c ? `bir ${c} kargosu` : "bir kargo"),
};

export function buildHolderReminderDmText(args: {
  readonly carrier: string;
  readonly recipientName: string;
  readonly recipientHouseNumber: string;
  readonly language: string | null | undefined;
}): string {
  const lang = pickLanguage(args.language);
  const carrier =
    args.carrier && args.carrier !== "unknown" ? args.carrier : null;
  return HOLDER_REMINDER_TEMPLATES[lang](
    PARCEL_PHRASE[lang](carrier),
    args.recipientName,
    args.recipientHouseNumber,
  );
}

const DM_TEXT_HANDOVER_CONFIRMED: Readonly<Record<SupportedLanguage, string>> = {
  de: "Danke — als übergeben notiert. Keine weiteren Erinnerungen dazu.",
  en: "Thanks — marked as handed over. No more reminders about it.",
  es: "Gracias — anotado como entregado. No te lo recuerdo más.",
  tr: "Teşekkürler — teslim edildi olarak not aldım. Artık hatırlatmayacağım.",
};

export function buildDmTextHandoverConfirmedText(
  raw: string | null | undefined,
): string {
  return DM_TEXT_HANDOVER_CONFIRMED[pickLanguage(raw)];
}

const DM_TEXT_HANDOVER_NO_OPEN: Readonly<Record<SupportedLanguage, string>> = {
  de: "Du hältst aktuell kein Paket für jemanden — es gibt nichts zu schließen.",
  en: "You're not holding a package for anyone right now — nothing to close.",
  es: "Ahora mismo no guardas ningún paquete de nadie — no hay nada que cerrar.",
  tr: "Şu anda kimse için paket tutmuyorsun — kapatılacak bir şey yok.",
};

export function buildDmTextHandoverNoOpenText(
  raw: string | null | undefined,
): string {
  return DM_TEXT_HANDOVER_NO_OPEN[pickLanguage(raw)];
}

const DM_TEXT_HANDOVER_MULTIPLE: Readonly<Record<SupportedLanguage, string>> = {
  de: "Welches Paket hast du übergeben?",
  en: "Which package did you hand over?",
  es: "¿Qué paquete entregaste?",
  tr: "Hangi paketi teslim ettin?",
};

export function buildDmTextHandoverMultipleText(
  raw: string | null | undefined,
): string {
  return DM_TEXT_HANDOVER_MULTIPLE[pickLanguage(raw)];
}

/**
 * Shown when the holder is holding more packages than the keyboard can
 * carry. Rare enough that a name prompt beats paginating.
 */
const DM_TEXT_HANDOVER_TOO_MANY: Readonly<Record<SupportedLanguage, string>> = {
  de: "Du hältst gerade viele Pakete. Schreib mir den Namen der Person, der du es übergeben hast.",
  en: "You're holding a lot of packages right now. Tell me the name of the person you handed it to.",
  es: "Ahora mismo guardas muchos paquetes. Dime el nombre de la persona a la que se lo entregaste.",
  tr: "Şu anda çok fazla paket tutuyorsun. Kime teslim ettiğini yaz.",
};

export function buildDmTextHandoverTooManyText(
  raw: string | null | undefined,
): string {
  return DM_TEXT_HANDOVER_TOO_MANY[pickLanguage(raw)];
}
