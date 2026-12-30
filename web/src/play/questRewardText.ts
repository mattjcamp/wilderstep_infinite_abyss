/**
 * Words for what a quest pays at turn-in: the gold and the items, by
 * their catalog names (never raw ids), with repeats counted. XP is left
 * out on purpose: the giver hands over things, not experience.
 *
 *   rewardList(60, ["fire_arrows", "fire_arrows", "rope"], name)
 *     → "60 gold, Fire Arrows ×2 and Rope"
 */

/** "a, b and c". */
function andList(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** The items, by name, each named once with its count. */
export function itemList(items: readonly string[], nameOf: (id: string) => string): string[] {
  const counts = new Map<string, number>();
  for (const id of items) if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts].map(([id, n]) => `${nameOf(id) || id}${n > 1 ? ` ×${n}` : ""}`);
}

/** Gold and items as one phrase; "" when the quest pays neither. */
export function rewardList(gold: number, items: readonly string[], nameOf: (id: string) => string): string {
  return andList([...(gold > 0 ? [`${gold} gold`] : []), ...itemList(items, nameOf)]);
}

/** "+100 gold, +200 XP, +Rope": what finishing a beat pays, for its
 *  pop-up and the log. "" when it pays nothing. */
export function paidList(gold: number, xp: number, items: readonly string[], nameOf: (id: string) => string): string {
  return [...(gold > 0 ? [`+${gold} gold`] : []), ...(xp > 0 ? [`+${xp} XP`] : []), ...itemList(items, nameOf).map((n) => `+${n}`)].join(", ");
}

/** The line under the turn-in button: names the quest and what the
 *  party receives for it. */
export function turnInLine(questName: string, gold: number, items: readonly string[], nameOf: (id: string) => string): string {
  const what = rewardList(gold, items, nameOf);
  const quest = questName.trim() ? `"${questName.trim()}"` : "the quest";
  return what ? `Receive ${what} for ${quest}.` : `${quest.charAt(0).toUpperCase()}${quest.slice(1)} is done.`;
}
