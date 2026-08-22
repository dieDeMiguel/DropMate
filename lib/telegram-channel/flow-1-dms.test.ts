import { describe, expect, it } from "vitest";

import {
  buildDmTextPickupAlreadyDoneText,
  buildDmTextPickupConfirmedText,
  buildDmTextPickupMultiplePackagesText,
  buildDmTextPickupNoOpenPackagesText,
  buildDmTextPickupRetryText,
  buildDmTextPickupWaitingOnVolunteerText,
  buildDmTextHandoverConfirmedText,
  buildDmTextHandoverMultipleText,
  buildDmTextHandoverNoOpenText,
  buildDmTextHandoverTooManyText,
  buildFlow1ClarificationSynthetic,
  buildGroupAckText,
  buildGroupLabelPrivacyNudge,
  buildHandoverDisambiguationKeyboard,
  buildHandoverKeyboard,
  buildHolderReminderDmText,
  HANDOVER_CHOICE_LIMIT,
  buildHolderConfirmationDmText,
  buildHolderPackageStatusDmText,
  buildHolderNotRegisteredNudge,
  buildPickupKeyboard,
  buildRecipientDmText,
  buildUnknownRecipientGroupQuestion,
  captionLooksLikeMultiRecipient,
} from "./flow-1-dms.js";
import type { HolderSummary, ResidentRecipientSummary } from "../package.js";

const holder: HolderSummary = {
  id: "100",
  platformId: "100",
  name: "Anna Müller",
  houseNumber: "12",
  floor: "Erdgeschoss",
  buzzerName: "Wohngemeinschaft",
  language: "de",
};

const recipient: ResidentRecipientSummary = {
  id: "200",
  name: "Marlene Hartmann",
  houseNumber: "88",
  language: "de",
  floor: "V.",
  buzzerName: "Hartmann",
};

describe("flow-1-dms", () => {
  describe("buildGroupAckText", () => {
    it("names both parties and their house numbers, no buzzer/floor leak", () => {
      const text = buildGroupAckText({ holder, recipient });
      expect(text).toBe(
        "📦 Paket von Anna Müller (12) an Marlene Hartmann (88).",
      );
      // PRD §9 privacy: holder's buzzer + floor must never appear in the
      // group ack.
      expect(text).not.toContain("Erdgeschoss");
      expect(text).not.toContain("Wohngemeinschaft");
    });
  });

  describe("buildRecipientDmText", () => {
    it("renders floor + buzzer in the recipient DM when present", () => {
      const text = buildRecipientDmText({ holder, recipient });
      expect(text).toContain("Hi Marlene Hartmann!");
      expect(text).toContain("Anna Müller hat ein Paket für dich angenommen.");
      expect(text).toContain("📍 12, Stock Erdgeschoss — Klingel Wohngemeinschaft");
      expect(text).toContain("[Abgeholt]");
    });

    it("v2.1 #114: no longer points the recipient at the group [Abgeholt] button (the group ack carries no keyboard)", () => {
      const text = buildRecipientDmText({ holder, recipient });
      // Regression pin: the pre-#114 wording said "tippe einfach auf
      // [Abgeholt] hier oder in der Gruppe." The group keyboard is
      // gone — the DM must NOT reference the group button anymore.
      expect(text).not.toContain("in der Gruppe");
      expect(text).not.toContain("oder in der Gruppe");
    });

    it("omits the floor clause when holder.floor is null", () => {
      const text = buildRecipientDmText({
        holder: { ...holder, floor: null },
        recipient,
      });
      expect(text).toContain("📍 12 — Klingel Wohngemeinschaft");
      expect(text).not.toContain("Stock");
    });

    it("omits the buzzer clause when holder.buzzerName is null", () => {
      const text = buildRecipientDmText({
        holder: { ...holder, buzzerName: null },
        recipient,
      });
      expect(text).toContain("📍 12, Stock Erdgeschoss");
      expect(text).not.toContain("Klingel");
    });

    it("renders bare house number when both floor + buzzer are null", () => {
      const text = buildRecipientDmText({
        holder: { ...holder, floor: null, buzzerName: null },
        recipient,
      });
      expect(text).toContain("📍 12\n");
    });
  });

  describe("buildPickupKeyboard", () => {
    it("renders one row with one Abgeholt button carrying the package id in callback_data", () => {
      const keyboard = buildPickupKeyboard("pkg_42");
      expect(keyboard.inline_keyboard).toHaveLength(1);
      expect(keyboard.inline_keyboard[0]).toHaveLength(1);
      const button = keyboard.inline_keyboard[0]![0]!;
      expect(button.text).toBe("Abgeholt");
      expect(button.callback_data).toBe("confirm_pickup:pkg_42");
    });

    it("respects Telegram's 64-byte callback_data limit for plausible package ids", () => {
      const keyboard = buildPickupKeyboard("pkg_lZ4xK3_aBc123");
      const button = keyboard.inline_keyboard[0]![0]!;
      expect(button.callback_data.length).toBeLessThanOrEqual(64);
    });
  });

  describe("buildHolderNotRegisteredNudge", () => {
    it("returns the German nudge by default", () => {
      expect(buildHolderNotRegisteredNudge(null)).toBe(
        "Um Pakete für andere zu registrieren, registriere dich zuerst mit /register.",
      );
    });

    it("returns the English nudge for 'en'", () => {
      expect(buildHolderNotRegisteredNudge("en")).toBe(
        "To register packages for neighbours, please /register first.",
      );
    });

    it("falls back to German for unsupported languages", () => {
      expect(buildHolderNotRegisteredNudge("ja")).toBe(
        "Um Pakete für andere zu registrieren, registriere dich zuerst mit /register.",
      );
    });
  });

  // v2.1 #110: DM-text pickup-confirmation fallback templates.
  describe("buildDmTextPickupNoOpenPackagesText", () => {
    it("returns German by default", () => {
      expect(buildDmTextPickupNoOpenPackagesText(null)).toBe(
        "Du hast aktuell kein offenes Paket bei mir.",
      );
    });
    it("returns English for 'en'", () => {
      expect(buildDmTextPickupNoOpenPackagesText("en")).toBe(
        "You don't have any open packages with me right now.",
      );
    });
    it("returns Spanish for 'es'", () => {
      expect(buildDmTextPickupNoOpenPackagesText("es")).toBe(
        "Ahora mismo no tienes ningún paquete pendiente conmigo.",
      );
    });
    it("returns Turkish for 'tr'", () => {
      expect(buildDmTextPickupNoOpenPackagesText("tr")).toBe(
        "Şu anda bende açık bir paketin yok.",
      );
    });
    it("falls back to German for unsupported languages", () => {
      expect(buildDmTextPickupNoOpenPackagesText("ja")).toBe(
        "Du hast aktuell kein offenes Paket bei mir.",
      );
    });
  });

  describe("buildDmTextPickupMultiplePackagesText", () => {
    it("renders the German disambiguation prompt pointing to the per-package DM above", () => {
      const text = buildDmTextPickupMultiplePackagesText("de");
      expect(text).toBe(
        "Du hast mehrere offene Pakete. Bitte tippe [Abgeholt] in der entsprechenden DM oben — ich habe dir für jedes Paket eine eigene Nachricht geschickt.",
      );
      // Regression pin: the prompt must mention [Abgeholt] verbatim so
      // the writer can pattern-match it on the DM surface (v2.1 #114
      // killed the literal button text on the group).
      expect(text).toContain("[Abgeholt]");
    });
    it("v2.1 #115 — German prompt no longer points at 'die Gruppe' (the group keyboard is gone since #114)", () => {
      const text = buildDmTextPickupMultiplePackagesText("de");
      expect(text).not.toContain("in der Gruppe");
      expect(text).not.toContain("Gruppe");
    });
    it("renders English for 'en' with [Abgeholt] pointing at the DM above", () => {
      const text = buildDmTextPickupMultiplePackagesText("en");
      expect(text).toContain("[Abgeholt]");
      expect(text).toContain("DM above");
      expect(text).not.toContain("in the group");
      expect(text).not.toContain("group");
    });
    it("renders Spanish for 'es' with [Abgeholt] pointing at the DM above", () => {
      const text = buildDmTextPickupMultiplePackagesText("es");
      expect(text).toContain("[Abgeholt]");
      expect(text).toContain("arriba");
      expect(text).not.toContain("en el grupo");
      expect(text).not.toContain("grupo");
    });
    it("renders Turkish for 'tr' with [Abgeholt] pointing at the DM above", () => {
      const text = buildDmTextPickupMultiplePackagesText("tr");
      expect(text).toContain("[Abgeholt]");
      expect(text).toContain("yukarıdaki");
      expect(text).not.toContain("gruptaki");
      expect(text).not.toContain("grup");
    });
    it("falls back to German for unsupported languages", () => {
      const text = buildDmTextPickupMultiplePackagesText("ja");
      expect(text).toBe(
        "Du hast mehrere offene Pakete. Bitte tippe [Abgeholt] in der entsprechenden DM oben — ich habe dir für jedes Paket eine eigene Nachricht geschickt.",
      );
    });
  });

  describe("buildDmTextPickupConfirmedText", () => {
    it("returns the German confirmation by default", () => {
      expect(buildDmTextPickupConfirmedText(null)).toBe("Hab notiert — danke!");
    });
    it("returns English for 'en'", () => {
      expect(buildDmTextPickupConfirmedText("en")).toBe("Got it — thanks!");
    });
    it("returns Spanish for 'es'", () => {
      expect(buildDmTextPickupConfirmedText("es")).toBe("Anotado — ¡gracias!");
    });
    it("returns Turkish for 'tr'", () => {
      expect(buildDmTextPickupConfirmedText("tr")).toBe(
        "Not aldım — teşekkürler!",
      );
    });
  });

  describe("buildDmTextPickupAlreadyDoneText", () => {
    it("matches the toast text from pickup-dms.ts (same UX promise across surfaces)", () => {
      // The toast on the button-tap path and the DM on the text path
      // should say the same thing in the same language — otherwise the
      // user gets confused about whether something different happened.
      expect(buildDmTextPickupAlreadyDoneText("de")).toBe(
        "Dieses Paket wurde schon abgeholt.",
      );
      expect(buildDmTextPickupAlreadyDoneText("en")).toBe(
        "This package has already been picked up.",
      );
    });
  });

  describe("buildDmTextPickupRetryText", () => {
    it("returns a German retry prompt by default", () => {
      expect(buildDmTextPickupRetryText(null)).toBe(
        "Etwas ist schiefgelaufen. Bitte gleich nochmal versuchen.",
      );
    });
    it("returns English for 'en'", () => {
      expect(buildDmTextPickupRetryText("en")).toBe(
        "Something went wrong. Please try again in a moment.",
      );
    });
  });

  // v2.1 #122: defensive "waiting on volunteer" DM the channel sends
  // when the 0-match pickup branch fires but the caller has a matched
  // ReceptionRequest as requester.
  describe("buildDmTextPickupWaitingOnVolunteerText (v2.1 #122)", () => {
    it("renders the German variant naming the volunteer by default", () => {
      expect(
        buildDmTextPickupWaitingOnVolunteerText({
          volunteerName: "Lukas Schmidt",
          language: null,
        }),
      ).toBe(
        "Dein Paket ist noch nicht da – Lukas Schmidt nimmt es für dich an. Ich melde mich, sobald sie es übergibt.",
      );
    });
    it("renders English for 'en'", () => {
      expect(
        buildDmTextPickupWaitingOnVolunteerText({
          volunteerName: "Lukas Schmidt",
          language: "en",
        }),
      ).toBe(
        "Your package isn't here yet — Lukas Schmidt is collecting it for you. I'll DM you the moment they hand it over.",
      );
    });
    it("renders Spanish for 'es'", () => {
      expect(
        buildDmTextPickupWaitingOnVolunteerText({
          volunteerName: "Lukas Schmidt",
          language: "es",
        }),
      ).toBe(
        "Tu paquete aún no ha llegado — Lukas Schmidt lo está recogiendo para ti. Te aviso en cuanto te lo entregue.",
      );
    });
    it("renders Turkish for 'tr'", () => {
      expect(
        buildDmTextPickupWaitingOnVolunteerText({
          volunteerName: "Lukas Schmidt",
          language: "tr",
        }),
      ).toBe(
        "Paketin henüz gelmedi — Lukas Schmidt onu senin için alıyor. Sana teslim eder etmez yazarım.",
      );
    });
    it("falls back to German for unsupported languages", () => {
      expect(
        buildDmTextPickupWaitingOnVolunteerText({
          volunteerName: "Lukas Schmidt",
          language: "ja",
        }),
      ).toBe(
        "Dein Paket ist noch nicht da – Lukas Schmidt nimmt es für dich an. Ich melde mich, sobald sie es übergibt.",
      );
    });
    it("falls back to the volunteer-name-free phrasing when the volunteer name is null", () => {
      expect(
        buildDmTextPickupWaitingOnVolunteerText({
          volunteerName: null,
          language: "en",
        }),
      ).toBe(
        "Your package isn't here yet — a neighbour is collecting it for you. I'll DM you the moment they hand it over.",
      );
    });
    it("falls back to the volunteer-name-free phrasing when the volunteer name is whitespace", () => {
      // Defends against `getResident().name` returning an empty / whitespace
      // string — render the generic phrasing rather than a broken sentence.
      expect(
        buildDmTextPickupWaitingOnVolunteerText({
          volunteerName: "   ",
          language: "de",
        }),
      ).toBe(
        "Dein Paket ist noch nicht da – ein:e Nachbar:in nimmt es für dich an. Ich melde mich, sobald es übergeben wird.",
      );
    });
  });

  describe("buildGroupLabelPrivacyNudge (v2.1 #128)", () => {
    it("renders the German nudge by default", () => {
      const dm = buildGroupLabelPrivacyNudge("de");
      expect(dm).toMatch(/Etikett/i);
      expect(dm).toMatch(/DM/);
      // PRD §9 + #128: the copy must NAME the privacy concern (the
      // recipient's name / house number is what leaks to the group).
      expect(dm).toMatch(/Name|Hausnummer/i);
    });
    it("renders the English nudge for 'en'", () => {
      const dm = buildGroupLabelPrivacyNudge("en");
      expect(dm).toMatch(/label/i);
      expect(dm).toMatch(/DM/);
      expect(dm).toMatch(/recipient/i);
    });
    it("renders the Spanish nudge for 'es'", () => {
      const dm = buildGroupLabelPrivacyNudge("es");
      expect(dm).toMatch(/etiqueta/i);
      expect(dm).toMatch(/DM/);
    });
    it("renders the Turkish nudge for 'tr'", () => {
      const dm = buildGroupLabelPrivacyNudge("tr");
      expect(dm).toMatch(/etiket/i);
      expect(dm).toMatch(/DM/);
    });
    it("falls back to German on unknown language code", () => {
      const dm = buildGroupLabelPrivacyNudge("ja");
      expect(dm).toMatch(/Etikett/i);
    });
    it("falls back to German on null input", () => {
      const dm = buildGroupLabelPrivacyNudge(null);
      expect(dm).toMatch(/Etikett/i);
    });
  });

  describe("buildUnknownRecipientGroupQuestion (v2.1 #109)", () => {
    it("renders the German question by default", () => {
      expect(buildUnknownRecipientGroupQuestion("Foo", null)).toBe(
        "📦 Paket für Foo – kennt jemand Foo?",
      );
    });
    it("renders English / Spanish / Turkish variants", () => {
      expect(buildUnknownRecipientGroupQuestion("Foo", "en")).toBe(
        "📦 Package for Foo – does anyone know Foo?",
      );
      expect(buildUnknownRecipientGroupQuestion("Foo", "es")).toBe(
        "📦 Paquete para Foo – ¿alguien conoce a Foo?",
      );
      expect(buildUnknownRecipientGroupQuestion("Foo", "tr")).toBe(
        "📦 Foo için paket – Foo adında birini tanıyan var mı?",
      );
    });
    it("falls back to German on unknown language codes", () => {
      expect(buildUnknownRecipientGroupQuestion("Foo", "ja")).toBe(
        "📦 Paket für Foo – kennt jemand Foo?",
      );
    });
  });

  describe("buildFlow1ClarificationSynthetic (v2.1 #109)", () => {
    it("renders the required header line + the agent's hard prohibitions", () => {
      const synthetic = buildFlow1ClarificationSynthetic({
        language: "de",
        reason: "low-conf",
        source: "photo",
        carrier: "DHL",
        recipientName: "Foo",
        confidence: "low",
        caption: "Paket für jemanden",
        holderName: "Anna",
        holderHouseNumber: "12",
      });
      expect(synthetic).toContain(
        "[FLOW_1 CLARIFICATION language=de reason=low-conf]",
      );
      expect(synthetic).toContain(
        "The channel parsed: carrier=DHL recipientName=Foo confidence=low.",
      );
      expect(synthetic).toContain("Caption: Paket für jemanden.");
      expect(synthetic).toContain("Holder: Anna (house 12).");
      expect(synthetic).toContain("ONE short clarifying question in de");
      // Hard prohibitions
      expect(synthetic).toContain("Do NOT call any tools");
      expect(synthetic).toContain("Do NOT post to the group");
      expect(synthetic).toContain("Do NOT mention finding");
    });

    it("uses 'Text:' for the source label on the text path (vs 'Caption:' for photo)", () => {
      const photoSynthetic = buildFlow1ClarificationSynthetic({
        language: "de",
        reason: "missing-recipient",
        source: "photo",
        caption: "Hi",
      });
      const textSynthetic = buildFlow1ClarificationSynthetic({
        language: "de",
        reason: "missing-recipient",
        source: "text",
        caption: "Hi",
      });
      expect(photoSynthetic).toContain("Caption: Hi.");
      expect(textSynthetic).toContain("Text: Hi.");
    });

    it("renders '(no caption)' when caption is empty or absent", () => {
      const synthetic = buildFlow1ClarificationSynthetic({
        language: "de",
        reason: "parse-failed",
        source: "photo",
      });
      expect(synthetic).toContain("Caption: (no caption).");
    });

    it("renders '(unknown)' / '?' placeholders when holder fields are absent", () => {
      const synthetic = buildFlow1ClarificationSynthetic({
        language: "de",
        reason: "parse-failed",
        source: "photo",
      });
      expect(synthetic).toContain("Holder: (unknown) (house ?).");
    });

    it("renders 'none' for recipientName when absent", () => {
      const synthetic = buildFlow1ClarificationSynthetic({
        language: "de",
        reason: "missing-recipient",
        source: "photo",
        confidence: "high",
      });
      expect(synthetic).toContain("recipientName=none");
    });

    it("forwards the language code to the agent prompt verbatim (en/es/tr)", () => {
      for (const language of ["en", "es", "tr"]) {
        const synthetic = buildFlow1ClarificationSynthetic({
          language,
          reason: "low-conf",
          source: "text",
        });
        expect(synthetic).toContain(
          `[FLOW_1 CLARIFICATION language=${language} reason=low-conf]`,
        );
        expect(synthetic).toContain(
          `ONE short clarifying question in ${language}`,
        );
      }
    });
  });

  describe("buildHolderConfirmationDmText (v2.1 #116 — Flow 2 fulfillment suppression branch)", () => {
    it("renders the German confirmation by default and names the recipient twice", () => {
      const text = buildHolderConfirmationDmText({
        recipientName: "Patricia Höfer",
        language: "de",
      });
      expect(text).toBe(
        "📦 Paket für Patricia Höfer erkannt — Patricia Höfer wurde benachrichtigt.",
      );
    });
    it("renders English for 'en'", () => {
      const text = buildHolderConfirmationDmText({
        recipientName: "Patricia",
        language: "en",
      });
      expect(text).toBe(
        "📦 Package for Patricia recognised — Patricia has been notified.",
      );
    });
    it("renders Spanish for 'es'", () => {
      const text = buildHolderConfirmationDmText({
        recipientName: "Patricia",
        language: "es",
      });
      expect(text).toBe(
        "📦 Paquete para Patricia reconocido — Patricia ha sido avisado/a.",
      );
    });
    it("renders Turkish for 'tr'", () => {
      const text = buildHolderConfirmationDmText({
        recipientName: "Patricia",
        language: "tr",
      });
      expect(text).toBe(
        "📦 Patricia için paket tanındı — Patricia bilgilendirildi.",
      );
    });
    it("falls back to German for unsupported languages", () => {
      const text = buildHolderConfirmationDmText({
        recipientName: "Patricia",
        language: "ja",
      });
      expect(text).toContain("erkannt");
      expect(text).toContain("benachrichtigt");
    });
    it("falls back to German on null / undefined language", () => {
      const a = buildHolderConfirmationDmText({
        recipientName: "Patricia",
        language: null,
      });
      const b = buildHolderConfirmationDmText({
        recipientName: "Patricia",
        language: undefined,
      });
      expect(a).toContain("erkannt");
      expect(b).toContain("erkannt");
    });
    it("does NOT leak the holder's house/buzzer/floor (privacy)", () => {
      // The whole purpose of this DM is to ack the holder; we never
      // restate their own address back at them and we definitely
      // don't include the recipient's private fields (which the
      // recipient DM separately covers).
      const text = buildHolderConfirmationDmText({
        recipientName: "Patricia",
        language: "de",
      });
      expect(text).not.toMatch(/Klingel|Stock|Erdgeschoss/);
    });
  });

  describe("buildHolderPackageStatusDmText", () => {
    it("confirms that a registered recipient can receive private pickup details", () => {
      const text = buildHolderPackageStatusDmText({
        recipientName: "Marlene Hartmann",
        language: "en",
        status: "registered",
      });
      expect(text).toContain("Package for Marlene Hartmann registered");
      expect(text).toContain("registered with DropMate");
      expect(text).toContain("send the pickup details privately");
    });

    it("tells the holder to contact an unknown recipient and reports the group question", () => {
      const text = buildHolderPackageStatusDmText({
        recipientName: "Laura Struck",
        language: "en",
        status: "unknown",
        groupAsked: true,
      });
      expect(text).toContain("not registered with DropMate");
      expect(text).toContain("contact them directly");
      expect(text).toContain("ask the group");
    });

    it("distinguishes a known Telegram user who still needs to register", () => {
      const text = buildHolderPackageStatusDmText({
        recipientName: "Taylor Example",
        language: "en",
        status: "known_telegram",
      });
      expect(text).toContain("recognise Taylor Example from Telegram");
      expect(text).toContain("not registered with DropMate yet");
      expect(text).toContain("/register");
    });

    it("localises to German, Spanish, and Turkish", () => {
      expect(
        buildHolderPackageStatusDmText({
          recipientName: "Foo",
          language: "de",
          status: "unknown",
        }),
      ).toMatch(/nicht bei DropMate registriert/);
      expect(
        buildHolderPackageStatusDmText({
          recipientName: "Foo",
          language: "es",
          status: "registered",
        }),
      ).toMatch(/registrado\/a en DropMate/);
      expect(
        buildHolderPackageStatusDmText({
          recipientName: "Foo",
          language: "tr",
          status: "known_telegram",
        }),
      ).toMatch(/henüz DropMate'e kayıtlı değil/);
    });
  });

  describe("captionLooksLikeMultiRecipient (v2.1 #109 ambiguous-multi heuristic)", () => {
    it("detects 'Anna und Beate' style German conjunction", () => {
      expect(captionLooksLikeMultiRecipient("Paket für Anna und Beate")).toBe(
        true,
      );
    });
    it("detects 'Anna and Beate' style English conjunction", () => {
      expect(captionLooksLikeMultiRecipient("Package for Anna and Beate")).toBe(
        true,
      );
    });
    it("detects 'Anna, Beate' comma-separated names", () => {
      expect(captionLooksLikeMultiRecipient("Paket für Anna, Beate")).toBe(
        true,
      );
    });
    it("returns false for single-recipient captions", () => {
      expect(captionLooksLikeMultiRecipient("Paket für Anna")).toBe(false);
    });
    it("returns false on empty / absent caption", () => {
      expect(captionLooksLikeMultiRecipient(undefined)).toBe(false);
      expect(captionLooksLikeMultiRecipient("")).toBe(false);
    });
  });

  // -------------------------------------------------------------------
  // Holder-side handover surface. Exists because a package whose
  // recipient never registered has `recipientResidentId: null` and so
  // can never be closed by the recipient route — the 48h cron kept
  // re-firing at the holder with no way to answer.
  // -------------------------------------------------------------------

  describe("buildHandoverKeyboard", () => {
    it("emits a single confirm_handover button carrying the package id", () => {
      const kb = buildHandoverKeyboard("pkg_42", "de");
      expect(kb.inline_keyboard).toHaveLength(1);
      expect(kb.inline_keyboard[0]).toHaveLength(1);
      expect(kb.inline_keyboard[0]![0]!.callback_data).toBe(
        "confirm_handover:pkg_42",
      );
      expect(kb.inline_keyboard[0]![0]!.text).toBe("Übergeben");
    });

    it("localises the label to en/es/tr and falls back to German", () => {
      expect(buildHandoverKeyboard("p", "en").inline_keyboard[0]![0]!.text).toBe(
        "Handed over",
      );
      expect(buildHandoverKeyboard("p", "es").inline_keyboard[0]![0]!.text).toBe(
        "Entregado",
      );
      expect(buildHandoverKeyboard("p", "tr").inline_keyboard[0]![0]!.text).toBe(
        "Teslim ettim",
      );
      expect(buildHandoverKeyboard("p", "ja").inline_keyboard[0]![0]!.text).toBe(
        "Übergeben",
      );
      expect(buildHandoverKeyboard("p", null).inline_keyboard[0]![0]!.text).toBe(
        "Übergeben",
      );
      expect(buildHandoverKeyboard("p").inline_keyboard[0]![0]!.text).toBe(
        "Übergeben",
      );
    });

    it("stays inside Telegram's 64-byte callback_data cap for a realistic id", () => {
      const data = buildHandoverKeyboard("pkg_m1x8f2k9_a7b3c1")
        .inline_keyboard[0]![0]!.callback_data;
      expect(Buffer.byteLength(data!, "utf8")).toBeLessThanOrEqual(64);
    });
  });

  describe("buildHandoverDisambiguationKeyboard", () => {
    const choices = [
      { id: "pkg_1", recipientName: "Laura Struck", recipientHouseNumber: "9" },
      { id: "pkg_2", recipientName: "Jonas Weber", recipientHouseNumber: "12" },
    ];

    it("renders one row per package, each naming the recipient", () => {
      const kb = buildHandoverDisambiguationKeyboard(choices);
      expect(kb.inline_keyboard).toHaveLength(2);
      expect(kb.inline_keyboard[0]![0]!.text).toBe("Laura Struck (Hs.9)");
      expect(kb.inline_keyboard[0]![0]!.callback_data).toBe(
        "confirm_handover:pkg_1",
      );
      expect(kb.inline_keyboard[1]![0]!.callback_data).toBe(
        "confirm_handover:pkg_2",
      );
    });

    it("caps rows at HANDOVER_CHOICE_LIMIT", () => {
      const many = Array.from({ length: HANDOVER_CHOICE_LIMIT + 4 }, (_, i) => ({
        id: `pkg_${i}`,
        recipientName: `Person ${i}`,
        recipientHouseNumber: "1",
      }));
      expect(
        buildHandoverDisambiguationKeyboard(many).inline_keyboard,
      ).toHaveLength(HANDOVER_CHOICE_LIMIT);
    });

    it("returns an empty keyboard for no choices rather than throwing", () => {
      expect(buildHandoverDisambiguationKeyboard([]).inline_keyboard).toEqual(
        [],
      );
    });
  });

  describe("buildHolderReminderDmText", () => {
    const base = {
      carrier: "DHL",
      recipientName: "Laura Struck",
      recipientHouseNumber: "9",
    };

    it("names the carrier, recipient and house in all four languages", () => {
      for (const language of ["de", "en", "es", "tr"] as const) {
        const text = buildHolderReminderDmText({ ...base, language });
        expect(text).toContain("DHL");
        expect(text).toContain("Laura Struck");
        expect(text).toContain("9");
      }
    });

    it("drops the carrier word when the carrier is unknown", () => {
      const text = buildHolderReminderDmText({
        ...base,
        carrier: "unknown",
        language: "en",
      });
      expect(text).not.toMatch(/unknown/i);
      expect(text).toContain("a package");
    });

    it("falls back to German for an unsupported language", () => {
      expect(buildHolderReminderDmText({ ...base, language: "ja" })).toBe(
        buildHolderReminderDmText({ ...base, language: "de" }),
      );
    });
  });

  describe("handover DM copy", () => {
    const builders = [
      buildDmTextHandoverConfirmedText,
      buildDmTextHandoverNoOpenText,
      buildDmTextHandoverMultipleText,
      buildDmTextHandoverTooManyText,
    ];

    it("returns distinct non-empty copy for every language", () => {
      for (const build of builders) {
        const seen = new Set<string>();
        for (const language of ["de", "en", "es", "tr"] as const) {
          const text = build(language);
          expect(text.length).toBeGreaterThan(0);
          seen.add(text);
        }
        // Four languages must not collapse to one string — a copy-paste
        // slip in the table would otherwise pass silently.
        expect(seen.size).toBe(4);
      }
    });

    it("falls back to German for unknown / absent languages", () => {
      for (const build of builders) {
        expect(build("ja")).toBe(build("de"));
        expect(build(null)).toBe(build("de"));
        expect(build(undefined)).toBe(build("de"));
      }
    });

    it("promises the reminders stop, which is the point of the button", () => {
      expect(buildDmTextHandoverConfirmedText("de")).toMatch(/Erinnerungen/i);
      expect(buildDmTextHandoverConfirmedText("en")).toMatch(/reminders/i);
    });
  });
});
