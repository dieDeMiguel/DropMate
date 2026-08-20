import { defineAgent } from "eve";

export default defineAgent({
  model: "google/gemini-2.5-flash",
  modelContextWindowTokens: 1_048_576,
});
