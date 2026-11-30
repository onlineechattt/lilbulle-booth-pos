# GitHub active source (read before modifying)

Current repository: https://github.com/onlineechattt/lilbulle-booth-pos
Default branch: `main` (latest on main: `6da0017`)
Working branch: `update/current-code-2026-11-30` (latest: `ffa7606`) — not yet merged to `main` or deployed.

**Layout (current code):**
- `public/` — Netlify front-end (`app.js`, `index.html`, `barcode*.js`, `bundles.js`, ...)
- `netlify/functions/pos.mjs` — Netlify proxy to Apps Script
- `netlify.toml` — publish=`public`, functions=`netlify/functions`
- `apps-script/BoothPOS_V11.gs` — Booth POS backend (`lbApi_`, restock, promotions)
- `apps-script/Code.gs` — Corporate Inventory backend (`doPost` routes `posApi: lilbulle-v11` to `lbApi_`)
- `apps-script/Index.html` — Corporate Inventory UI
- `SHA256SUMS.txt` — checksums for the three Apps Script files

**Not active, do not copy back:** `AI-main/AI-main` nested folders, root-level `.gs`/`.html` copies, `patch_repo.py`, and the superseded `LilBulle_V12.6.0_MANUAL_LINE_EXP` / `pos.html` / `Index_V10.42_REFERENCE.html` folders and ZIPs (removed on the working branch). The `.py` file is a patch tool, not a Netlify function.

Older repository `onlineechattt/AI` (last inspected `2acf0652`) is historical only.

Clone or pull from origin before changing anything, and reconcile with the current commit rather than applying old patches blindly.
