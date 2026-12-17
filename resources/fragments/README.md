# Fragment Library imports

The Fragment Library spreadsheet is a living document. The master copy is a shared Google Sheet that writers edit, and the game pulls from it. Nobody edits `fragments.json` by hand.

## One-time setup

1. In the Google Sheet, choose **File → Share → Publish to web**, pick **Entire document**, and click Publish. (Or, instead, set **Share → General access** to *Anyone with the link — Viewer*.)
2. Paste that link into `source.json` in this folder, as `"url"`.

## Pulling updates

From `web/`:

    npm run import-fragments

This downloads the whole workbook, saves a dated copy in `pulls/` (newest 10 kept, not committed), and rewrites `web/public/modules/default/fragments.json`. It prints row and Ready counts per tab, which fragments were added, changed or removed since the last import, and warnings for unknown tokens, missing IDs and duplicates. Commit `fragments.json` afterwards; git then shows exactly what changed in the game.

Other ways to run it:

    npm run import-fragments -- --offline            # re-import the newest saved pull, no download
    npm run import-fragments -- path/to/file.xlsx    # a specific local file
    npm run import-fragments -- --url <link>         # a different link, this once
    npm run import-fragments -- --module varnfell    # write into another module

## Story Situations

The sheet's Patterns tab is no longer imported. Story Situations are edited in DM Mode (Story → Story Situations), which publishes `patterns.json` directly; the import leaves that file alone. The `patterns-*.tsv` files here are history.

## What reaches the game

Rows marked **Cut** are left out. The game only uses **Ready** rows; the editor's Fragment Preview (DM Mode → Simulations) shows everything. So writers can edit the sheet freely: nothing changes in play until a line is marked Ready and you run an import.

Notes:
- A published Google Sheet can take a few minutes to reflect the latest edits.
- Anyone with the published link can read (not edit) the sheet.
- Tab names and column headers are how the importer finds things. Columns can be reordered or added, but renaming a tab or a header breaks that tab's import (the importer warns).
