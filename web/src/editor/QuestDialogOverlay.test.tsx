import { beforeAll, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import * as React from "react";
import { createElement } from "react";

let QuestDialogOverlay: typeof import("./QuestDialogOverlay").QuestDialogOverlay;
beforeAll(async () => {
  (globalThis as { React?: typeof React }).React = React;
  ({ QuestDialogOverlay } = await import("./QuestDialogOverlay"));
});

const names: Record<string, string> = { fire_arrows: "Fire Arrows" };
const complete = (rewards: Record<string, unknown>, doneEarly = false) =>
  renderToStaticMarkup(
    createElement(QuestDialogOverlay, {
      quest: { id: "q", name: "Rescue Maren", end_dialog: "You brought Maren back to me.", rewards } as never,
      giverName: "Lethiel",
      alreadyAccepted: true,
      stepIdx: 1,
      stepCount: 1,
      doneEarly,
      itemName: (id: string) => names[id] ?? id,
      onAccept: () => {},
      onDecline: () => {},
    }),
  );

describe("QuestDialogOverlay turn-in", () => {
  it("names the quest and the gold and items received, not the XP", () => {
    const html = complete({ xp: 60, gold: 30, items: ["fire_arrows", "fire_arrows"] });
    expect(html).toContain("Turn in the quest");
    expect(html).toContain("Receive 30 gold and Fire Arrows ×2 for &quot;Rescue Maren&quot;.");
    expect(html).not.toMatch(/modest tokens|XP/);
  });

  it("says the quest is done when it pays only XP", () => {
    expect(complete({ xp: 60 })).toContain("&quot;Rescue Maren&quot; is done.");
  });

  it("does the same when the party finished it before taking it", () => {
    const html = complete({ gold: 30 }, true);
    expect(html).toContain("Already done");
    expect(html).toContain("Receive 30 gold for &quot;Rescue Maren&quot;.");
  });
});
