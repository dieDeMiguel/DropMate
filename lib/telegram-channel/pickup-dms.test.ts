import { describe, expect, it } from "vitest";

import {
  buildHandoverRecipientNoticeDmText,
  buildHolderThanksDmText,
  buildRecipientReadyToPickUpDmText,
  buildVolunteerEarlyArrivalAckDmText,
  handoverNotHolderToast,
  pickupAlreadyDoneToast,
  pickupNotRecipientToast,
  pickupRetryToast,
} from "./pickup-dms.js";
import type {
  PickupHolderSummary,
  PickupRecipientSummary,
} from "../pickup.js";

const holder: PickupHolderSummary = {
  id: "100",
  platformId: "100",
  name: "Anna Müller",
  houseNumber: "12",
  language: "de",
};

const recipient: PickupRecipientSummary = {
  id: "200",
  name: "Marlene Hartmann",
  houseNumber: "88",
  language: "de",
};

describe("pickup-dms (v2.1 #108)", () => {
  describe("buildHolderThanksDmText", () => {
    it("renders the German thanks DM by default", () => {
      const text = buildHolderThanksDmText({ holder, recipient });
      expect(text).toBe(
        "Marlene Hartmann hat das Paket abgeholt – danke fürs Annehmen!",
      );
    });

    it("renders the English variant when holder language is en", () => {
      const text = buildHolderThanksDmText({
        holder: { ...holder, language: "en" },
        recipient,
      });
      expect(text).toBe(
        "Marlene Hartmann has picked up the package — thanks for taking it in!",
      );
    });

    it("renders the Spanish variant when holder language is es", () => {
      const text = buildHolderThanksDmText({
        holder: { ...holder, language: "es" },
        recipient,
      });
      expect(text).toContain("Marlene Hartmann");
      expect(text).toContain("recogido");
    });

    it("renders the Turkish variant when holder language is tr", () => {
      const text = buildHolderThanksDmText({
        holder: { ...holder, language: "tr" },
        recipient,
      });
      expect(text).toContain("Marlene Hartmann");
      expect(text).toContain("teşekkürler");
    });

    it("falls back to German when holder language is unknown / null", () => {
      const text = buildHolderThanksDmText({
        holder: { ...holder, language: null },
        recipient,
      });
      expect(text).toBe(
        "Marlene Hartmann hat das Paket abgeholt – danke fürs Annehmen!",
      );
    });
  });

  describe("pickupNotRecipientToast", () => {
    it("returns localised toast for each supported language", () => {
      expect(pickupNotRecipientToast("de")).toBe(
        "Du bist nicht der Empfänger dieses Pakets.",
      );
      expect(pickupNotRecipientToast("en")).toBe(
        "You are not the recipient of this package.",
      );
      expect(pickupNotRecipientToast("es")).toBe(
        "No eres el destinatario de este paquete.",
      );
      expect(pickupNotRecipientToast("tr")).toBe(
        "Bu paketin alıcısı sen değilsin.",
      );
    });

    it("falls back to German for unknown / null languages", () => {
      expect(pickupNotRecipientToast(null)).toBe(
        "Du bist nicht der Empfänger dieses Pakets.",
      );
      expect(pickupNotRecipientToast("ja")).toBe(
        "Du bist nicht der Empfänger dieses Pakets.",
      );
    });
  });

  describe("pickupAlreadyDoneToast", () => {
    it("returns localised toast for each supported language", () => {
      expect(pickupAlreadyDoneToast("de")).toBe(
        "Dieses Paket wurde schon abgeholt.",
      );
      expect(pickupAlreadyDoneToast("en")).toBe(
        "This package has already been picked up.",
      );
      expect(pickupAlreadyDoneToast("es")).toBe(
        "Este paquete ya ha sido recogido.",
      );
      expect(pickupAlreadyDoneToast("tr")).toBe(
        "Bu paket zaten alınmış.",
      );
    });

    it("falls back to German for unknown languages", () => {
      expect(pickupAlreadyDoneToast(undefined)).toBe(
        "Dieses Paket wurde schon abgeholt.",
      );
    });
  });

  describe("pickupRetryToast", () => {
    it("returns localised generic retry toast", () => {
      expect(pickupRetryToast("de")).toBe(
        "Etwas ist schiefgelaufen. Bitte erneut versuchen.",
      );
      expect(pickupRetryToast("en")).toBe(
        "Something went wrong. Please try again.",
      );
      expect(pickupRetryToast("es")).toBe(
        "Algo salió mal. Por favor inténtalo de nuevo.",
      );
      expect(pickupRetryToast("tr")).toBe(
        "Bir şeyler ters gitti. Lütfen tekrar deneyin.",
      );
      expect(pickupRetryToast(null)).toBe(
        "Etwas ist schiefgelaufen. Bitte erneut versuchen.",
      );
    });
  });

  describe("buildRecipientReadyToPickUpDmText (v2.1 #121)", () => {
    it("renders the German variant for the volunteer's stored language", () => {
      const text = buildRecipientReadyToPickUpDmText({
        volunteerName: "Lukas Schmidt",
        language: "de",
      });
      expect(text).toBe(
        "Lukas Schmidt hat das Paket abgeholt – du kannst es jetzt abholen.",
      );
    });

    it("renders the English variant", () => {
      const text = buildRecipientReadyToPickUpDmText({
        volunteerName: "Lukas Schmidt",
        language: "en",
      });
      expect(text).toBe(
        "Lukas Schmidt has picked up the package — you can now pick it up.",
      );
    });

    it("renders the Spanish variant", () => {
      const text = buildRecipientReadyToPickUpDmText({
        volunteerName: "Lukas Schmidt",
        language: "es",
      });
      expect(text).toBe(
        "Lukas Schmidt ha recogido el paquete — ya puedes recogerlo.",
      );
    });

    it("renders the Turkish variant", () => {
      const text = buildRecipientReadyToPickUpDmText({
        volunteerName: "Lukas Schmidt",
        language: "tr",
      });
      expect(text).toBe(
        "Lukas Schmidt paketi aldı — şimdi alabilirsin.",
      );
    });

    it("falls back to German for unknown/null language", () => {
      expect(
        buildRecipientReadyToPickUpDmText({
          volunteerName: "Lukas Schmidt",
          language: null,
        }),
      ).toBe(
        "Lukas Schmidt hat das Paket abgeholt – du kannst es jetzt abholen.",
      );
      expect(
        buildRecipientReadyToPickUpDmText({
          volunteerName: "Lukas Schmidt",
          language: "ja",
        }),
      ).toBe(
        "Lukas Schmidt hat das Paket abgeholt – du kannst es jetzt abholen.",
      );
    });
  });

  describe("buildVolunteerEarlyArrivalAckDmText (v2.1 #121)", () => {
    it("renders the German variant", () => {
      const text = buildVolunteerEarlyArrivalAckDmText({
        requesterName: "Anna Müller",
        language: "de",
      });
      expect(text).toBe(
        "Alles klar — Anna Müller wurde benachrichtigt.",
      );
    });

    it("renders the English variant", () => {
      const text = buildVolunteerEarlyArrivalAckDmText({
        requesterName: "Anna Müller",
        language: "en",
      });
      expect(text).toBe(
        "Got it — Anna Müller has been notified.",
      );
    });

    it("renders the Spanish variant", () => {
      const text = buildVolunteerEarlyArrivalAckDmText({
        requesterName: "Anna Müller",
        language: "es",
      });
      expect(text).toBe(
        "Listo — Anna Müller ha sido notificado.",
      );
    });

    it("renders the Turkish variant", () => {
      const text = buildVolunteerEarlyArrivalAckDmText({
        requesterName: "Anna Müller",
        language: "tr",
      });
      expect(text).toBe(
        "Tamam — Anna Müller'e bildirildi.",
      );
    });

    it("falls back to German for unknown/null language", () => {
      expect(
        buildVolunteerEarlyArrivalAckDmText({
          requesterName: "Anna Müller",
          language: null,
        }),
      ).toBe("Alles klar — Anna Müller wurde benachrichtigt.");
      expect(
        buildVolunteerEarlyArrivalAckDmText({
          requesterName: "Anna Müller",
          language: undefined,
        }),
      ).toBe("Alles klar — Anna Müller wurde benachrichtigt.");
    });
  });

  describe("handoverNotHolderToast", () => {
    it("renders a distinct string per language", () => {
      const seen = new Set([
        handoverNotHolderToast("de"),
        handoverNotHolderToast("en"),
        handoverNotHolderToast("es"),
        handoverNotHolderToast("tr"),
      ]);
      expect(seen.size).toBe(4);
    });

    it("blames the wrong holder, not the wrong recipient", () => {
      // Sharing the pickup toast here would tell a volunteer they are not
      // the recipient — true, and completely beside the point.
      expect(handoverNotHolderToast("en")).not.toBe(
        pickupNotRecipientToast("en"),
      );
      expect(handoverNotHolderToast("en")).toMatch(/holding/i);
    });

    it("falls back to German for unknown/null language", () => {
      expect(handoverNotHolderToast(null)).toBe(
        "Dieses Paket liegt nicht bei dir.",
      );
      expect(handoverNotHolderToast("ja")).toBe(
        "Dieses Paket liegt nicht bei dir.",
      );
    });
  });

  describe("buildHandoverRecipientNoticeDmText", () => {
    it("names the holder in every language", () => {
      for (const language of ["de", "en", "es", "tr"]) {
        expect(
          buildHandoverRecipientNoticeDmText({
            holderName: "Anna Müller",
            language,
          }),
        ).toContain("Anna Müller");
      }
    });

    it("renders a distinct string per language", () => {
      const seen = new Set(
        ["de", "en", "es", "tr"].map((language) =>
          buildHandoverRecipientNoticeDmText({
            holderName: "Anna Müller",
            language,
          }),
        ),
      );
      expect(seen.size).toBe(4);
    });

    it("carries no call to action — the package is already closed", () => {
      const text = buildHandoverRecipientNoticeDmText({
        holderName: "Anna Müller",
        language: "en",
      });
      expect(text).not.toMatch(/\//); // no slash command to follow
      expect(text).not.toMatch(/\?/); // not a question
    });

    it("falls back to German for unknown/null language", () => {
      const german = buildHandoverRecipientNoticeDmText({
        holderName: "Anna Müller",
        language: "de",
      });
      expect(
        buildHandoverRecipientNoticeDmText({
          holderName: "Anna Müller",
          language: null,
        }),
      ).toBe(german);
      expect(
        buildHandoverRecipientNoticeDmText({
          holderName: "Anna Müller",
          language: "ja",
        }),
      ).toBe(german);
    });
  });
});
