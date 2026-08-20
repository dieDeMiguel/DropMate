/**
 * Resolves the caller's preferred language before every turn and passively
 * backfills an existing Resident record from Telegram's language code.
 */

import { defineDynamic, defineInstructions } from "eve/instructions";

import { getTelegramPrincipal } from "../../lib/auth.js";
import { normaliseLanguageCode } from "../../lib/language.js";
import { getResident, updateResidentLanguage } from "../../lib/redis.js";

export default defineDynamic({
  events: {
    "turn.started": async (_event, ctx) => {
      const principal = getTelegramPrincipal(ctx);
      if (!principal) return null;

      const detected = normaliseLanguageCode(principal.attributes.languageCode);
      const resident = await getResident(principal.principalId);
      const effective = resident?.language ?? detected;
      if (!effective) return null;

      if (resident && !resident.language && detected) {
        try {
          await updateResidentLanguage(principal.principalId, detected, {
            onlyIfUnset: true,
          });
        } catch (err) {
          console.error("language_detection: failed to persist language", err);
        }
      }

      return defineInstructions({
        content:
          `The current user's preferred language code is "${effective}". ` +
          "Reply in that language when you address this user directly " +
          "(DMs or group replies that name them). Group messages that " +
          "don't single out one recipient may stay in the dominant " +
          "language of the street.",
      });
    },
  },
});
