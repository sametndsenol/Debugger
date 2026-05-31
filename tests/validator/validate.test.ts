import { describe, it, expect } from "vitest";
import { validateExpectations } from "../../src/validator/validate.js";
import type { ExpectationFile } from "../../src/validator/expectation-schema.js";
import type { NormalizedEvent } from "../../src/normalizers/normalized-event.js";

const runStartedAt = new Date("2026-05-19T11:20:30.000Z");

function makeEvent(overrides: Partial<NormalizedEvent>): NormalizedEvent {
  return {
    id: overrides.id ?? "evt_x",
    vendor: overrides.vendor ?? "firebase",
    event: overrides.event ?? "purchase",
    timestamp: overrides.timestamp ?? "2026-05-19T11:20:40.000Z",
    receivedAt: overrides.receivedAt ?? "2026-05-19T11:20:40.000Z",
    params: overrides.params ?? {},
    source: overrides.source ?? "proxy",
    raw: overrides.raw ?? { method: "POST", url: "https://app-measurement.com/a", headers: {} }
  };
}

describe("validateExpectations", () => {
  it("passes when a matching event exists with all params satisfying rules", () => {
    const events: NormalizedEvent[] = [
      makeEvent({
        params: { currency: "TRY", value: 499.99, transaction_id: "ORD-123456" }
      })
    ];
    const file: ExpectationFile = {
      flow: "purchase",
      timeoutSeconds: 30,
      expect: [
        {
          id: "firebase-purchase",
          vendor: "firebase",
          event: "purchase",
          withinSeconds: 60,
          duplicate: "allow",
          params: {
            currency: { required: true, equals: "TRY" },
            value: { required: true, type: "number", min: 1 },
            transaction_id: { required: true, matches: "^ORD-[0-9]+$" }
          }
        }
      ]
    };
    const r = validateExpectations(file, events, runStartedAt);
    expect(r.failedCount).toBe(0);
    expect(r.passedCount).toBe(1);
  });

  it("fails when the event isn't received within withinSeconds", () => {
    const events: NormalizedEvent[] = [
      makeEvent({ receivedAt: "2026-05-19T11:23:00.000Z" })
    ];
    const file: ExpectationFile = {
      flow: "purchase",
      timeoutSeconds: 30,
      expect: [
        {
          id: "firebase-purchase",
          vendor: "firebase",
          event: "purchase",
          withinSeconds: 10,
          duplicate: "allow"
        }
      ]
    };
    const r = validateExpectations(file, events, runStartedAt);
    expect(r.failedCount).toBe(1);
    expect(r.results[0]!.checks.some((c) => c.message.includes("not received"))).toBe(true);
  });

  it("fails when duplicate=forbid and >1 matching event captured", () => {
    const events: NormalizedEvent[] = [
      makeEvent({ id: "a" }),
      makeEvent({ id: "b" })
    ];
    const file: ExpectationFile = {
      flow: "purchase",
      timeoutSeconds: 30,
      expect: [
        {
          id: "firebase-purchase-unique",
          vendor: "firebase",
          event: "purchase",
          duplicate: "forbid"
        }
      ]
    };
    const r = validateExpectations(file, events, runStartedAt);
    expect(r.failedCount).toBe(1);
  });

  it("matches by adjust token via params.token", () => {
    const events: NormalizedEvent[] = [
      makeEvent({
        vendor: "adjust",
        event: "event:abc123",
        params: { token: "abc123", revenue: 5 }
      })
    ];
    const file: ExpectationFile = {
      flow: "purchase",
      timeoutSeconds: 30,
      expect: [
        {
          id: "adjust-purchase",
          vendor: "adjust",
          event: "event:abc123",
          token: { equals: "abc123" },
          duplicate: "allow",
          params: { revenue: { required: true, min: 1 } }
        }
      ]
    };
    const r = validateExpectations(file, events, runStartedAt);
    expect(r.failedCount).toBe(0);
  });

  it("reports unmatched events for visibility", () => {
    const events: NormalizedEvent[] = [
      makeEvent({ id: "evt_p", event: "purchase" }),
      makeEvent({ id: "evt_sv", event: "screen_view" })
    ];
    const file: ExpectationFile = {
      flow: "purchase",
      timeoutSeconds: 30,
      expect: [{ id: "p", vendor: "firebase", event: "purchase", duplicate: "allow" }]
    };
    const r = validateExpectations(file, events, runStartedAt);
    expect(r.unmatchedEvents.map((e) => e.event)).toEqual(["screen_view"]);
  });
});
