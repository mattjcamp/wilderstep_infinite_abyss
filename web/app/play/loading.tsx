/**
 * Shown by Next while a /play screen (title, party, beginning, game)
 * is still downloading after a tap — so a slow network never looks
 * like a stuck game.
 */
import { LoadingNotice } from "@/play/LoadingNotice";

export default function PlayLoading() {
  return (
    <main className="flex min-h-0 flex-1 bg-[#0c0c14]">
      <LoadingNotice visible />
    </main>
  );
}
