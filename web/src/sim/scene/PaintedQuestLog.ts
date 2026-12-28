/**
 * PaintedQuestLog — in-canvas Quest Log screen, second of the inspector
 * overlays to be ported from React DOM to Phaser. Mirrors the visual
 * idiom set by `PaintedHelpScreen` (flat dark-ink panel, monospaced
 * parchment text, 1-pixel borders) so the two screens read as parts
 * of one UI family.
 *
 * Differs from the Help screen in two ways:
 *   1. Content is *data-driven*. The host hands the painter a fresh
 *      snapshot of quest state each time it opens — see `open(data)`.
 *      Pulling from the live save (which the Phaser scene mutates
 *      without re-rendering React) means the log always shows
 *      what just happened, not what the React tree last memoised.
 *   2. Content can overflow. A long playthrough may carry a dozen
 *      turned-in quests plus a few active ones. The painter clips the
 *      scrollable region with a geometry mask and translates the
 *      content container on mouse-wheel + arrow-key input. Past the
 *      content extents the offset clamps so you can't scroll into
 *      empty space.
 *
 * Clipping: Phaser 4 dropped WebGL support for `setMask` +
 * GeometryMask (it silently renders unmasked), which let entries
 * bleed past the panel. Rather than a Mask filter (whose geometry has
 * to be kept in sync with the camera zoom), every content object is
 * registered as a "clip item" and `applyClip()` crops text / trims
 * rectangles against the visible window on every scroll + repaint.
 *
 * Entries: one per adventure, with the beats the party has taken as its
 * goals (`@/play/questLog`, shared with the phone log). Each title row
 * toggles its entry open / closed. The main adventure is pinned to a
 * section at the top. Only the entry of the most recently taken quest
 * still in progress starts expanded; the rest start collapsed to a
 * title + current goals, so the full list scans at a glance. Once the
 * player expands or collapses an entry, that choice wins for the life
 * of the painter (the play session).
 *
 * What it does NOT do:
 *   - Accept / turn in quests. Those flows live in the in-world
 *     QuestDialog overlay; the log is read-only.
 *   - Subscribe to save mutations. Re-opening the screen reads fresh
 *     data; while the screen is up, the world sim is paused via
 *     `overlaysOpenRef` and no quest state can change underneath us.
 */

import type Phaser from "phaser";
import { newestOpenEntryId, questLogEntries, questLogSections, type EntryState, type LogEntry, type LogGoal, type LogQuest, type QuestLogData } from "@/play/questLog";
import { isTouchUiActive } from "@/play/touchMode";

export type PaintedQuestLogQuest = LogQuest;
export type PaintedQuestLogData = QuestLogData;

export interface PaintedQuestLogConfig {
  scene: Phaser.Scene;
  /** Internal canvas dimensions — the menu centers itself within
   *  these. The host's `PLAY_CANVAS_WIDTH` / `PLAY_CANVAS_HEIGHT`
   *  values. */
  canvasWidth: number;
  canvasHeight: number;
  /** Called when the user dismisses the screen (Q / Esc / click
   *  outside the panel / Close hint). Host flips its `questLogOpen`
   *  flag from this. */
  onClose: () => void;
  /** Depth band. Defaults to 2000 — same as the Help screen, since
   *  they're never co-visible. */
  depth?: number;
}

/* Palette + layout — pulled from `PaintedHelpScreen`'s constants so
 * the two painted screens stay visually consistent. If we add a
 * third we should hoist these into a shared module; two is still
 * fine to leave duplicated. */
const COLOR_BACKDROP = 0x000000;
const COLOR_BACKDROP_ALPHA = 0.6;
const COLOR_PANEL = 0x161629;
const COLOR_PANEL_BORDER = 0x4a4a5a;
const COLOR_HEADER_TEXT = "#e8c97a";
const COLOR_BODY_TEXT = "#dcdcc8";
const COLOR_DIM_TEXT = "#a0a098";
const COLOR_STATUS_REWARDS = "#e8c97a";
const COLOR_STATUS_COMPLETE = "#7dd3a3";
// Per-step status colors. Picked to share family with the section
// tags (rewards-amber / complete-green / dim) so the player can
// pattern-match between "what's the quest doing" and "what's the
// current step doing" without re-learning a palette.
const COLOR_STEP_DONE = "#7dd3a3";
const COLOR_STEP_CURRENT = "#e8c97a";
const COLOR_STEP_PENDING = "#7a7a82";
const COLOR_ENTRY_BG = 0x1f1f33;
const COLOR_ENTRY_BORDER = 0x3a3a4a;
/** Border of the keyboard-selected entry. */
const COLOR_ENTRY_SELECTED = 0xe8c97a;
const FONT = "monospace";

const PANEL_WIDTH = 720;
const PANEL_HEIGHT = 600;
const PANEL_PADDING = 20;
const HEADER_HEIGHT = 56;
const SECTION_HEADER_HEIGHT = 30;
const ENTRY_INNER_PADDING = 8;
const ENTRY_SPACING = 6;
const SECTION_SPACING = 12;
const SCROLL_STEP_WHEEL = 30;
const SCROLL_STEP_KEY = 40;

/** A painted content object plus its natural (unclipped) geometry in
 *  content-local coordinates. `applyClip()` hides, crops or trims each
 *  one against the visible window. `hit` items are the invisible
 *  click targets on quest title rows — only clickable while fully in
 *  view, so a header scrolled under the panel edge can't be toggled
 *  (and doesn't swallow clicks meant for the backdrop). */
interface ClipItem {
  obj: Phaser.GameObjects.GameObject;
  kind: "text" | "rect" | "hit";
  x: number;
  y: number;
  w: number;
  h: number;
  clickable?: boolean;
}

/** Painted Quest Log screen. One instance per Phaser scene. */
export class PaintedQuestLog {
  private readonly scene: Phaser.Scene;
  private canvasWidth: number;
  private canvasHeight: number;
  private readonly onCloseCallback: () => void;
  private readonly depth: number;

  /** Root container for the whole screen. Null when closed. */
  private root: Phaser.GameObjects.Container | null = null;
  /** Inner container that holds the scrolling section/entry rows.
   *  Translated by `scrollOffset` to scroll. Separate from `root`
   *  because the backdrop + panel + header + close hint don't
   *  scroll — only the content area does. */
  private content: Phaser.GameObjects.Container | null = null;
  /** Vertical pixel offset for `content`. Always `<= 0` — moving the
   *  content up means a negative y on the container. Clamped to
   *  `[-(contentHeight - viewportHeight), 0]`. */
  private scrollOffset = 0;
  /** Removes the touch drag-to-scroll listeners (touch devices only). */
  private touchDragCleanup: (() => void) | null = null;
  private contentHeight = 0;
  private viewportHeight = 0;
  private viewportY = 0;
  /** Snapshot handed to `open()`. Kept so a collapse toggle can
   *  repaint the content without the host re-supplying data. */
  private data: PaintedQuestLogData | null = null;
  /** Every painted content object, for `applyClip()`. */
  private clipItems: ClipItem[] = [];
  /** Player's explicit expand/collapse choices, keyed by entry id.
   *  Survives close / reopen. Absent → default (the most recent
   *  in-progress quest open, everything else collapsed). */
  private readonly expandedOverride = new Map<string, boolean>();
  /** The entry that's expanded by default: the most recently taken
   *  quest's, while it is in progress. Recomputed on every paint. */
  private defaultExpandedId: string | null = null;
  /** Quest entries in paint (= on-screen) order with their content-
   *  local geometry — the list the keyboard cursor walks. Rebuilt on
   *  every paint. */
  private entries: Array<{ id: string; y: number; h: number }> = [];
  /** Keyboard cursor: the selected entry's id. Up/Down move it, Enter
   *  / Space toggle it, Right / Left expand / collapse it. Null only
   *  when the log is empty. */
  private selectedId: string | null = null;
  /** Wheel listener — installed via `scene.input.on('wheel', ...)`
   *  on open, removed in close. Kept as a field so the exact
   *  reference can be detached. */
  private wheelListener:
    | ((
        pointer: Phaser.Input.Pointer,
        objects: Phaser.GameObjects.GameObject[],
        deltaX: number,
        deltaY: number,
      ) => void)
    | null = null;
  /** DOM-level wheel listener (window, capture, non-passive). The
   *  PRIMARY wheel path: Phaser's `scene.input` wheel only fires when
   *  the pointer sits over the game canvas, and even then the page
   *  can scroll behind the modal. Listening on the window guarantees
   *  the log scrolls wherever the cursor is, and preventDefault stops
   *  the page from moving underneath. Its `stopPropagation` (capture
   *  phase) also keeps the Phaser listener from double-handling the
   *  same event when the pointer IS over the canvas. */
  private domWheelListener: ((ev: WheelEvent) => void) | null = null;
  private keyListener: ((ev: KeyboardEvent) => void) | null = null;
  /** Scrollbar track + thumb + hint — created hidden on open and
   *  shown by `updateScrollChrome` only while the content overflows
   *  (which can change as quests are expanded / collapsed). */
  private scrollTrack: Phaser.GameObjects.Rectangle | null = null;
  private scrollThumb: Phaser.GameObjects.Rectangle | null = null;
  private scrollHint: Phaser.GameObjects.Text | null = null;
  private scrollThumbTravel = 0;
  private scrollThumbY = 0;

  constructor(cfg: PaintedQuestLogConfig) {
    this.scene = cfg.scene;
    this.canvasWidth = cfg.canvasWidth;
    this.canvasHeight = cfg.canvasHeight;
    this.onCloseCallback = cfg.onClose;
    this.depth = cfg.depth ?? 2000;
  }

  /** The host's play frame changed shape (edge-to-edge play follows
   *  the window). Takes effect the next time the screen opens. */
  setCanvasSize(width: number, height: number): void {
    this.canvasWidth = width;
    this.canvasHeight = height;
  }

  isOpen(): boolean {
    return this.root !== null;
  }

  /** Paint the screen with the given data and start listening for
   *  close keys + scroll input. No-op when already open (a double-Q
   *  press while open is benign — the host's `overlaysOpenRef` gating
   *  prevents it anyway, but the no-op keeps `open()` symmetric with
   *  the Help screen). */
  open(data: PaintedQuestLogData): void {
    if (this.root) return;
    this.data = data;

    const panelX = Math.floor((this.canvasWidth - PANEL_WIDTH) / 2);
    const panelY = Math.floor((this.canvasHeight - PANEL_HEIGHT) / 2);

    const root = this.scene.add.container(0, 0);
    root.setDepth(this.depth);
    root.setScrollFactor(0);
    this.root = root;

    // Full-canvas backdrop — same idiom as PaintedHelpScreen. A
    // click anywhere on it closes; the panel's own `setInteractive`
    // swallows click-throughs so the backdrop only fires on the
    // visible edges.
    const backdrop = this.scene.add
      .rectangle(
        0,
        0,
        this.canvasWidth,
        this.canvasHeight,
        COLOR_BACKDROP,
        COLOR_BACKDROP_ALPHA,
      )
      .setOrigin(0, 0)
      .setScrollFactor(0)
      .setInteractive();
    backdrop.on("pointerdown", () => this.requestClose());
    root.add(backdrop);

    const panel = this.scene.add
      .rectangle(panelX, panelY, PANEL_WIDTH, PANEL_HEIGHT, COLOR_PANEL, 1)
      .setOrigin(0, 0)
      .setScrollFactor(0)
      .setStrokeStyle(1, COLOR_PANEL_BORDER)
      .setInteractive();
    root.add(panel);

    // Header.
    const headerText = this.scene.add
      .text(panelX + PANEL_PADDING, panelY + 12, "QUEST LOG", {
        fontFamily: FONT,
        fontSize: "22px",
        color: COLOR_HEADER_TEXT,
        fontStyle: "bold",
      })
      .setScrollFactor(0);
    root.add(headerText);
    const closeHint = this.scene.add
      .text(
        panelX + PANEL_WIDTH - PANEL_PADDING,
        panelY + 8,
        isTouchUiActive() ? "[tap outside to close]" : "[Q / Esc to close]",
        {
          fontFamily: FONT,
          fontSize: "14px",
          color: COLOR_DIM_TEXT,
        },
      )
      .setOrigin(1, 0)
      .setScrollFactor(0);
    root.add(closeHint);
    // Scroll + collapse hint lives in the header (under the close
    // hint) rather than at the panel's foot, where it used to sit on
    // top of the last entry.
    const scrollHint = this.scene.add
      .text(
        panelX + PANEL_WIDTH - PANEL_PADDING,
        panelY + 25,
        isTouchUiActive()
          ? "[tap a title to expand · drag to scroll]"
          : "[↑↓ select · Enter expand · click title · wheel to scroll]",
        {
          fontFamily: FONT,
          fontSize: "12px",
          color: COLOR_DIM_TEXT,
        },
      )
      .setOrigin(1, 0)
      .setScrollFactor(0);
    root.add(scrollHint);
    this.scrollHint = scrollHint;
    const headerRule = this.scene.add
      .rectangle(
        panelX + PANEL_PADDING,
        panelY + 44,
        PANEL_WIDTH - PANEL_PADDING * 2,
        1,
        COLOR_PANEL_BORDER,
        1,
      )
      .setOrigin(0, 0)
      .setScrollFactor(0);
    root.add(headerRule);

    // Viewport — the rectangle inside the panel that the scrolling
    // content is clipped to. Captured here so the clip + scroll
    // clamp share one source of truth.
    this.viewportY = panelY + HEADER_HEIGHT;
    this.viewportHeight = PANEL_HEIGHT - HEADER_HEIGHT - PANEL_PADDING / 2;

    // Paint into a nested container so scroll is one `setPosition`
    // call. The container starts at `viewportY` with offset 0.
    const content = this.scene.add.container(
      panelX + PANEL_PADDING,
      this.viewportY,
    );
    content.setScrollFactor(0);
    root.add(content);
    this.content = content;

    // Scrollbar on the panel's right edge — hidden until the content
    // overflows (see updateScrollChrome).
    const trackX = panelX + PANEL_WIDTH - 8;
    const track = this.scene.add
      .rectangle(trackX, this.viewportY, 3, this.viewportHeight, COLOR_PANEL_BORDER, 1)
      .setOrigin(0, 0)
      .setScrollFactor(0);
    root.add(track);
    this.scrollTrack = track;
    this.scrollThumbY = this.viewportY;
    const thumb = this.scene.add
      .rectangle(trackX, this.viewportY, 3, 24, 0xe8c97a, 1)
      .setOrigin(0, 0)
      .setScrollFactor(0);
    root.add(thumb);
    this.scrollThumb = thumb;

    this.paintContent();

    // Wheel + key listeners — the DOM wheel path is primary (works
    // wherever the cursor is); the Phaser listener is a fallback.
    this.installInputListeners(panel);
  }

  /** Tear down the painted objects + listeners. Does NOT fire
   *  `onClose` — same convention as PaintedHelpScreen. */
  close(): void {
    this.removeInputListeners();
    if (this.root) {
      // `destroy(true)` recursively destroys children, including the
      // content container.
      this.root.destroy(true);
      this.root = null;
    }
    this.content = null;
    this.data = null;
    this.clipItems = [];
    this.entries = [];
    this.selectedId = null;
    this.scrollTrack = null;
    this.scrollThumb = null;
    this.scrollHint = null;
    this.scrollOffset = 0;
    this.contentHeight = 0;
    this.viewportHeight = 0;
  }

  dispose(): void {
    this.close();
  }

  /** Current vertical scroll offset. Exposed for tests; production
   *  callers shouldn't reach in here. */
  getScrollOffset(): number {
    return this.scrollOffset;
  }

  /** Total painted content height. Same testing carve-out. */
  getContentHeight(): number {
    return this.contentHeight;
  }

  /** Id of the keyboard-selected quest (null when the log is empty).
   *  Exposed for tests. */
  getSelectedQuestId(): string | null {
    return this.selectedId;
  }

  /** Whether an entry is currently expanded. */
  isQuestExpanded(questId: string): boolean {
    return this.isExpanded(questId);
  }

  /** Flip an entry between expanded and collapsed and repaint. Title
   *  row clicks route here; exposed for tests. */
  toggleQuest(questId: string): void {
    this.setExpanded(questId, !this.isQuestExpanded(questId));
  }

  private setExpanded(questId: string, expanded: boolean): void {
    this.selectedId = questId;
    if (this.isQuestExpanded(questId) === expanded) return;
    this.expandedOverride.set(questId, expanded);
    if (this.root) {
      this.paintContent();
      this.scrollSelectedIntoView();
    }
  }

  /** Move the keyboard cursor one entry up (-1) or down (+1). A long
   *  expanded entry that runs past the viewport edge scrolls first, so
   *  its whole body can be read with the arrows before the cursor
   *  moves on. With no entries this is a plain scroll. */
  private moveSelection(dir: -1 | 1): void {
    if (this.entries.length === 0) {
      this.scrollBy(dir * SCROLL_STEP_KEY);
      return;
    }
    const idx = this.entries.findIndex((e) => e.id === this.selectedId);
    const cur = idx >= 0 ? this.entries[idx] : null;
    if (cur) {
      const top = -this.scrollOffset;
      const bottom = top + this.viewportHeight;
      if (dir > 0 && cur.y + cur.h > bottom && cur.y < bottom) {
        this.scrollBy(SCROLL_STEP_KEY);
        return;
      }
      if (dir < 0 && cur.y < top && cur.y + cur.h > top) {
        this.scrollBy(-SCROLL_STEP_KEY);
        return;
      }
    }
    const next =
      idx < 0 ? 0 : Math.max(0, Math.min(this.entries.length - 1, idx + dir));
    if (idx === next) {
      // At the first/last entry — still nudge so the section header
      // above the first entry / padding below the last can show.
      this.scrollBy(dir * SCROLL_STEP_KEY);
      return;
    }
    this.selectedId = this.entries[next].id;
    this.paintContent();
    this.scrollSelectedIntoView(dir);
  }

  /** Scroll the minimum needed to bring the selected entry into view.
   *  Moving down an entry taller than the viewport aligns its top. */
  private scrollSelectedIntoView(dir: -1 | 1 = 1): void {
    const e = this.entries.find((x) => x.id === this.selectedId);
    if (!e) return;
    const top = -this.scrollOffset;
    const bottom = top + this.viewportHeight;
    // The first entry also reveals its section header above it.
    const y0 = e === this.entries[0] ? 0 : e.y;
    if (y0 < top) {
      this.setScroll(-y0);
    } else if (e.y + e.h > bottom) {
      const alignBottom = e.y + e.h - this.viewportHeight;
      this.setScroll(-(dir > 0 ? Math.min(e.y, alignBottom) : alignBottom));
    }
  }

  private isExpanded(questId: string): boolean {
    return (
      this.expandedOverride.get(questId) ?? questId === this.defaultExpandedId
    );
  }

  // ── Painting helpers ────────────────────────────────────────────

  /** (Re)build every object in the scrolling content area from
   *  `this.data`, then re-clamp the scroll, refresh the scrollbar and
   *  re-apply the clip. Called on open and on every collapse toggle;
   *  the scroll position is preserved where possible. */
  private paintContent(): void {
    const content = this.content;
    const data = this.data;
    if (!content || !data) return;
    content.removeAll(true);
    this.clipItems = [];
    this.entries = [];

    const sections = questLogSections(questLogEntries(data));
    this.defaultExpandedId = newestOpenEntryId(data);

    let cursorY = 0;
    if (!sections.length && data.acceptedQuests.length === 0) {
      const empty = this.scene.add
        .text(
          0,
          cursorY,
          "You haven't accepted any quests yet.\nLook for quest givers in towns and dungeons.",
          {
            fontFamily: FONT,
            fontSize: "18px",
            color: COLOR_DIM_TEXT,
            wordWrap: { width: PANEL_WIDTH - PANEL_PADDING * 2 },
          },
        )
        .setScrollFactor(0);
      this.addClipped(empty, "text");
      cursorY += empty.height + SECTION_SPACING;
    } else {
      for (const s of sections) cursorY = this.paintSection(cursorY, s.title.toUpperCase(), s.entries);
    }
    this.contentHeight = cursorY;
    // Keep the cursor on a quest that's still listed; otherwise land
    // on the first entry. If the selection changed, repaint once so
    // the highlight shows (cheap — only happens on open / data drift).
    if (!this.entries.some((e) => e.id === this.selectedId)) {
      const first = this.entries[0]?.id ?? null;
      if (first !== this.selectedId) {
        this.selectedId = first;
        if (first) {
          this.paintContent();
          return;
        }
      }
    }
    // Re-clamp + reposition (expanding near the bottom grows the
    // content; collapsing can shrink it below the current offset).
    this.setScroll(this.scrollOffset);
  }

  /** Add an object to the content container and register it for
   *  clipping at its current (content-local) geometry. */
  private addClipped(
    obj: Phaser.GameObjects.Text | Phaser.GameObjects.Rectangle,
    kind: ClipItem["kind"],
  ): ClipItem {
    this.content?.add(obj);
    const item: ClipItem = {
      obj,
      kind,
      x: obj.x,
      y: obj.y,
      w: obj.width,
      h: obj.height,
      clickable: kind === "hit" ? true : undefined,
    };
    this.clipItems.push(item);
    return item;
  }

  private paintSection(startY: number, title: string, entries: ReadonlyArray<LogEntry>): number {
    const header = this.scene.add
      .text(0, startY, title, {
        fontFamily: FONT,
        fontSize: "18px",
        color: COLOR_HEADER_TEXT,
        fontStyle: "bold",
      })
      .setScrollFactor(0);
    this.addClipped(header, "text");
    let cursorY = startY + SECTION_HEADER_HEIGHT;
    for (const e of entries) cursorY += this.paintEntry(cursorY, e) + ENTRY_SPACING;
    return cursorY + SECTION_SPACING - ENTRY_SPACING;
  }

  /** Paint one entry and return its height. Collapsed entries show the
   *  title row plus the current goals' names; expanded ones add the
   *  description and every goal with its details. */
  private paintEntry(startY: number, entry: LogEntry): number {
    // Text is measured before the background is sized, so collect the
    // rows first and add them after the background (containers render
    // in insertion order — bg must go in first to sit underneath).
    const entryWidth = PANEL_WIDTH - PANEL_PADDING * 2;
    const innerWidth = entryWidth - ENTRY_INNER_PADDING * 2;
    const expanded = this.isExpanded(entry.id);

    let rowY = startY + ENTRY_INNER_PADDING;
    const entryX = ENTRY_INNER_PADDING;
    const rows: Phaser.GameObjects.Text[] = [];

    // Title row: disclosure glyph + (★ for the main adventure) + name
    // on the left, status tag on the right. The name wraps short of the
    // tag so a long title can't run underneath it.
    const tag = this.scene.add
      .text(entryWidth - ENTRY_INNER_PADDING, rowY + 3, entry.status, {
        fontFamily: FONT,
        fontSize: "15px",
        color: statusColorFor(entry.state),
      })
      .setOrigin(1, 0)
      .setScrollFactor(0);
    const titleText = `${expanded ? "▾" : "▸"} ${entry.main ? "★ " : ""}${entry.name}`;
    const name = this.scene.add
      .text(entryX, rowY, titleText, {
        fontFamily: FONT,
        fontSize: "20px",
        color: entry.main ? COLOR_HEADER_TEXT : COLOR_BODY_TEXT,
        fontStyle: "bold",
        wordWrap: { width: Math.max(120, innerWidth - tag.width - 16) },
      })
      .setScrollFactor(0);
    const titleHeight = Math.max(name.height, tag.height + 3);
    rowY += titleHeight + 2;

    const indent = entryX + 22;
    const width = innerWidth - 22;
    const addText = (text: string, inset: number, color: string, italic: boolean, gap: number) => {
      const t = this.scene.add
        .text(indent + inset, rowY, text, {
          fontFamily: FONT,
          fontSize: "16px",
          color,
          ...(italic ? { fontStyle: "italic" } : {}),
          wordWrap: { width: width - inset },
        })
        .setScrollFactor(0);
      rows.push(t);
      rowY += t.height + gap;
    };
    const addGoal = (g: LogGoal) => {
      const inset = g.inner ? 14 : 0;
      const row = this.paintGoalRow(indent + inset, rowY, width - inset, g);
      rows.push(row);
      rowY += row.height + 2;
      return inset + 14;
    };

    if (expanded) {
      if (entry.description) addText(entry.description, 0, COLOR_DIM_TEXT, false, 4);
      if (entry.learned) addText(`Learned: ${entry.learned}`, 0, COLOR_HEADER_TEXT, true, 4);
      for (const g of entry.goals) {
        const inset = addGoal(g);
        for (const d of g.details) addText(d, inset, g.status === "current" ? COLOR_BODY_TEXT : COLOR_DIM_TEXT, true, 2);
        if (g.learned) addText(`Learned: ${g.learned}`, inset, COLOR_DIM_TEXT, true, 2);
      }
    } else if (entry.state !== "turned-in") {
      // Collapsed: just what the player is working on.
      for (const g of entry.goals) if (g.status === "current" && !g.inner) addGoal(g);
    }

    const totalHeight = rowY - startY + ENTRY_INNER_PADDING - 2;
    const selected = entry.id === this.selectedId;
    const bg = this.scene.add
      .rectangle(0, startY, entryWidth, totalHeight, COLOR_ENTRY_BG, 1)
      .setOrigin(0, 0)
      .setScrollFactor(0)
      .setStrokeStyle(selected ? 2 : 1, selected ? COLOR_ENTRY_SELECTED : entry.main ? 0x8a7440 : COLOR_ENTRY_BORDER);
    this.addClipped(bg, "rect");
    this.entries.push({ id: entry.id, y: startY, h: totalHeight });
    this.addClipped(name, "text");
    this.addClipped(tag, "text");
    for (const t of rows) this.addClipped(t, "text");

    // Invisible click target over the title row (no fill → nothing
    // drawn). The repaint is deferred a tick so we don't destroy the
    // object whose pointerdown Phaser is still dispatching.
    const hit = this.scene.add
      .rectangle(0, startY, entryWidth, titleHeight + ENTRY_INNER_PADDING * 2)
      .setOrigin(0, 0)
      .setScrollFactor(0)
      .setInteractive({ useHandCursor: true });
    const hitItem = this.addClipped(hit, "hit");
    hit.on("pointerdown", () => {
      if (!hitItem.clickable) return;
      setTimeout(() => this.toggleQuest(entry.id), 0);
    });

    return totalHeight;
  }

  private paintGoalRow(x: number, y: number, width: number, goal: LogGoal): Phaser.GameObjects.Text {
    const { status } = goal;
    const glyph = status === "done" ? "✓" : status === "current" ? "→" : "·";
    const color = status === "done" ? COLOR_STEP_DONE : status === "current" ? COLOR_STEP_CURRENT : COLOR_STEP_PENDING;
    return this.scene.add
      .text(x, y, `${glyph} ${goal.name}`, {
        fontFamily: FONT,
        fontSize: "16px",
        color,
        wordWrap: { width },
      })
      .setScrollFactor(0);
  }

  // ── Scroll + clip plumbing ──────────────────────────────────────

  private scrollBy(deltaY: number): void {
    this.setScroll(this.scrollOffset - deltaY);
  }

  /** Clamp + apply a scroll offset, then move the thumb and re-clip. */
  private setScroll(offset: number): void {
    if (!this.content) return;
    const maxOffset = Math.max(0, this.contentHeight - this.viewportHeight);
    this.scrollOffset = Math.max(-maxOffset, Math.min(0, offset));
    this.content.setPosition(
      this.content.x,
      this.viewportY + this.scrollOffset,
    );
    this.updateScrollChrome();
    this.applyClip();
  }

  /** Show / size / position the scrollbar for the current content. */
  private updateScrollChrome(): void {
    const overflow = this.contentHeight > this.viewportHeight;
    this.scrollTrack?.setVisible(overflow);
    this.scrollThumb?.setVisible(overflow);
    if (!overflow || !this.scrollThumb) return;
    const thumbH = Math.max(
      24,
      Math.floor(this.viewportHeight * (this.viewportHeight / this.contentHeight)),
    );
    this.scrollThumb.setSize(3, thumbH);
    this.scrollThumbTravel = this.viewportHeight - thumbH;
    const maxOffset = this.contentHeight - this.viewportHeight;
    const progress = maxOffset > 0 ? -this.scrollOffset / maxOffset : 0;
    this.scrollThumb.setPosition(
      this.scrollThumb.x,
      this.scrollThumbY + Math.round(progress * this.scrollThumbTravel),
    );
  }

  /** Hide / crop / trim every content object against the visible
   *  window `[-scrollOffset, -scrollOffset + viewportHeight]` (in
   *  content-local y). This is what keeps entries inside the panel. */
  private applyClip(): void {
    const top = -this.scrollOffset;
    const bottom = top + this.viewportHeight;
    for (const it of this.clipItems) {
      const y0 = it.y;
      const y1 = it.y + it.h;
      if (it.kind === "hit") {
        const clickable = y0 >= top && y1 <= bottom;
        if (clickable !== it.clickable) {
          it.clickable = clickable;
          const r = it.obj as Phaser.GameObjects.Rectangle;
          if (clickable) r.setInteractive({ useHandCursor: true });
          else r.disableInteractive();
        }
        continue;
      }
      const visible = y1 > top && y0 < bottom;
      const vis = it.obj as unknown as Phaser.GameObjects.Components.Visible;
      vis.setVisible(visible);
      if (!visible) continue;
      const c0 = Math.max(y0, top);
      const c1 = Math.min(y1, bottom);
      if (it.kind === "text") {
        const t = it.obj as Phaser.GameObjects.Text;
        if (c0 === y0 && c1 === y1) t.setCrop();
        else t.setCrop(0, c0 - y0, it.w, c1 - c0);
      } else {
        const r = it.obj as Phaser.GameObjects.Rectangle;
        r.setPosition(it.x, c0);
        r.setSize(it.w, c1 - c0);
      }
    }
  }

  private installInputListeners(panel: Phaser.GameObjects.Rectangle): void {
    this.removeInputListeners();
    const wheelListener = (
      _pointer: Phaser.Input.Pointer,
      _objects: Phaser.GameObjects.GameObject[],
      _deltaX: number,
      deltaY: number,
    ) => {
      // The deltaY argument comes from Phaser's wheel adapter; sign
      // matches the DOM (positive = scrolling down). One "click" of
      // the wheel is typically deltaY ~= 100; we damp it to a tenth
      // of a line for steady reading.
      this.scrollBy(deltaY * (SCROLL_STEP_WHEEL / 100));
    };
    this.scene.input.on("wheel", wheelListener);
    // Stash the listener so close() can detach the exact reference.
    // (Phaser's `off` is a no-op when called with an arrow function
    // it doesn't have a reference to — every off() needs the same
    // closure that on() received.)
    this.wheelListener = wheelListener;
    void panel; // panel is reserved for future hit-test scoping

    // PRIMARY wheel path: window-level, capture, non-passive. Phaser's
    // input plugin only sees wheel events when the pointer is over the
    // game canvas; players opening the log with Q often have the
    // cursor elsewhere (or over the DOM header strip), where wheeling
    // scrolled the PAGE behind the modal instead of the log. The
    // capture-phase stopPropagation also keeps the Phaser fallback
    // above from double-scrolling when the pointer IS over the canvas.
    if (typeof window !== "undefined") {
      const domWheelListener = (ev: WheelEvent) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.scrollBy(ev.deltaY * (SCROLL_STEP_WHEEL / 100));
      };
      window.addEventListener("wheel", domWheelListener, {
        capture: true,
        passive: false,
      });
      this.domWheelListener = domWheelListener;
    }

    // Touch: drag the list to scroll (no wheel or arrow keys on a
    // phone). Converts finger travel (CSS px) into the log's logical
    // units via the canvas's on-screen size.
    if (typeof window !== "undefined" && isTouchUiActive()) {
      let lastY: number | null = null;
      const toLogical = (): number => {
        const h = this.scene.game.canvas?.getBoundingClientRect().height || 0;
        return h > 0 ? this.canvasHeight / h : 1;
      };
      const down = (ev: PointerEvent) => {
        if (ev.pointerType === "touch") lastY = ev.clientY;
      };
      const move = (ev: PointerEvent) => {
        if (lastY === null || ev.pointerType !== "touch") return;
        this.scrollBy((lastY - ev.clientY) * toLogical());
        lastY = ev.clientY;
      };
      const up = () => {
        lastY = null;
      };
      window.addEventListener("pointerdown", down, true);
      window.addEventListener("pointermove", move, true);
      window.addEventListener("pointerup", up, true);
      window.addEventListener("pointercancel", up, true);
      this.touchDragCleanup = () => {
        window.removeEventListener("pointerdown", down, true);
        window.removeEventListener("pointermove", move, true);
        window.removeEventListener("pointerup", up, true);
        window.removeEventListener("pointercancel", up, true);
      };
    }

    const keyListener = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" || ev.key === "q" || ev.key === "Q") {
        ev.stopPropagation();
        ev.preventDefault();
        this.requestClose();
      } else if (ev.key === "ArrowUp" || ev.key === "w" || ev.key === "W") {
        ev.stopPropagation();
        ev.preventDefault();
        this.moveSelection(-1);
      } else if (ev.key === "ArrowDown" || ev.key === "s" || ev.key === "S") {
        ev.stopPropagation();
        ev.preventDefault();
        this.moveSelection(1);
      } else if (ev.key === "Enter" || ev.key === " ") {
        ev.stopPropagation();
        ev.preventDefault();
        if (this.selectedId) this.toggleQuest(this.selectedId);
      } else if (ev.key === "ArrowRight" || ev.key === "d" || ev.key === "D") {
        ev.stopPropagation();
        ev.preventDefault();
        if (this.selectedId) this.setExpanded(this.selectedId, true);
      } else if (ev.key === "ArrowLeft" || ev.key === "a" || ev.key === "A") {
        ev.stopPropagation();
        ev.preventDefault();
        if (this.selectedId) this.setExpanded(this.selectedId, false);
      } else if (ev.key === "PageUp") {
        ev.stopPropagation();
        ev.preventDefault();
        this.scrollBy(-this.viewportHeight);
      } else if (ev.key === "PageDown") {
        ev.stopPropagation();
        ev.preventDefault();
        this.scrollBy(this.viewportHeight);
      } else if (ev.key === "Home") {
        ev.stopPropagation();
        ev.preventDefault();
        this.scrollBy(-this.contentHeight);
      } else if (ev.key === "End") {
        ev.stopPropagation();
        ev.preventDefault();
        this.scrollBy(this.contentHeight);
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("keydown", keyListener, { capture: true });
    }
    this.keyListener = keyListener;
  }

  private removeInputListeners(): void {
    this.touchDragCleanup?.();
    this.touchDragCleanup = null;
    if (this.wheelListener) {
      this.scene.input?.off?.("wheel", this.wheelListener);
      this.wheelListener = null;
    }
    if (this.domWheelListener && typeof window !== "undefined") {
      window.removeEventListener("wheel", this.domWheelListener, {
        capture: true,
      });
      this.domWheelListener = null;
    }
    if (this.keyListener && typeof window !== "undefined") {
      window.removeEventListener("keydown", this.keyListener, {
        capture: true,
      });
      this.keyListener = null;
    }
  }

  private requestClose(): void {
    this.close();
    this.onCloseCallback();
  }
}

function statusColorFor(state: EntryState): string {
  if (state === "rewards-pending") return COLOR_STATUS_REWARDS;
  if (state === "turned-in") return COLOR_STATUS_COMPLETE;
  return COLOR_DIM_TEXT;
}
