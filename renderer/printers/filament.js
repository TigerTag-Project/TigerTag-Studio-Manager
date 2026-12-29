/**
 * printers/filament.js — what a printer is told about a spool loaded in a bay.
 *
 * ONE RULE: the filament's own data first, the material list only for what the
 * filament does not say.
 *
 *   nozzle temperatures — the spool's (chip or product), then its catalogue
 *                         record, then the material's recommended range
 *   slicer profiles     — the product's `metadata` (Bambu, Creality, Snapmaker),
 *                         then the material's `metadata`
 *
 * Without it a "Bambu PETG Basic" (GFG00, 230-270 °C) reached the machine as a
 * generic PETG (GFG99, 220-270 °C).
 *
 * Pure: no DOM, no ctx. Tested by scripts/test-filament-send.mjs.
 */

const text = v => { const s = String(v ?? "").trim(); return s && s !== "-" && s !== "--" ? s : null; };
const profileId = v => { const s = text(v); return s === "0" ? null : s; };
const number = v => (text(v) != null && Number.isFinite(Number(v)) ? Number(v) : null);

/** The first source that gives a whole range: a minimum of one and a maximum of another would be nobody's. */
function nozzleRange(...ranges) {
  for (const [a, b] of ranges) {
    const min = number(a), max = number(b);
    if (min > 0 && max >= min) return { min, max };
  }
  return { min: 190, max: 240 };
}

/**
 * @param {object} row        a normalized inventory row (`normalizeRow` output)
 * @param {object[]} materials the material list (id_material.json)
 * @returns {{ label, type, color, vendor, tempMin, tempMax, bambuID, crealityID,
 *             crealityOwn, crealityPressure, snapType, snapSubType }}
 *          `crealityOwn`: the Creality id is the product's, not the material's.
 */
export function spoolFilament(row, materials = []) {
  const mat = materials.find(m => m.id === row.materialId) || materials.find(m => m.label === row.material) || null;
  const product = row.catalogProduct || {}, own = product.metadata || {}, generic = mat?.metadata || {}, rec = mat?.recommended || {};
  const hex = String(row.colorHex || "").replace("#", "");
  const temp = nozzleRange([row.temps?.nozzleMin, row.temps?.nozzleMax], [product.nozzle?.temp_min, product.nozzle?.temp_max],
    [rec.nozzleTempMin, rec.nozzleTempMax]);
  const snap = text(own.snapType) ? own : generic;   // type and sub-type of the same source
  return {
    label:   mat?.label || row.material || "PLA",
    type:    mat?.material_type || mat?.label || row.material || "PLA",
    color:   /^[0-9a-f]{6}/i.test(hex) ? "#" + hex.slice(0, 6).toUpperCase() : "#FFFFFF",
    vendor:  text(row.brand) || "Generic",
    tempMin: temp.min,
    tempMax: temp.max,
    bambuID: profileId(own.bambuID) || profileId(generic.bambuID),
    crealityID: profileId(own.crealityID) || profileId(generic.crealityID),
    crealityOwn: !!profileId(own.crealityID),
    crealityPressure: number(own.crealityPressureAdvance) ?? number(generic.crealityPressureAdvance),
    snapType: text(snap.snapType), snapSubType: text(snap.snapSubType),
  };
}
