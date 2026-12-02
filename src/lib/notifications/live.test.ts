import { describe, expect, it } from "vitest";
import { MAX_TOASTS, freshNotifications } from "./live";

// Items come newest first, like loadNotifications().
const item = (id: number, read = false) => ({ id, read });

describe("freshNotifications (FR-38)", () => {
  it("announces nothing on the first load", () => {
    expect(freshNotifications([item(3), item(2)], null)).toEqual([]);
  });

  it("announces unread items not seen before, oldest first", () => {
    const seen = new Set([1]);
    expect(freshNotifications([item(3), item(2, true), item(1)], seen).map((n) => n.id)).toEqual([3]);
    expect(freshNotifications([item(5), item(4), item(1)], seen).map((n) => n.id)).toEqual([4, 5]);
  });

  it("does not announce the same item twice (Realtime and polling both load it)", () => {
    const seen = new Set([1, 2]);
    expect(freshNotifications([item(2), item(1)], seen)).toEqual([]);
  });

  it("caps the toasts after a long time away", () => {
    const many = Array.from({ length: 10 }, (_, i) => item(100 - i));
    const ids = freshNotifications(many, new Set()).map((n) => n.id);
    expect(ids).toHaveLength(MAX_TOASTS);
    expect(ids).toEqual([98, 99, 100]);
  });
});
