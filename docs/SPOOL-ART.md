# Spool pictures

A filament without a photo is shown as a photo-like spool in its own colours, on the empty spool it
is linked to. It replaces the flat colour tile, which stays underneath until the picture is ready
(and if it cannot be made).

## What is drawn

| The empty spool's type | Picture |
|---|---|
| none, or "without MasterSpool" | the bare coil, held by clear tape |
| MasterSpool | the clear spool, the filament seen through the flange |
| cardboard | a kraft cardboard spool |
| plastic (not a MasterSpool) | an opaque plastic spool, black unless `SPOOL_ART_PLASTIC` gives its colour |

The type alone decides, whatever the brand or colour of that empty spool.

The filament is the same coil in every picture, at the same size and place: laid over each other, two
pictures match, and a spool only adds its flanges around it. The cardboard flange (windows, tie holes)
is measured on the generic cardboard spool, `assets/img/spool_filament/oem_cardboard.png`.

A product (catalogue, Favorites, lists) has no empty spool of its own: a refill is a bare coil,
anything else is on a clear spool.

- **Finish**: silk, matt or plain, from the aspect IDs (`SPOOL_ART_SILK`, `SPOOL_ART_MATT`).
- **Several colours**: bicolour and tricolour turn along each strand; gradient and rainbow run from
  the core to the outside. Glitter, marble, stone and wood add a grain (`SPOOL_ART_FLECK`).
- The colour frame around the picture stays the ecosystem swatch (`colorBg()`).

## The TigerTag

A spool with a chip shows it: a round black sticker, 30 mm, with the logo (`_spoolArtHasTag`).

| Spool | Chip |
|---|---|
| cardboard, plastic | glued on the flange |
| MasterSpool | between the filament and the flange, seen through it |
| no empty spool | on the side of the coil, under the tape |

No chip on a chipless spool (TigerData, `isCloud`) nor on a product. The chip is rendered once per
spool, alone, in a small square of the picture (`TAG_BOX`), as `tag-<kind>.webp`: the three
light tiles and a mask saying where it replaces the picture. `npm run art:spools -- --tags` redoes
only these.

## How it works

1. `scripts/spool-render/scene.glsl` path traces each spool once, with a filament that has no
   colour. The light is sorted by how many times it met the filament, so for any colour `c`:
   `light = o0 + o1·c + o2·c²`. Reflections and shadows follow the colour by themselves.
2. `npm run art:spools` writes `assets/img/spool-art/<kind>-<finish>.webp` (three tiles: o0, o1, o2,
   stored as √(v / 2)), `<kind>-map.webp` (which of its colours a strand shows: R across the strand,
   G along the winding, B where the filament is) and `plastic-tint.webp` (what one more step of
   plastic colour adds).
3. `renderer/spool-art.js` has the formula applied by a worker (`renderer/spool-art-worker.js`), once
   per combination and size (128, 256 or 720 px), so the interface never waits for it, and keeps the result as a `blob:` URL for the session.

In `renderer/inventory.js`: `_spoolArt(row, cssPx)` gives the `spool-art:…` key, `_rowPicture()` the
photo or else that key, `_srcAttr()` the `<img>` attribute. A key not drawn yet goes through the lazy
picture queue (`_imgAttach`), like a photo. The key never leaves the renderer: it is not written to
`imgUrl`, Firestore, a list or an export.

## Adding an empty spool

Nothing to do: its `type` picks the picture. Plastic that is not black → its id and colour in
`SPOOL_ART_PLASTIC`.
