import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Package, Resident } from "../../lib/redis.js";

/**
 * The structural claim under test: **the DM and the `reminded: true`
 * write happen in one call.** Splitting them is what caused the
 * 2026-08-22 reminder loop — the schedule asked the model to DM the
 * holder and then, as a separate step, mark the package reminded; the
 * model did the first and skipped the second, so the hourly cron
 * re-fired forever.
 *
 * Mock-store style follows `mark_package_reminded.test.ts`; the
 * Telegram side is a stubbed global `fetch` as in
 * `notify_recipient.test.ts`.
 */

const packageStore = vi.hoisted(() => new Map<string, Package>());
const residentStore = vi.hoisted(() => new Map<string, Resident>());

vi.mock("../../lib/redis.js", async () => {
  const actual = await vi.importActual<typeof import("../../lib/redis.js")>(
    "../../lib/redis.js",
  );
  return {
    ...actual,
    async getPackage(id: string) {
      return packageStore.get(id) ?? null;
    },
    async setPackage(pkg: Package) {
      packageStore.set(pkg.id, pkg);
    },
    async getResident(id: string) {
      return residentStore.get(id) ?? null;
    },
  };
});

async function loadTool() {
  const mod = await import("../../agent/tools/send_holder_reminder.js");
  return mod.default;
}

async function runExecute(input: Record<string, unknown>) {
  const tool = await loadTool();
  const execute = tool.execute as (
    input: unknown,
    options: unknown,
  ) => Promise<unknown>;
  return execute(input, { toolCallId: "call-1", messages: [] });
}

function seedResident(
  overrides: Partial<Resident> & { id: string },
): Resident {
  const r: Resident = {
    id: overrides.id,
    name: overrides.name ?? "Anna Müller",
    street: overrides.street ?? "Methfesselstraße",
    houseNumber: overrides.houseNumber ?? "12",
    floor: overrides.floor,
    buzzerName: overrides.buzzerName,
    platformId: overrides.platformId ?? overrides.id,
    platform: "telegram",
    language: "language" in overrides ? overrides.language : "de",
    availabilityPatterns: overrides.availabilityPatterns ?? [],
    registeredAt: overrides.registeredAt ?? Date.now(),
    source: overrides.source ?? "explicit",
    confirmed: overrides.confirmed ?? true,
  };
  residentStore.set(r.id, r);
  return r;
}

function seedPackage(overrides: Partial<Package> & { id: string }): Package {
  const p: Package = {
    id: overrides.id,
    streetId: overrides.streetId ?? "Methfesselstraße",
    recipientResidentId:
      "recipientResidentId" in overrides ? overrides.recipientResidentId! : null,
    recipientName: overrides.recipientName ?? "Laura Struck",
    recipientHouseNumber: overrides.recipientHouseNumber ?? "9",
    holderResidentId:
      "holderResidentId" in overrides ? overrides.holderResidentId! : "100",
    carrier: overrides.carrier ?? "DHL",
    trackingNumber: overrides.trackingNumber,
    status: overrides.status ?? "held",
    receivedAt: overrides.receivedAt ?? Date.now(),
    pickedUpAt: overrides.pickedUpAt ?? null,
    reminded: overrides.reminded ?? false,
  };
  packageStore.set(p.id, p);
  return p;
}

const TEST_TOKEN = "111222:abcdef";

function sendMessageCalls(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls
    .filter(([url]) => String(url).includes("/sendMessage"))
    .map(([, init]) =>
      JSON.parse(String((init as RequestInit).body)) as {
        chat_id: number;
        text: string;
        reply_markup?: {
          inline_keyboard: { text: string; callback_data: string }[][];
        };
      },
    );
}

describe("send_holder_reminder", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    packageStore.clear();
    residentStore.clear();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
        status: 200,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    process.env.TELEGRAM_BOT_TOKEN = TEST_TOKEN;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.TELEGRAM_BOT_TOKEN;
  });

  it("sends the DM and writes reminded: true in the same call", async () => {
    seedResident({ id: "100", platformId: "100", language: "de" });
    seedPackage({ id: "pkg-1", holderResidentId: "100", reminded: false });

    const result = (await runExecute({ packageId: "pkg-1" })) as {
      sent: boolean;
      alreadyReminded: boolean;
      holderLanguage: string | null;
    };

    expect(result.sent).toBe(true);
    expect(result.alreadyReminded).toBe(false);
    expect(result.holderLanguage).toBe("de");

    // Both effects, one call. This is the whole point of the tool.
    expect(sendMessageCalls(fetchMock)).toHaveLength(1);
    expect(packageStore.get("pkg-1")!.reminded).toBe(true);
  });

  it("attaches the [Übergeben] button carrying confirm_handover:<id>", async () => {
    seedResident({ id: "100", platformId: "100", language: "de" });
    seedPackage({ id: "pkg-1", holderResidentId: "100" });

    await runExecute({ packageId: "pkg-1" });

    const [call] = sendMessageCalls(fetchMock);
    expect(call!.chat_id).toBe(100);
    // Without this button the reminder is a message the holder of a
    // package for an unregistered neighbour cannot act on.
    expect(call!.reply_markup!.inline_keyboard[0]![0]!.callback_data).toBe(
      "confirm_handover:pkg-1",
    );
    expect(call!.reply_markup!.inline_keyboard[0]![0]!.text).toBe("Übergeben");
  });

  it("composes the text in the holder's stored language", async () => {
    seedResident({ id: "100", platformId: "100", language: "en" });
    seedPackage({
      id: "pkg-1",
      holderResidentId: "100",
      carrier: "DHL",
      recipientName: "Laura Struck",
      recipientHouseNumber: "9",
    });

    await runExecute({ packageId: "pkg-1" });

    const [call] = sendMessageCalls(fetchMock);
    expect(call!.text).toContain("Laura Struck");
    expect(call!.text).toContain("DHL");
    expect(call!.reply_markup!.inline_keyboard[0]![0]!.text).toBe(
      "Handed over",
    );
  });

  it("is idempotent — an already-reminded package sends nothing", async () => {
    seedResident({ id: "100", platformId: "100" });
    seedPackage({ id: "pkg-1", holderResidentId: "100", reminded: true });

    const result = (await runExecute({ packageId: "pkg-1" })) as {
      sent: boolean;
      alreadyReminded: boolean;
      reason?: string;
    };

    expect(result.sent).toBe(false);
    expect(result.alreadyReminded).toBe(true);
    expect(result.reason).toBe("already-reminded");
    expect(sendMessageCalls(fetchMock)).toHaveLength(0);
  });

  it("sends nothing for a package that was picked up between scan and call", async () => {
    seedResident({ id: "100", platformId: "100" });
    seedPackage({
      id: "pkg-1",
      holderResidentId: "100",
      status: "picked_up",
      pickedUpAt: 1234,
    });

    const result = (await runExecute({ packageId: "pkg-1" })) as {
      sent: boolean;
      reason?: string;
    };

    expect(result.sent).toBe(false);
    expect(result.reason).toBe("package-already-picked-up");
    expect(sendMessageCalls(fetchMock)).toHaveLength(0);
    // A closed package must not be marked reminded — it left the
    // reminder set by status, not by de-dup.
    expect(packageStore.get("pkg-1")!.reminded).toBe(false);
  });

  it("marks reminded even when the holder de-registered, so the cron stops scanning it", async () => {
    seedPackage({ id: "pkg-1", holderResidentId: "gone" });

    const result = (await runExecute({ packageId: "pkg-1" })) as {
      sent: boolean;
      reason?: string;
    };

    expect(result.sent).toBe(false);
    expect(result.reason).toBe("holder-not-registered");
    expect(sendMessageCalls(fetchMock)).toHaveLength(0);
    // The undeliverable case still has to terminate, or it becomes the
    // same hourly loop by a different route.
    expect(packageStore.get("pkg-1")!.reminded).toBe(true);
  });

  it("returns sent: false without throwing when the package has no holder", async () => {
    seedPackage({ id: "pkg-1", holderResidentId: null });

    const result = (await runExecute({ packageId: "pkg-1" })) as {
      sent: boolean;
      reason?: string;
    };

    expect(result.sent).toBe(false);
    expect(result.reason).toBe("no-holder-on-package");
  });

  it("leaves reminded false when the send fails, so the next tick retries", async () => {
    seedResident({ id: "100", platformId: "100" });
    seedPackage({ id: "pkg-1", holderResidentId: "100" });
    fetchMock.mockRejectedValue(new Error("telegram down"));

    await expect(runExecute({ packageId: "pkg-1" })).rejects.toThrow();
    expect(packageStore.get("pkg-1")!.reminded).toBe(false);
  });

  it("throws when the package id does not exist", async () => {
    await expect(runExecute({ packageId: "pkg-missing" })).rejects.toThrow(
      /no package with id=pkg-missing/,
    );
  });

  it("throws when TELEGRAM_BOT_TOKEN is unset", async () => {
    delete process.env.TELEGRAM_BOT_TOKEN;
    seedResident({ id: "100", platformId: "100" });
    seedPackage({ id: "pkg-1", holderResidentId: "100" });

    await expect(runExecute({ packageId: "pkg-1" })).rejects.toThrow(
      /TELEGRAM_BOT_TOKEN/,
    );
    expect(packageStore.get("pkg-1")!.reminded).toBe(false);
  });
});
