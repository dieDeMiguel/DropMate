import { eveChannel } from "eve/channels/eve";
import { localDev, vercelOidc } from "eve/channels/auth";

/**
 * Built-in Eve session protocol channel.
 *
 * Mounted at `/eve/v1/session*`. Vercel OIDC authenticates deployed calls;
 * `localDev()` admits the local TUI and REPL only while running `eve dev`.
 */
export default eveChannel({
  auth: [vercelOidc(), localDev()],
});
