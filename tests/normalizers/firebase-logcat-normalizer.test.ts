import { describe, it, expect } from "vitest";
import { normalizeFirebaseLogcatLine } from "../../src/normalizers/firebase-logcat-normalizer.js";

const AT = "2026-06-01T10:20:30.000Z";

describe("normalizeFirebaseLogcatLine", () => {
  it("parses a real FA-SVC 'Logging event' line with a params bundle", () => {
    const line =
      "06-01 10:20:30.123 V/FA-SVC( 1234): Logging event: origin=app,name=view_item," +
      "params=Bundle[{item_name=Shoes, firebase_event_origin(_o)=app, " +
      "firebase_screen_class(_sc)=LoginActivity, firebase_screen_id(_si)=-6683367043123370390, " +
      "item_category=Footwear}]";
    const evt = normalizeFirebaseLogcatLine(line, AT)!;
    expect(evt).not.toBeNull();
    expect(evt.vendor).toBe("firebase");
    expect(evt.event).toBe("view_item");
    expect(evt.source).toBe("logcat");
    expect(evt.params.item_name).toBe("Shoes");
    expect(evt.params.firebase_event_origin).toBe("app");
    expect(evt.params.firebase_screen_class).toBe("LoginActivity");
    // numeric coercion (negative integer)
    expect(evt.params.firebase_screen_id).toBe(-6683367043123370390);
    expect(evt.params.item_category).toBe("Footwear");
  });

  it("strips the (_xx) short-code from the event name", () => {
    const line =
      "06-01 10:20:31.000 V/FA( 1234): Logging event: origin=auto,name=screen_view(_vs),params=Bundle[{firebase_screen_class(_sc)=Main}]";
    const evt = normalizeFirebaseLogcatLine(line, AT)!;
    expect(evt.event).toBe("screen_view");
    expect(evt.params.firebase_screen_class).toBe("Main");
  });

  it("handles an empty bundle", () => {
    const line = "06-01 10:20:32.000 V/FA-SVC( 1234): Logging event: origin=app,name=app_open,params=Bundle[{}]";
    const evt = normalizeFirebaseLogcatLine(line, AT)!;
    expect(evt.event).toBe("app_open");
    expect(evt.params).toEqual({});
  });

  it("coerces decimal values to numbers", () => {
    const line =
      "06-01 10:20:33.000 V/FA-SVC( 1234): Logging event: origin=app,name=purchase,params=Bundle[{value=499.99, currency=TRY}]";
    const evt = normalizeFirebaseLogcatLine(line, AT)!;
    expect(evt.params.value).toBe(499.99);
    expect(evt.params.currency).toBe("TRY");
  });

  it("parses a single nested Bundle value into an object (no early split)", () => {
    const line =
      "06-01 10:20:34.000 V/FA-SVC( 1234): Logging event: origin=app,name=add_to_cart,params=Bundle[{items=Bundle[{item_id=1, item_name=A}], value=10}]";
    const evt = normalizeFirebaseLogcatLine(line, AT)!;
    expect(evt.event).toBe("add_to_cart");
    expect(evt.params.value).toBe(10);
    const items = evt.params.items as Record<string, unknown>;
    expect(items.item_id).toBe(1);
    expect(items.item_name).toBe("A");
  });

  it("parses an items list of bundles into a structured array of objects", () => {
    const line =
      "06-01 12:42:59.828 V/FA-SVC( 1234): Logging event: origin=app,name=view_item," +
      "params=Bundle[{item_list_name=Listing Screen-TATİL VALİZİ, " +
      "items=[Bundle[{item_name=RELAX FIT BERMUDA, item_brand=defacto, price=899.99, " +
      "item_category=Erkek, item_id=E1255AX26SMBG815}]]}]";
    const evt = normalizeFirebaseLogcatLine(line, AT)!;
    expect(evt.event).toBe("view_item");
    expect(evt.params.item_list_name).toBe("Listing Screen-TATİL VALİZİ");
    expect(Array.isArray(evt.params.items)).toBe(true);
    const items = evt.params.items as Array<Record<string, unknown>>;
    expect(items).toHaveLength(1);
    expect(items[0]!.item_name).toBe("RELAX FIT BERMUDA");
    expect(items[0]!.price).toBe(899.99);
    expect(items[0]!.item_id).toBe("E1255AX26SMBG815");
    // The raw "Bundle[{…}]" text must NOT leak into the value.
    expect(JSON.stringify(evt.params.items)).not.toContain("Bundle[");
  });

  it("parses a multi-item list into multiple objects", () => {
    const line =
      "06-01 12:43:00.000 V/FA-SVC( 1234): Logging event: origin=app,name=view_item_list," +
      "params=Bundle[{items=[Bundle[{item_id=A, price=10}], Bundle[{item_id=B, price=20.5}]]}]";
    const evt = normalizeFirebaseLogcatLine(line, AT)!;
    const items = evt.params.items as Array<Record<string, unknown>>;
    expect(items).toHaveLength(2);
    expect(items[0]!.item_id).toBe("A");
    expect(items[1]!.price).toBe(20.5);
  });

  it("returns null for non-event FA noise lines", () => {
    expect(
      normalizeFirebaseLogcatLine("06-01 10:20:35.000 V/FA-SVC( 1234): Uploading queued data", AT)
    ).toBeNull();
    expect(normalizeFirebaseLogcatLine("random line without marker", AT)).toBeNull();
  });
});
