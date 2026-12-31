"use client";

/**
 * The corkboard itself: bands, cards and strings of a laid-out story
 * graph. Drawn by the Story Board (whole module) and by an adventure's
 * storyboard; both keep what is selected.
 */

import type { StoryEdge, StoryNodeKind } from "@/story/derive";
import { CARD_H, CARD_W, COL_GAP, COLUMNS, MARGIN, stringPath, type BoardLayout } from "@/story/layout";
import type { StorySuggestion } from "@/story/suggest";

export const KIND_STYLE: Record<StoryNodeKind, { fill: string; stroke: string; label: string }> = {
  quest: { fill: "#3a2a1e", stroke: "#c8553d", label: "Beat" },
  person: { fill: "#1f2d3a", stroke: "#6fa8d6", label: "Person" },
  faction: { fill: "#1f2a38", stroke: "#4f86c6", label: "Faction" },
  place: { fill: "#24301f", stroke: "#8fb36a", label: "Place" },
  dungeon: { fill: "#2e2638", stroke: "#a58bd1", label: "Dungeon" },
  creature: { fill: "#3a1f24", stroke: "#d6737f", label: "Creature" },
  item: { fill: "#3a331c", stroke: "#d9b44a", label: "Item" },
  lore: { fill: "#2f2a22", stroke: "#cbb994", label: "Lore" },
  board: { fill: "#2a2a2a", stroke: "#a9a9a9", label: "Board" },
  power: { fill: "#1d3333", stroke: "#5fb8a8", label: "Power" },
  event: { fill: "#33261d", stroke: "#d49a6a", label: "Event" },
  secret: { fill: "#2b2233", stroke: "#c08fd6", label: "Secret" },
};
export const DRAWN_STROKE = "#e8c25a";
const MENTION_STROKE = "#8cc4e8";
const SUGGEST_STROKE = "#7ee0b8";

export interface Ghost { key: string; anchor: string; name: string; from: string; to: string; rel: string }

export function BoardCanvas({ layout, edges, selected, neighbours, picking = false, picked = [], mentions = [], ghosts = [], onCard, onClear, wide }: {
  layout: BoardLayout;
  /** Strings to draw; both cards must be laid out. */
  edges: StoryEdge[];
  selected: string | null;
  /** The selected card and those tied to it: the rest is dimmed. */
  neighbours: ReadonlySet<string>;
  /** The next card clicked is the other end of a string. */
  picking?: boolean;
  /** Cards picked for a situation, in order. */
  picked?: string[];
  mentions?: StorySuggestion[];
  ghosts?: Ghost[];
  onCard: (id: string, shift: boolean) => void;
  onClear: () => void;
  /** Fill the width it is given. */
  wide?: boolean;
}) {
  const label = (id: string) => layout.cards.get(id)?.node.label ?? id;
  return (
      <svg {...(wide ? { style: { width: "100%", minWidth: layout.width, maxWidth: layout.width * 1.6 }, className: "mx-auto block" } : { width: layout.width, height: layout.height })} viewBox={`0 0 ${layout.width} ${layout.height}`}
        onClick={() => !picking && onClear()} role="img" aria-label="Story board">
        {layout.bands.map((b) => (
          <g key={b.key}>
            <rect x={6} y={b.y} width={layout.width - 12} height={b.height} rx={8}
              fill={b.main ? "rgba(200,85,61,0.10)" : b.key === "-1" ? "rgba(255,255,255,0.02)" : "rgba(246,239,214,0.05)"}
              stroke={b.main ? "rgba(200,85,61,0.45)" : "rgba(246,239,214,0.12)"} strokeDasharray={b.key === "-1" ? "4 4" : undefined} />
            <text x={18} y={b.y + 20} fill="#f6efd6" fillOpacity={0.85} fontSize={13} fontWeight={600}>{b.title}</text>
          </g>
        ))}
        {COLUMNS.map((c, i) => (
          <text key={c.title} x={MARGIN + i * (CARD_W + COL_GAP)} y={MARGIN + 8} fill="#f6efd6" fillOpacity={0.45}
            fontSize={11} letterSpacing={1}>{c.title.toUpperCase()}</text>
        ))}
        {edges.map((e, i) => {
          const a = layout.cards.get(e.from)!;
          const b = layout.cards.get(e.to)!;
          const lit = !selected || e.from === selected || e.to === selected;
          const story = e.kind === "story";
          return (
            <path key={i} d={stringPath(a, b)} fill="none"
              stroke={e.drawn ? DRAWN_STROKE : story ? "#e07a5f" : "#9aa3ad"} strokeWidth={e.drawn ? 2 : story ? 1.6 : 1}
              strokeDasharray={story ? undefined : "3 4"} opacity={lit ? (selected ? 1 : story ? 0.8 : 0.4) : 0.08}>
              <title>{`${label(e.from)} ${e.rel} ${label(e.to)}`}</title>
            </path>
          );
        })}
        {mentions
          .filter((m) => layout.cards.has(m.from) && layout.cards.has(m.to))
          .map((m) => {
            const lit = !selected || m.from === selected || m.to === selected;
            return (
              <path key={`m:${m.id}`} d={stringPath(layout.cards.get(m.from)!, layout.cards.get(m.to)!)} fill="none"
                stroke={MENTION_STROKE} strokeWidth={1.2} strokeDasharray="1 4" strokeLinecap="round"
                opacity={lit ? (selected ? 0.9 : 0.55) : 0.06}>
                <title>{`${label(m.from)} mentions ${label(m.to)} — ${m.where}: “${m.quote}”`}</title>
              </path>
            );
          })}
        {ghosts
          .filter((m) => layout.cards.has(m.from) && layout.cards.has(m.to))
          .map((m, i) => {
            const lit = !selected || m.anchor === selected;
            return (
              <path key={`g:${m.key}:${i}`} d={stringPath(layout.cards.get(m.from)!, layout.cards.get(m.to)!)} fill="none"
                stroke={SUGGEST_STROKE} strokeWidth={1.6} strokeDasharray="6 5" opacity={lit ? 0.85 : 0.08}>
                <title>{`Suggestion (${m.name}): ${label(m.from)} ${m.rel} ${label(m.to)}`}</title>
              </path>
            );
          })}
        {Array.from(layout.cards.values()).map(({ node: n, x, y }) => {
          const s = KIND_STYLE[n.kind];
          const dim = selected && !picking && !neighbours.has(n.id);
          const drawn = n.flags.includes("drawn");
          const beat = n.flags.find((f) => /^beat \d/.test(f));
          const shared = n.flags.find((f) => f === "shared");
          return (
            <g key={n.id} data-card={n.id} opacity={dim ? 0.25 : 1} style={{ cursor: picking ? "crosshair" : "pointer" }}
              onClick={(ev) => { ev.stopPropagation(); onCard(n.id, ev.shiftKey); }}>
              <rect x={x} y={y} width={CARD_W} height={CARD_H} rx={5} fill={s.fill}
                stroke={drawn ? DRAWN_STROKE : s.stroke} strokeWidth={n.id === selected ? 2.5 : 1}
                strokeDasharray={(drawn && !n.flags.includes("told")) || n.thread === -1 ? "4 3" : undefined} />
              {picked.includes(n.id) && (
                <>
                  <rect x={x - 3} y={y - 3} width={CARD_W + 6} height={CARD_H + 6} rx={7} fill="none" stroke="#7ee0b8" strokeWidth={2} />
                  <circle cx={x + CARD_W - 2} cy={y + 2} r={9} fill="#7ee0b8" />
                  <text x={x + CARD_W - 2} y={y + 6} fill="#10261d" fontSize={11} fontWeight={700} textAnchor="middle">{picked.indexOf(n.id) + 1}</text>
                </>
              )}
              <text x={x + 10} y={y + 17} fill="#f6efd6" fontSize={13} fontWeight={600}>
                {n.label.length > 24 ? `${n.label.slice(0, 23)}…` : n.label}
                {n.flags.includes("main") ? " ★" : ""}
              </text>
              <text x={x + 10} y={y + 33} fill="#f6efd6" fillOpacity={0.6} fontSize={11}>
                {[beat ? `Beat ${beat.slice(5)}` : s.label, shared, n.sub, ...n.flags.filter((f) => f !== "main" && f !== beat && f !== shared)].filter(Boolean).join(" · ").slice(0, 32)}
              </text>
            </g>
          );
        })}
      </svg>
  );
}
