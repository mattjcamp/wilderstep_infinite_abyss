/**
 * Demo builds (e.g. the itch.io HTML5 upload — `npm run build:itch`)
 * ship a single adventure. NEXT_PUBLIC_DEMO_MODULE names it; when set,
 * the site chrome (nav bar, editor links) and the adventure picker are
 * hidden. Unset in every normal build, so nothing changes there.
 */
export const DEMO_MODULE = process.env.NEXT_PUBLIC_DEMO_MODULE ?? "";
export const isDemoBuild = DEMO_MODULE !== "";
