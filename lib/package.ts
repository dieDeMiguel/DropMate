/**
 * Pure-function core of the Flow 1 register-package operation.
 *
 * v2.1 #106 (Flow 1 channel-deterministic refactor, Slice 1): the
 * channel now decides whether a group message is a package
 * registration via `classify_group_message` and, on a high-confidence
 * verdict with a resolved registered recipient, calls
 * `registerPackage` directly — no agent invocation. Same shape as
 * `lib/reception-request.ts::createReceptionRequest` (Slice 1 of the
 * Flow 2 v2.1 refactor / #86).
 *
 * Why a lib module rather than tools-only:
 *
 *   Live trace 2026-05-22 (Flow 1 group photo): the agent emitted 20+
 *   free-form German messages on a single inbound, including references
 *   to deleted tools and v1 form-fill prose. Pulling the register
 *   decision OUT of the model — same fix as Flow 2 (#86, #87, #88,
 *   #89, #96, #97, #100) — closes the text-leak surface structurally:
 *   no model output channel on the happy path means no welcome wall,
 *   no field-name placeholders, no Abgehott typos.
 *
 *   No `getSession()` / Eve context dependency: every input is supplied
 *   by the caller, so the same function is trivially testable and
 *   trivially callable from any context (channel handler, future cron
 *   schedule).
 *
 * @see lib/telegram-channel/process-update.ts  — channel-side call site
 * @see lib/telegram-channel/flow-1-dms.ts      — group ack + DM builders
 */

import { createHash } from "node:crypto";

import {
  claimPackageFingerprint,
  findKnownTelegramUserByName,
  findOpenReceptionRequestForRecipient,
  findResidentByNameAndHouse,
  getRedis,
  listPackagesForStreet,
  newPackageId,
  releasePackageFingerprints,
  setPackage,
  setReceptionRequest,
  type KnownTelegramUser,
  type Package,
  type PackageCarrier,
  type ReceptionRequest,
  type Resident,
} from "./redis.js";

/**
 * Summary of the registered recipient when the parsed name + house
 * number resolves to a Resident. Same shape `register_package` (the
 * deleted tool) returned so downstream consumers (the channel's DM
 * builder) reuse the same fields.
 */
export interface ResidentRecipientSummary {
  readonly id: string;
  readonly name: string;
  readonly houseNumber: string;
  readonly language: string | null;
  readonly floor: string | null;
  readonly buzzerName: string | null;
}

/**
 * Summary of a known Telegram user (someone who has posted in the
 * group but hasn't `/register`'d). Bot-initiated DMs are blocked for
 * this case; the channel can render their name as a `text_mention` in
 * a group post.
 */
export interface KnownTelegramRecipientSummary {
  readonly userId: number;
  readonly firstName: string;
  readonly lastName: string | null;
  readonly username: string | null;
}

/**
 * Discriminated outcome of the recipient-resolution step inside
 * `registerPackage`. The channel branches on `kind`:
 *
 *   - `"resident"` → channel DMs the recipient via `sendDirectMessage`
 *     using `flow-1-dms.ts::buildRecipientDm`.
 *   - `"known_telegram"` → channel falls through to a clarification
 *     synthetic in Slice 3 (#109). Slice 1 leaves the channel silent
 *     when the recipient is a known TG user but not a resident.
 *   - `"unknown"` → channel falls through to a clarification synthetic
 *     in Slice 3 (#109). Slice 1 leaves the channel silent on this
 *     branch.
 */
export type RecipientResolution =
  | { readonly kind: "resident"; readonly resident: ResidentRecipientSummary }
  | {
      readonly kind: "known_telegram";
      readonly telegram: KnownTelegramRecipientSummary;
    }
  | { readonly kind: "unknown" };

/**
 * Summary of the registered holder. Same shape the deleted
 * `register_package` tool returned; the channel's DM + group-ack
 * builders read fields off this struct.
 *
 * `platformId` (v2.1 #116) is the Telegram user id of the holder,
 * surfaced so the channel can DM the holder directly on the Flow 2
 * fulfillment suppression branch (the holder confirmation DM in place
 * of the group ack). Mirrors `PickupHolderSummary` in `lib/pickup.ts`.
 */
export interface HolderSummary {
  readonly id: string;
  readonly platformId: string;
  readonly name: string;
  readonly houseNumber: string;
  readonly floor: string | null;
  readonly buzzerName: string | null;
  readonly language: string | null;
}

/**
 * If this Package closes out a pending Flow 2 reception request, the
 * caller (channel) reads this to decide whether to suppress the Flow 1
 * group ack post and DM the holder a private confirmation instead.
 *
 * `previousStatus` (v2.1 #116 / Slice 3 of #113) is the
 * `ReceptionRequest.status` value BEFORE this call flipped it to
 * `"fulfilled"`. `findOpenReceptionRequestForRecipient` only returns
 * pre-fulfilment rows (status ∈ {`"open"`, `"matched"`}), so the
 * channel can tell apart:
 *
 *   - `"matched"` — the volunteer who tapped `[Ich kann helfen]` is the
 *     one uploading the label now. Suppress the group ack: the original
 *     Flow 2 post is the announcement.
 *   - `"open"` — nobody tapped, but someone showed up with the package
 *     anyway. Still suppress: the original Flow 2 post is still the
 *     active announcement; a fresh "Paket von X an Y" ack on top would
 *     be redundant noise.
 *
 * Both branches currently route to the same suppression behaviour; the
 * field is preserved so a future iteration can refine (e.g. surface the
 * cross-volunteer case where the matched volunteer differs from the
 * uploading holder).
 */
export interface ReceptionRequestFulfillmentSummary {
  readonly requestId: string;
  readonly requesterResidentId: string;
  readonly previousStatus: "open" | "matched";
}

/**
 * Inputs for `registerPackage`. Mirrors the deleted tool's `inputSchema`.
 * `holderPlatformId` is the Telegram `user_id` of the holder; the
 * function loads the full Resident record itself to derive
 * `streetId`, `holder` summary, and the fulfillment lookup. Mirror of
 * `lib/registration.ts::registerResident` and
 * `lib/reception-request.ts::createReceptionRequest` shape.
 */
export interface RegisterPackageInput {
  readonly recipientName: string;
  readonly recipientHouseNumber: string;
  readonly carrier?: PackageCarrier;
  readonly trackingNumber?: string;
  readonly telegramFileUniqueId?: string;
}

export interface RegisterPackageOptions {
  readonly allowDuplicate?: boolean;
}

export type PackageDuplicateReason =
  | "telegram_file"
  | "tracking_number"
  | "recent_composite";

export interface PackageDuplicateMatch {
  readonly package: Package;
  readonly reason: PackageDuplicateReason;
}

export interface PendingPackageRegistration {
  readonly id: string;
  readonly ownerUserId: number;
  readonly chatId: number;
  readonly input: RegisterPackageInput;
  readonly duplicate: PackageDuplicateMatch;
  readonly language: string | null;
  readonly createdAt: number;
}

export interface RegisterPackageResult {
  readonly package: Package;
  readonly holder: HolderSummary;
  readonly recipientResolution: RecipientResolution;
  readonly receptionRequestFulfilled: ReceptionRequestFulfillmentSummary | null;
}

/**
 * Discriminator on errors thrown by `registerPackage`. The channel
 * branches on `.code`:
 *
 *   - `REGISTER_PACKAGE_HOLDER_NOT_REGISTERED` — the caller is not a
 *     registered Resident yet. The channel sends ONE best-effort DM
 *     pointing at `/register` (per #106 acceptance criteria) and
 *     stays silent in the group.
 *
 * Same shape as `AcceptReceptionRequestError` in
 * `lib/reception-request.ts` — typed codes on `.code` so the channel
 * handler can `instanceof`-or-`code`-check without parsing the message
 * string.
 */
export const REGISTER_PACKAGE_HOLDER_NOT_REGISTERED_ERROR_CODE =
  "REGISTER_PACKAGE_HOLDER_NOT_REGISTERED" as const;
export const REGISTER_PACKAGE_POSSIBLE_DUPLICATE_ERROR_CODE =
  "REGISTER_PACKAGE_POSSIBLE_DUPLICATE" as const;

export type RegisterPackageErrorCode =
  | typeof REGISTER_PACKAGE_HOLDER_NOT_REGISTERED_ERROR_CODE
  | typeof REGISTER_PACKAGE_POSSIBLE_DUPLICATE_ERROR_CODE;

export class RegisterPackageError extends Error {
  readonly code: RegisterPackageErrorCode;
  readonly duplicate?: PackageDuplicateMatch;
  constructor(
    code: RegisterPackageErrorCode,
    message: string,
    duplicate?: PackageDuplicateMatch,
  ) {
    super(message);
    this.name = "RegisterPackageError";
    this.code = code;
    this.duplicate = duplicate;
  }
}

const DUPLICATE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const DUPLICATE_WINDOW_SECONDS = DUPLICATE_WINDOW_MS / 1000;

function normaliseIdentity(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function normaliseTracking(value: string | undefined): string | null {
  if (!value) return null;
  const normalised = normaliseIdentity(value);
  return normalised.length > 0 ? normalised : null;
}

function hashFingerprint(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function packageFingerprintCandidates(
  holder: Resident,
  input: RegisterPackageInput,
): readonly { fingerprint: string; reason: PackageDuplicateReason }[] {
  const candidates: { fingerprint: string; reason: PackageDuplicateReason }[] = [];
  if (input.telegramFileUniqueId) {
    candidates.push({
      fingerprint: hashFingerprint(`telegram:${input.telegramFileUniqueId}`),
      reason: "telegram_file",
    });
  }
  const tracking = normaliseTracking(input.trackingNumber);
  if (tracking) {
    candidates.push({
      fingerprint: hashFingerprint(`tracking:${tracking}`),
      reason: "tracking_number",
    });
  }
  candidates.push({
    fingerprint: hashFingerprint(
      [
        "composite",
        holder.id,
        normaliseIdentity(input.recipientName),
        normaliseIdentity(input.recipientHouseNumber),
        input.carrier ?? "unknown",
      ].join(":"),
    ),
    reason: "recent_composite",
  });
  return candidates;
}

const PENDING_PACKAGE_REGISTRATION_KEY_PREFIX = "package:pending-duplicate:";
const PENDING_PACKAGE_REGISTRATION_TTL_SECONDS = 60 * 60;

function pendingPackageRegistrationKey(ownerUserId: number, id: string): string {
  return `${PENDING_PACKAGE_REGISTRATION_KEY_PREFIX}${ownerUserId}:${id}`;
}

export async function createPendingPackageRegistration(args: {
  readonly ownerUserId: number;
  readonly chatId: number;
  readonly input: RegisterPackageInput;
  readonly duplicate: PackageDuplicateMatch;
  readonly language: string | null;
}): Promise<PendingPackageRegistration> {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const pending: PendingPackageRegistration = {
    id,
    ownerUserId: args.ownerUserId,
    chatId: args.chatId,
    input: args.input,
    duplicate: args.duplicate,
    language: args.language,
    createdAt: Date.now(),
  };
  await getRedis().set(
    pendingPackageRegistrationKey(args.ownerUserId, id),
    pending,
    { ex: PENDING_PACKAGE_REGISTRATION_TTL_SECONDS },
  );
  return pending;
}

/** Atomically consumes an override intent scoped to the user who created it. */
export async function consumePendingPackageRegistration(
  ownerUserId: number,
  id: string,
): Promise<PendingPackageRegistration | null> {
  return (
    (await getRedis().getdel<PendingPackageRegistration>(
      pendingPackageRegistrationKey(ownerUserId, id),
    )) ?? null
  );
}

async function findPossibleDuplicate(
  holder: Resident,
  input: RegisterPackageInput,
): Promise<PackageDuplicateMatch | null> {
  const existing = await listPackagesForStreet(holder.street);
  const recentCutoff = Date.now() - DUPLICATE_WINDOW_MS;
  const tracking = normaliseTracking(input.trackingNumber);
  const recipientName = normaliseIdentity(input.recipientName);
  const houseNumber = normaliseIdentity(input.recipientHouseNumber);

  for (const pkg of existing) {
    if (
      input.telegramFileUniqueId &&
      pkg.telegramFileUniqueId === input.telegramFileUniqueId
    ) {
      return { package: pkg, reason: "telegram_file" };
    }
    const existingTracking = normaliseTracking(pkg.trackingNumber);
    if (tracking && existingTracking === tracking) {
      return { package: pkg, reason: "tracking_number" };
    }
    if (pkg.holderResidentId !== holder.id || pkg.status !== "held") continue;
    if (
      pkg.receivedAt >= recentCutoff &&
      normaliseIdentity(pkg.recipientName) === recipientName &&
      normaliseIdentity(pkg.recipientHouseNumber) === houseNumber &&
      pkg.carrier === (input.carrier ?? "unknown")
    ) {
      return { package: pkg, reason: "recent_composite" };
    }
  }
  return null;
}

function summariseHolder(holder: Resident): HolderSummary {
  return {
    id: holder.id,
    platformId: holder.platformId,
    name: holder.name,
    houseNumber: holder.houseNumber,
    floor: holder.floor ?? null,
    buzzerName: holder.buzzerName ?? null,
    language: holder.language ?? null,
  };
}

function summariseResidentRecipient(
  resident: Resident,
): ResidentRecipientSummary {
  return {
    id: resident.id,
    name: resident.name,
    houseNumber: resident.houseNumber,
    language: resident.language ?? null,
    floor: resident.floor ?? null,
    buzzerName: resident.buzzerName ?? null,
  };
}

function summariseKnownTelegramRecipient(
  user: KnownTelegramUser,
): KnownTelegramRecipientSummary {
  return {
    userId: user.userId,
    firstName: user.firstName,
    lastName: user.lastName ?? null,
    username: user.username ?? null,
  };
}

/**
 * Pure recipient-resolution lookup. v2.1 #109 (Slice 3 of #105) uses
 * this when the classifier/vision returns medium confidence so the
 * channel can decide whether to register a Package — at medium-conf
 * we only register when the recipient resolves to a registered
 * Resident; non-resident matches fall through to the agent with the
 * `[FLOW_1 CLARIFICATION]` synthetic so the holder can disambiguate.
 *
 * `registerPackage` calls this internally on the high-conf path, so
 * there's no duplicate Redis traffic — the high-conf flow keeps doing
 * the resolution + Package write atomically.
 */
export async function resolveRecipient(
  recipientName: string,
  recipientHouseNumber: string,
): Promise<RecipientResolution> {
  const recipient = await findResidentByNameAndHouse(
    recipientName,
    recipientHouseNumber,
  );
  if (recipient) {
    return {
      kind: "resident",
      resident: summariseResidentRecipient(recipient),
    };
  }
  const knownUser = await findKnownTelegramUserByName(recipientName);
  if (knownUser) {
    return {
      kind: "known_telegram",
      telegram: summariseKnownTelegramRecipient(knownUser),
    };
  }
  return { kind: "unknown" };
}

/**
 * Register a held Package for the calling holder.
 *
 * The holder MUST be a registered Resident — throws
 * `RegisterPackageError` with code
 * `REGISTER_PACKAGE_HOLDER_NOT_REGISTERED` otherwise. The recipient
 * resolution is informational: a Package row is written even when the
 * recipient isn't a registered resident (the channel may decide to
 * stay silent on that branch — see `recipientResolution.kind`).
 *
 * Resolves a pending Flow 2 `ReceptionRequest` for the same recipient
 * name + house number to `"fulfilled"`. Same behaviour the deleted
 * tool had — the lookup is done here so the channel doesn't have to
 * re-implement it.
 */
export async function registerPackage(
  holder: Resident | null,
  input: RegisterPackageInput,
  options: RegisterPackageOptions = {},
): Promise<RegisterPackageResult> {
  if (!holder) {
    throw new RegisterPackageError(
      REGISTER_PACKAGE_HOLDER_NOT_REGISTERED_ERROR_CODE,
      "registerPackage: caller is not a registered resident — they must /register before recording a package they are holding.",
    );
  }

  const dedupeEligible =
    Boolean(input.telegramFileUniqueId) || normaliseTracking(input.trackingNumber) !== null;
  if (!options.allowDuplicate && dedupeEligible) {
    const duplicate = await findPossibleDuplicate(holder, input);
    if (duplicate) {
      throw new RegisterPackageError(
        REGISTER_PACKAGE_POSSIBLE_DUPLICATE_ERROR_CODE,
        `registerPackage: possible duplicate of ${duplicate.package.id}`,
        duplicate,
      );
    }
  }

  const resolution = await resolveRecipient(
    input.recipientName,
    input.recipientHouseNumber,
  );

  const openRequest = await findOpenReceptionRequestForRecipient(
    holder.street,
    input.recipientName,
    input.recipientHouseNumber,
  );

  const pkg: Package = {
    id: newPackageId(),
    streetId: holder.street,
    recipientResidentId:
      resolution.kind === "resident" ? resolution.resident.id : null,
    recipientName: input.recipientName,
    recipientHouseNumber: input.recipientHouseNumber,
    holderResidentId: holder.id,
    carrier: input.carrier ?? "unknown",
    trackingNumber: input.trackingNumber,
    telegramFileUniqueId: input.telegramFileUniqueId,
    status: "held",
    receivedAt: Date.now(),
    pickedUpAt: null,
    reminded: false,
    receptionRequestId: openRequest?.id,
  };

  const claimedFingerprints: string[] = [];
  if (!options.allowDuplicate && dedupeEligible) {
    for (const candidate of packageFingerprintCandidates(holder, input)) {
      const existing = await claimPackageFingerprint(
        candidate.fingerprint,
        pkg,
        DUPLICATE_WINDOW_SECONDS,
      );
      if (existing) {
        await releasePackageFingerprints(claimedFingerprints);
        throw new RegisterPackageError(
          REGISTER_PACKAGE_POSSIBLE_DUPLICATE_ERROR_CODE,
          `registerPackage: possible duplicate of ${existing.id}`,
          { package: existing, reason: candidate.reason },
        );
      }
      claimedFingerprints.push(candidate.fingerprint);
    }
  }

  try {
    await setPackage(pkg);
  } catch (err) {
    await releasePackageFingerprints(claimedFingerprints);
    throw err;
  }

  let fulfillment: ReceptionRequestFulfillmentSummary | null = null;
  if (openRequest) {
    // findOpenReceptionRequestForRecipient already filters to
    // status ∈ {"open", "matched"} — the assertion narrows the type
    // for the consumer without re-checking.
    const previousStatus = openRequest.status as "open" | "matched";
    const fulfilledRequest: ReceptionRequest = {
      ...openRequest,
      status: "fulfilled",
    };
    await setReceptionRequest(fulfilledRequest);
    fulfillment = {
      requestId: openRequest.id,
      requesterResidentId: openRequest.requesterResidentId,
      previousStatus,
    };
  }

  return {
    package: pkg,
    holder: summariseHolder(holder),
    recipientResolution: resolution,
    receptionRequestFulfilled: fulfillment,
  };
}
