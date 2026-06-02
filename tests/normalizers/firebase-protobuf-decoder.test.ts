import { describe, it, expect } from "vitest";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import protobuf from "protobufjs";
import { decodeFirebaseProtobuf } from "../../src/normalizers/firebase/protobuf-decoder.js";

/**
 * Round-trip tests using a protobufjs encoder built from the same .proto
 * schema. These cover the shapes the iOS SDK actually emits — what the
 * earlier hand-rolled schema dropped silently:
 *   - field 5 double_value (e.g. ecommerce `value`, `price`)
 *   - field 6 nested param_value (e.g. `items` array of item objects)
 *   - uint64 int_value beyond Number.MAX_SAFE_INTEGER (e.g. `_si`)
 *   - bundle-level event_sequence_property (Firebase internal counters)
 */

function loadBundleType(): protobuf.Type {
  const protoPath = resolve(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "src",
    "normalizers",
    "firebase",
    "app-measurement.proto"
  );
  // Match the production decoder: keepCase so snake_case field names work
  // both in the JS fixture objects and in the encoded wire output.
  const source = readFileSync(protoPath, "utf8");
  const root = protobuf.parse(source, { keepCase: true }).root;
  return root.lookupType("app_measurement.Bundle");
}

describe("decodeFirebaseProtobuf — iOS-shape payloads", () => {
  it("decodes a view_cart event with double `value` and nested `items[]`", () => {
    const Bundle = loadBundleType();
    const bundleObj = {
      protocol_version: 1,
      platform: "ios",
      app_id: "com.defacto.iphone",
      app_version: "5.5.0",
      app_instance_id: "3C8629CA999D45269136B09A5CCC5527",
      event: [
        {
          name: "view_cart",
          timestamp_millis: 1779362973289,
          param: [
            { name: "currency", string_value: "TRY" },
            { name: "value", double_value: 2999.0 },
            {
              name: "items",
              param_value: [
                {
                  param_value: [
                    { name: "item_id", string_value: "H5576AX26SMWT32" },
                    { name: "item_name", string_value: "Manuka x Defacto Elbise" },
                    { name: "quantity", int_value: 1 },
                    { name: "price", double_value: 2999.0 }
                  ]
                }
              ]
            }
          ]
        }
      ]
    };
    const buf = Bundle.encode(Bundle.fromObject(bundleObj)).finish();
    const decoded = decodeFirebaseProtobuf(Buffer.from(buf));
    expect(decoded).not.toBeNull();
    expect(decoded!).toHaveLength(1);
    const [bundle] = decoded!;
    expect(bundle.events).toHaveLength(1);
    const evt = bundle.events[0]!;
    expect(evt.name).toBe("view_cart");
    expect(evt.params.currency).toBe("TRY");
    expect(evt.params.value).toBe(2999.0);
    expect(Array.isArray(evt.params.items)).toBe(true);
    const items = evt.params.items as Array<Record<string, unknown>>;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      item_id: "H5576AX26SMWT32",
      item_name: "Manuka x Defacto Elbise",
      quantity: 1,
      price: 2999.0
    });
  });

  it("preserves uint64 int_value beyond MAX_SAFE_INTEGER as a string", () => {
    const Bundle = loadBundleType();
    // 13991487661387006000 exceeds 2^53 and would lose precision as Number.
    const bigSessionId = "13991487661387006000";
    const bundleObj = {
      protocol_version: 1,
      event: [
        {
          name: "_vs",
          timestamp_millis: 1779376677270,
          param: [
            { name: "_si", int_value: bigSessionId },
            { name: "_o", string_value: "auto" }
          ]
        }
      ]
    };
    const buf = Bundle.encode(Bundle.fromObject(bundleObj)).finish();
    const decoded = decodeFirebaseProtobuf(Buffer.from(buf));
    expect(decoded![0]!.events[0]!.params._si).toBe(bigSessionId);
  });

  it("returns a number when int_value fits safely in Number", () => {
    const Bundle = loadBundleType();
    const bundleObj = {
      protocol_version: 1,
      event: [
        {
          name: "_e",
          timestamp_millis: 1779376677680,
          param: [{ name: "_et", int_value: 453 }]
        }
      ]
    };
    const buf = Bundle.encode(Bundle.fromObject(bundleObj)).finish();
    const decoded = decodeFirebaseProtobuf(Buffer.from(buf));
    expect(decoded![0]!.events[0]!.params._et).toBe(453);
  });

  it("keeps params with empty / absent values so the key stays visible", () => {
    const Bundle = loadBundleType();
    const bundleObj = {
      protocol_version: 1,
      event: [
        {
          name: "screen_view",
          timestamp_millis: 1779376677680,
          param: [
            { name: "source", string_value: "inb_test" },
            { name: "medium", string_value: "" }, // empty string the SDK sent
            { name: "campaign" } // named param with no value at all
          ]
        }
      ]
    };
    const buf = Bundle.encode(Bundle.fromObject(bundleObj)).finish();
    const decoded = decodeFirebaseProtobuf(Buffer.from(buf));
    const params = decoded![0]!.events[0]!.params;
    expect(params.source).toBe("inb_test");
    expect(params).toHaveProperty("medium", "");
    expect(params).toHaveProperty("campaign", null);
  });

  it("decodes bundle-level event_sequence_property entries", () => {
    const Bundle = loadBundleType();
    const bundleObj = {
      protocol_version: 1,
      event_sequence_property: [
        { id: 61, distribution: { session_count: 8, lifetime_count: 8 }, flag: 0 },
        {
          id: 36,
          distribution: {
            session_count: 15,
            lifetime_count: 15,
            sample: [
              { sample_index: 0, sample_value: [1779353451] },
              { sample_index: 1, sample_value: [1779353526, 1779353533] }
            ]
          },
          flag: 0
        }
      ]
    };
    const buf = Bundle.encode(Bundle.fromObject(bundleObj)).finish();
    const decoded = decodeFirebaseProtobuf(Buffer.from(buf));
    const seq = decoded![0]!.sequenceProperties;
    expect(seq).toHaveLength(2);
    expect(seq[0]).toMatchObject({ id: 61, sessionCount: 8, lifetimeCount: 8, flag: 0 });
    expect(seq[1]!.id).toBe(36);
    expect(seq[1]!.samples).toHaveLength(2);
    expect(seq[1]!.samples[1]).toMatchObject({ sampleIndex: 1, sampleValues: [1779353526, 1779353533] });
  });
});
