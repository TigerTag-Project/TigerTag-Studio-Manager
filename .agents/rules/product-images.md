# Product images

**Rule.** Request the CDN rendition that fits the slot: `cdnImg(url, cssPx)` for every `cdn.tigertag.io/img` link.

**Why.** `/img` defaults to `large` (512 px, ~33 kB): 28 px table chips were downloading 512 px images.

**How.** `cdnImg` picks the first rendition covering the slot at the screen density (ladder in `_cdnSizeFor`); `master` (1024 px) only on demand. User-uploaded photos and `data:` URIs are left untouched. Details: the *Product images* section of `CLAUDE.md`.

**No photo.** The picture is then the drawn spool in the filament's colour (`renderer/spool-art.js`, `docs/SPOOL-ART.md`). Take the picture of a row from `_rowPicture(row, cssPx)` and write it with `_srcAttr()`; never store the drawn picture in `imgUrl`.
