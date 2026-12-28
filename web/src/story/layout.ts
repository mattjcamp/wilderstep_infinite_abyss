/**
 * Story Board layout — places a story graph's cards in bands (one per
 * story thread, main story first, then "not in any story") and columns
 * (people → beats → what they involve → places). Pure, so the board
 * can re-lay out on every filter change.
 */

import type { StoryGraph, StoryNode, StoryNodeKind } from "./derive";

export const COLUMNS: Array<{ title: string; kinds: StoryNodeKind[] }> = [
  { title: "People", kinds: ["person", "faction"] },
  { title: "Beats", kinds: ["quest"] },
  { title: "Involves", kinds: ["event", "power", "secret", "creature", "item", "dungeon", "lore", "board"] },
  { title: "Places", kinds: ["place"] },
];

export const CARD_W = 180;
export const CARD_H = 42;
export const COL_GAP = 70;
export const ROW_GAP = 10;
export const BAND_HEAD = 30;
export const BAND_PAD = 14;
export const MARGIN = 16;
/** Room for the column titles above the first band. */
export const COLUMN_HEAD = 22;

export interface PlacedCard {
  node: StoryNode;
  x: number;
  y: number;
}
export interface Band {
  key: string;
  title: string;
  main: boolean;
  y: number;
  height: number;
}
export interface BoardLayout {
  cards: Map<string, PlacedCard>;
  bands: Band[];
  width: number;
  height: number;
}

export interface VisibleOptions {
  /** Show nodes outside every story (lairs, places, extra fights…). */
  everything: boolean;
  /** Show animals, shopkeepers and performers who aren't in a story. */
  background: boolean;
}

/** Which nodes the board shows. Story nodes always; flagged loose
 *  people and hooks too (they're the holes to see); the rest on demand. */
export function visibleNodes(g: StoryGraph, opts: VisibleOptions): StoryNode[] {
  const hookIds = new Set(g.checks.flatMap((c) => c.nodes));
  for (const e of g.edges) if (e.drawn) hookIds.add(e.from), hookIds.add(e.to);
  return g.nodes.filter((n) => {
    if (n.thread >= 0 || hookIds.has(n.id) || n.flags.includes("drawn")) return true;
    const bg = n.flags.some((f) => f === "animal" || f === "shop" || f === "performer");
    if (n.kind === "person") return bg ? opts.background || opts.everything : true;
    return opts.everything;
  });
}

const colOf = (n: StoryNode) => COLUMNS.findIndex((c) => c.kinds.includes(n.kind));

/** `titles` names the bands of an adventure's storyboard. */
export function layoutBoard(g: StoryGraph, shown: StoryNode[], titles?: { story: string; loose: string }): BoardLayout {
  const cards = new Map<string, PlacedCard>();
  const bands: Band[] = [];
  const bandKeys = [...g.threads.map((t) => t.index), -1];
  const kindOrder: StoryNodeKind[] = [
    "quest", "person", "faction", "event", "power", "secret", "creature", "item", "dungeon", "lore", "board", "place",
  ];
  let y = MARGIN + COLUMN_HEAD;
  for (const t of bandKeys) {
    const inBand = shown.filter((n) => n.thread === t);
    if (!inBand.length) continue;
    const cols: StoryNode[][] = COLUMNS.map(() => []);
    for (const n of inBand) cols[colOf(n)].push(n);
    // Quests in story order: a chain's stages top to bottom, so its
    // "unlocks" strings read as a timeline down the Beats column.
    for (const c of cols) {
      c.sort(
        (a, b) =>
          kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind) ||
          (a.stage ?? -1) - (b.stage ?? -1) ||
          a.label.localeCompare(b.label),
      );
    }
    const rows = Math.max(...cols.map((c) => c.length));
    const height = BAND_HEAD + BAND_PAD * 2 + rows * CARD_H + (rows - 1) * ROW_GAP;
    const thread = g.threads[t];
    bands.push({
      key: String(t),
      title: titles ? (t === -1 ? titles.loose : titles.story) : t === -1 ? "Not in any story" : `${thread.main ? "Main story" : thread.side ? "Side adventure" : "Thread"}: ${thread.quests.join(" + ")}`,
      main: !!thread?.main,
      y,
      height,
    });
    cols.forEach((c, ci) =>
      c.forEach((n, ri) => {
        cards.set(n.id, {
          node: n,
          x: MARGIN + ci * (CARD_W + COL_GAP),
          y: y + BAND_HEAD + BAND_PAD + ri * (CARD_H + ROW_GAP),
        });
      }),
    );
    y += height + 12;
  }
  return {
    cards,
    bands,
    width: MARGIN * 2 + COLUMNS.length * CARD_W + (COLUMNS.length - 1) * COL_GAP,
    height: y + MARGIN,
  };
}

/** SVG path for a string between two cards: a smooth curve between
 *  facing sides, or a loop out to the right within one column. */
export function stringPath(a: PlacedCard, b: PlacedCard): string {
  const ay = a.y + CARD_H / 2;
  const by = b.y + CARD_H / 2;
  if (a.x === b.x) {
    const x = a.x + CARD_W;
    const bulge = Math.min(60, 20 + Math.abs(ay - by) / 6);
    return `M${x},${ay} C${x + bulge},${ay} ${x + bulge},${by} ${x},${by}`;
  }
  const [l, r, ly, ry] = a.x < b.x ? [a, b, ay, by] : [b, a, by, ay];
  const x1 = l.x + CARD_W;
  const x2 = r.x;
  if (x2 - x1 <= COL_GAP + 1) {
    const mid = (x1 + x2) / 2;
    return `M${x1},${ly} C${mid},${ly} ${mid},${ry} ${x2},${ry}`;
  }
  // Skips a column: run along the gap under the target's row, which is
  // clear in every column because all columns share the row grid.
  const lane = ry + CARD_H / 2 + ROW_GAP / 2;
  const t = COL_GAP / 2;
  return `M${x1},${ly} C${x1 + t},${ly} ${x1 + t},${lane} ${x1 + COL_GAP},${lane} L${x2 - COL_GAP},${lane} C${x2 - t},${lane} ${x2 - t},${ry} ${x2},${ry}`;
}
