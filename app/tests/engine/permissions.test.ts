/** Who may remove or correct a field entry. */
import { afterEach, describe, expect, it } from "vitest";
import type { NextRequest } from "next/server";
import { canChangeEntry } from "../../lib/server/session";

const req = (actor: string) =>
  ({ headers: new Headers({ "x-feasibility3d-actor": actor }), cookies: { get: () => undefined } }) as unknown as NextRequest;

afterEach(() => {
  delete process.env.COOKIE_SECRET;
});

describe("canChangeEntry (open/demo mode)", () => {
  it("regulators may change anyone's entry", () => {
    expect(canChangeEntry(req("regulator"), "operator")).toBe(true);
  });
  it("others may change only their own", () => {
    expect(canChangeEntry(req("operator"), "operator")).toBe(true);
    expect(canChangeEntry(req("community"), "operator")).toBe(false);
    expect(canChangeEntry(req("operator"), "regulator")).toBe(false);
  });
  it("with sign-in on and no session, nobody may", () => {
    process.env.COOKIE_SECRET = "x".repeat(32);
    expect(canChangeEntry(req("regulator"), "regulator")).toBe(false);
  });
});
