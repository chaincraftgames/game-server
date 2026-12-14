// Type-level checks: a failure here is a compile error, reported by ts-jest diagnostics.
import { describe, expect, it } from "@jest/globals";
import type { ServerMessage } from "../index.js";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type IsUnion<T, C = T> = T extends C ? ([C] extends [T] ? false : true) : never;

/** Members whose `type` is not a single string literal. */
type NonLiteralTags<U extends { type: unknown }> = U extends { type: infer T }
  ? string extends T
    ? U
    : IsUnion<T> extends true
      ? U
      : never
  : never;

/** Tags shared by more than one member. */
type DuplicateTags<U extends { type: string }> = {
  [K in U["type"]]: IsUnion<Extract<U, { type: K }>> extends true ? K : never;
}[U["type"]];

describe("ServerMessage", () => {
  it("is a union discriminated on a literal `type`", () => {
    const check: Equal<NonLiteralTags<ServerMessage>, never> = true;
    expect(check).toBe(true);
  });

  it("has no duplicate `type` tags", () => {
    const check: Equal<DuplicateTags<ServerMessage>, never> = true;
    expect(check).toBe(true);
  });

  it("detects a duplicate tag (guards the check itself)", () => {
    type WithDuplicate = ServerMessage | { type: "sync"; data: null };
    const check: Equal<DuplicateTags<WithDuplicate>, "sync"> = true;
    expect(check).toBe(true);
  });

  it("detects a non-literal tag (guards the check itself)", () => {
    type Loose = { type: string; data: null };
    const check: Equal<NonLiteralTags<ServerMessage | Loose>, Loose> = true;
    expect(check).toBe(true);
  });
});
