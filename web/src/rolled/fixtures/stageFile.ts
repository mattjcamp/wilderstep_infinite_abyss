import { existsSync } from "node:fs";
import path from "node:path";

/** Where the tests find a module file: the two stage modules Roll a
 *  world was built on live here (no longer shipped), the rest in public. */
export function stageFile(url: string): string {
  const rel = url.replace(/^.*?\/?modules\//, "");
  const kept = path.join(__dirname, rel);
  return existsSync(kept) ? kept : path.resolve(__dirname, "../../../public/modules", rel);
}
