/**
 * How-to-play lore generated from the Player's Manual.
 *
 * The manual (docs/manual/manual.md) is the single source for the
 * journal's "How to Play" entries. A section is exported by wrapping it
 * in markers (HTML comments, invisible on GitHub and stripped from the
 * PDF):
 *
 *   <!-- lore: howto_combat | How to Play: Combat -->
 *   …manual text…
 *   <!-- /lore -->
 *
 * Several blocks with the same id are joined, in order. Inside a block,
 * `<!-- lore:skip -->` … `<!-- /lore:skip -->` leaves out text that only
 * makes sense in the manual (screenshots and the prose about them).
 *
 * The text is flattened for the journal: headings, images and HTML are
 * dropped, bold / code / links lose their markup, each table row becomes
 * a sentence ("Key: Action. Touch: …"), and list items become "• …".
 *
 * Every generated record is `known_from_start`, pays no XP, is tagged
 * {@link HOW_TO_PLAY_TAG}, and has an id starting `howto_`. Those ids
 * belong to the manual: `manualLore.test.ts` fails when the Default
 * module's lore.json doesn't match, and `npm run sync:howto-lore`
 * rewrites them. Edit the manual, not the lore records.
 */

export const HOW_TO_PLAY_TAG = "How to Play";
export const HOW_TO_PLAY_ID_PREFIX = "howto_";

export interface ManualLoreRecord {
  id: string;
  name: string;
  tags: string[];
  xp: number;
  known_from_start: true;
  paragraphs: string[];
}

const OPEN = /^<!--\s*lore:\s*([^|\s]+)\s*\|\s*(.+?)\s*-->$/;
const CLOSE = /^<!--\s*\/lore\s*-->$/;
const SKIP_OPEN = /^<!--\s*lore:skip\s*-->$/;
const SKIP_CLOSE = /^<!--\s*\/lore:skip\s*-->$/;

/** Strip inline markdown / HTML down to plain text. */
export function plainText(s: string): string {
  return s
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/(^|[\s(])\*(\S(?:.*?\S)?)\*(?=[\s).,;:!?]|$)/g, "$1$2")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function sentence(s: string): string {
  const t = plainText(s);
  return /[.!?:]$/.test(t) ? t : `${t}.`;
}

function cells(row: string): string[] {
  return row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
}

/** Turn one block of manual markdown into journal paragraphs. */
export function markdownToParagraphs(lines: ReadonlyArray<string>): string[] {
  const out: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) {
      const t = plainText(para.join(" "));
      if (t) out.push(t);
    }
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || /^<!--.*-->$/.test(line) || line === "---") {
      flush();
      continue;
    }
    if (/^#{1,6}\s/.test(line)) {
      flush();
      continue;
    }
    // Raw HTML blocks (<p align=…><img …></p>) — pictures, not text.
    if (/^<\/?[a-z]/i.test(line)) {
      flush();
      continue;
    }
    // Table: header, separator, rows.
    if (line.startsWith("|") && /^\|?\s*:?-{3,}/.test((lines[i + 1] ?? "").trim())) {
      flush();
      const head = cells(line);
      i += 2;
      for (; i < lines.length && lines[i].trim().startsWith("|"); i++) {
        const row = cells(lines[i]);
        let text = `${plainText(row[0] ?? "")}: ${sentence(row[1] ?? "")}`;
        for (let c = 2; c < row.length; c++) {
          if (plainText(row[c])) text += ` ${plainText(head[c] ?? "")}: ${sentence(row[c])}`;
        }
        out.push(text);
      }
      i--;
      continue;
    }
    const bullet = /^(?:[-*]|\d+\.)\s+(.*)$/.exec(line);
    if (bullet) {
      flush();
      out.push(`• ${plainText(bullet[1])}`);
      continue;
    }
    para.push(line);
  }
  flush();
  return out;
}

/** Every `<!-- lore: … -->` block in the manual, as lore records, in the
 *  order they first appear. Throws on malformed markers so a broken
 *  manual fails the sync test instead of silently dropping text. */
export function loreFromManual(md: string): ManualLoreRecord[] {
  const order: string[] = [];
  const blocks = new Map<string, { name: string; lines: string[] }>();
  let current: { name: string; lines: string[] } | null = null;
  let currentId = "";
  let skipping = false;
  const lines = md.split(/\r?\n/);
  lines.forEach((raw, n) => {
    const line = raw.trim();
    const where = `manual.md line ${n + 1}`;
    const open = OPEN.exec(line);
    if (open) {
      if (current) throw new Error(`${where}: lore block "${open[1]}" opened inside "${currentId}"`);
      const [, id, name] = open;
      if (!id.startsWith(HOW_TO_PLAY_ID_PREFIX)) {
        throw new Error(`${where}: lore id "${id}" must start with "${HOW_TO_PLAY_ID_PREFIX}"`);
      }
      let block = blocks.get(id);
      if (block && block.name !== name) {
        throw new Error(`${where}: "${id}" is titled "${block.name}" elsewhere`);
      }
      if (!block) {
        block = { name, lines: [] };
        blocks.set(id, block);
        order.push(id);
      } else {
        block.lines.push("");
      }
      current = block;
      currentId = id;
      return;
    }
    if (CLOSE.test(line)) {
      if (!current) throw new Error(`${where}: <!-- /lore --> without an open block`);
      if (skipping) throw new Error(`${where}: "${currentId}" closed inside lore:skip`);
      current = null;
      return;
    }
    if (SKIP_OPEN.test(line)) {
      if (!current || skipping) throw new Error(`${where}: misplaced <!-- lore:skip -->`);
      skipping = true;
      return;
    }
    if (SKIP_CLOSE.test(line)) {
      if (!skipping) throw new Error(`${where}: <!-- /lore:skip --> without lore:skip`);
      skipping = false;
      return;
    }
    if (current && !skipping) current.lines.push(raw);
  });
  if (current) throw new Error(`manual.md: lore block "${currentId}" is never closed`);
  return order.map((id) => {
    const b = blocks.get(id)!;
    return {
      id,
      name: b.name,
      tags: [HOW_TO_PLAY_TAG],
      xp: 0,
      known_from_start: true,
      paragraphs: markdownToParagraphs(b.lines),
    };
  });
}

/** lore.json's records with every `howto_` record replaced by the
 *  manual's: existing ones keep their place, new ones go at the end,
 *  ones the manual no longer has are dropped. */
export function syncManualLore(
  records: ReadonlyArray<Record<string, unknown>>,
  fromManual: ReadonlyArray<ManualLoreRecord>,
): Record<string, unknown>[] {
  const byId = new Map(fromManual.map((r) => [r.id, r]));
  const placed = new Set<string>();
  const out: Record<string, unknown>[] = [];
  for (const r of records) {
    const id = typeof r.id === "string" ? r.id : "";
    if (!id.startsWith(HOW_TO_PLAY_ID_PREFIX)) {
      out.push(r);
      continue;
    }
    const next = byId.get(id);
    if (next) {
      out.push({ ...next });
      placed.add(id);
    }
  }
  for (const r of fromManual) if (!placed.has(r.id)) out.push({ ...r });
  return out;
}
