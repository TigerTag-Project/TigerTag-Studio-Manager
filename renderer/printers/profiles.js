// The filament profiles of a printer brand: the ids its machines and its slicer know
// ("GFG00" = Bambu PETG Basic). They are managed in the Manager and published on GitHub,
// one file per brand (TigerTag-RFID-Guide database/printer_profiles/, refreshed every 6 h).
//
// What is used, in order: the last copy received, the copy bundled with the app. Neither
// waits for the network: refreshProfiles() reads the small index at most every 6 h and
// downloads a brand's file only when its sha256 changed; the next read serves it.
const REMOTE  = 'https://raw.githubusercontent.com/TigerTag-Project/TigerTag-RFID-Guide/main/database/printer_profiles/';
const BUNDLED = '../assets/db/tigertag/printer_profiles/';
const CACHE   = 'tigertag.printerProfiles.';   // + file → { at, sha256, items }
const TTL_MS  = 6 * 3600e3;
const TIMEOUT_MS = 15e3;

const _bundled = {}, _running = {};

function _kept(file) {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE + file) || 'null');
    return c && typeof c === 'object' ? c : null;
  } catch (_) { return null; }
}
const _usable = items => Array.isArray(items) && items.length > 0 && items.every(p => p?.id != null && p.label && p.value);
const _sha256 = async buf => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join('');

async function _bundledProfiles(file) {
  if (!_bundled[file]) {
    try { _bundled[file] = await (await fetch(BUNDLED + file)).json(); }
    catch (e) { console.warn(`[profiles] bundled ${file} not read:`, e?.message); }
  }
  return _bundled[file] || [];
}

/** The profiles of one brand file ("bambu_lab.json"), at once. */
export async function loadProfiles(file) {
  const kept = _kept(file);
  return _usable(kept?.items) ? kept.items : _bundledProfiles(file);
}

async function _refresh(file) {
  const kept = _kept(file), age = Date.now() - (kept?.at || 0);
  if (age >= 0 && age < TTL_MS) return;
  const get = async name => {
    const r = await fetch(REMOTE + name, { cache: 'no-cache', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
    return r;
  };
  try {
    const sha256 = (await (await get('index.json')).json()).printers?.find(p => p.file === file)?.sha256;
    if (!sha256) throw new Error(`${file} is not in the index`);
    let items = kept?.items;
    if (sha256 !== kept?.sha256 || !_usable(items)) {
      const buf = await (await get(file)).arrayBuffer();
      // GitHub may still serve the former file next to the new index: next time, then.
      if (await _sha256(buf) !== sha256) throw new Error(`${file} does not match the index`);
      items = JSON.parse(new TextDecoder().decode(buf));
      if (!_usable(items)) throw new Error(`${file} is not a list of profiles`);
    }
    localStorage.setItem(CACHE + file, JSON.stringify({ at: Date.now(), sha256, items }));
  } catch (e) { console.warn('[profiles] not refreshed:', e?.message); }
}

/** Look for a newer list, in the background. Never throws. */
export function refreshProfiles(file) {
  return _running[file] ||= _refresh(file).finally(() => { delete _running[file]; });
}
