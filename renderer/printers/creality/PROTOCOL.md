# Creality LAN — Agent Skill

> Référence complète pour implémenter l'intégration Creality dans une app Node.js/Electron.
> Sources croisées :
> - Code Flutter source (`creality_websocket_page.dart`, `creality_scan_printers.dart`, widgets)
> - Session SSH live sur Ender-3 V4 (`model: "F009"`) @ `192.168.40.106` — mai 2026
> - Intégration Home Assistant : `github.com/3dg1luk43/ha_creality_ws`
>
> **Légende (sections implémentation)** :
> ✅ Implémenté dans Tiger Studio · 🔶 Capturé, pas encore affiché · ⬜ Connu, pas encore capturé

---

## 1. Transport principal — WebSocket

| Paramètre | Valeur |
|-----------|--------|
| Protocole | `ws://` (texte UTF-8, pas binaire) |
| Port | **9999** |
| URI | `ws://<ip>:9999/` |
| Format frames | JSON texte bidirectionnel |
| Push serveur | L'imprimante pousse son état sans polling |

### Authentification (optionnelle)

Certains firmwares requièrent HTTP Basic sur le handshake WS :

```js
const token = Buffer.from(`${account}:${password}`).toString('base64');
const ws = new WebSocket('ws://192.168.1.100:9999/', {
  headers: { 'Authorization': `Basic ${token}` }
});
// Identifiants par défaut connus : root / creality_2025
// Sans auth : new WebSocket('ws://192.168.1.100:9999/')
```

### Heartbeat — CRITIQUE

L'imprimante envoie périodiquement `{"ModeCode":"heart_beat"}`.
Il **faut** répondre avec la chaîne littérale `ok` — ASCII brut, **pas du JSON**.
Sans cette réponse → déconnexion silencieuse.

```
Printer → Client : {"ModeCode":"heart_beat"}
Client  → Printer: ok                    ← string brute, PAS {"ok":true}
```

```js
ws.on('message', (data) => {
  const raw = data.toString();
  try {
    const msg = JSON.parse(raw);
    if (msg?.ModeCode === 'heart_beat') {
      ws.send('ok');   // ← réponse obligatoire
      return;
    }
    mergeState(state, msg);
  } catch {
    // frame non-JSON — ignorer
  }
});
```

### Ports utilisés

| Port | Protocole | Usage |
|------|-----------|-------|
| **9999** | WebSocket | Données live + commandes |
| **8000** | HTTP | Caméra WebRTC (page HTML autonome) |
| **80** | HTTP | Thumbnails + image live impression |
| **7125** | HTTP | Moonraker — lancer / supprimer impression |

---

## 2. Caméra — WebRTC port 8000

### URL d'accès

```
http://<ip>:8000/
```

La caméra expose une **page HTML autonome** qui gère sa propre signalisation WebRTC. Il n'y a pas d'API de signalisation JSON exposée côté client.

### Approche A — `<webview>` Electron (Flutter / cross-origin)

```html
<webview id="creCamView" src="about:blank"
  allowpopups
  webpreferences="allowRunningInsecureContent, autoplayPolicy=no-user-gesture-required"
  style="width:100%; aspect-ratio:16/9; background:#000;"></webview>
```

```js
// Démarrer
document.getElementById('creCamView').src = `http://${ip}:8000/`;

// Arrêter proprement (libérer les tracks WebRTC)
const wv = document.getElementById('creCamView');
wv.executeJavaScript(`
  document.querySelectorAll('video,audio').forEach(n => {
    n.srcObject?.getTracks?.().forEach(t => t.stop());
    n.srcObject = null; n.pause?.(); n.src = '';
  });
`).catch(() => {});
wv.src = 'about:blank';
```

Injecter le CSS responsive après chargement :

```js
wv.addEventListener('did-finish-load', () => {
  wv.executeJavaScript(`
    const s = document.createElement('style');
    s.textContent = \`
      html,body { margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#000; }
      video,canvas,iframe,img { width:100%!important;height:100%!important;
        object-fit:contain!important;background:#000!important; }
    \`;
    document.head.appendChild(s);
    document.querySelectorAll('video').forEach(v => { v.autoplay=true; v.play?.().catch(()=>{}); });
  `).catch(() => {});
});
```

### Approche B — RTCPeerConnection directe (Tiger Studio actuel)

Tiger Studio n'utilise pas `<webview>` mais un `<video>` + `RTCPeerConnection` direct pour avoir le contrôle total du CSS. Endpoint de signalisation sur la même machine :

```
POST http://<ip>:8000/call/webrtc_local
Content-Type: application/json
Body: { "sdp": "<SDP offer>", "type": "offer" }
```

```js
let _pc = null;

export async function startCreCam(ip) {
  stopCreCam();
  const videoEl = document.getElementById('creCamVideo');
  if (!videoEl) return;
  const pc = new RTCPeerConnection({ iceServers: [] }); // LAN only, pas de STUN
  _pc = pc;
  pc.ontrack = ev => { videoEl.srcObject = ev.streams[0]; videoEl.play().catch(() => {}); };
  pc.addTransceiver('video', { direction: 'sendrecv' });
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  // Attendre fin ICE gathering (max 4 s)
  await new Promise(resolve => {
    const t = setTimeout(resolve, 4000);
    pc.onicegatheringstatechange = () => {
      if (pc.iceGatheringState === 'complete') { clearTimeout(t); resolve(); }
    };
  });
  const res = await fetch(`http://${ip}:8000/call/webrtc_local`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sdp: pc.localDescription.sdp, type: 'offer' }),
  });
  const answer = await res.json();
  await pc.setRemoteDescription(new RTCSessionDescription(answer));
}

export function stopCreCam() {
  if (_pc) { try { _pc.close(); } catch {} _pc = null; }
  const v = document.getElementById('creCamVideo');
  if (v) v.srcObject = null;
}
```

```html
<!-- Élément vidéo dans la sidecard -->
<div class="pp-cam-full">
  <video id="creCamVideo" class="cre-cam-video" autoplay muted playsinline></video>
</div>
```

---

### MJPEG fallback — K1 / K1C / K1 Max (issue #38)

The K1 series has no WebRTC service on :8000. Its camera is served by
**mjpg-streamer on :8080**:

```
http://<ip>:8080/?action=stream     → multipart MJPEG, a plain <img> plays it
http://<ip>:8080/?action=snapshot   → one still frame
```

Studio (`widget_camera.js`) picks the mode per IP:

1. a **camera address** set in the printer's settings (`cameraUrl`, http/https
   only) → MJPEG straight away, no WebRTC attempt — for rooted / custom setups;
2. a **K1-series model** (catalog ids 6 K1 SE, 7 K1, 8 K1C, 9 K1 Max) →
   `:8080/?action=snapshot` probe FIRST (4 s) → MJPEG; WebRTC only if :8080
   stays silent;
3. any other model → WebRTC on :8000 first; if signaling fails, the same
   :8080 probe → MJPEG.

Whatever is found is remembered for that IP, so later starts skip the probing.

In MJPEG mode each `.cre-cam-video` consumer is hidden and gets an
`<img class="cre-cam-mjpeg">` sibling (one HTTP connection per surface);
stopping empties its `src` (closes the stream) and removes it. The detached
camera window gets `camType: "mjpeg"` when the mode is known, and falls back to
`:8080` on its own if its WebRTC call fails.

## 3. Découverte réseau LAN

### Algorithme

1. Dériver le subnet `/24` de l'IP Wi-Fi locale + des IPs connues
2. Ajouter systématiquement : `192.168.1.x`, `192.168.40.x`
3. Sonder toutes les IPs `.1`–`.254` en **64 connexions parallèles**
4. Pour chaque IP : TCP port 9999 timeout **650 ms** → si ouvert → WS handshake timeout **2200 ms**
5. Sonder TCP port 8000 en parallèle (info caméra)
6. Valider avec `isCrealityLike()`

### Comportement de la probe WS

Après l'ouverture du WebSocket, le scanner envoie immédiatement :
```json
{"method": "get", "params": {"printerInfo": 1}}
```
Ceci provoque un snapshot complet côté firmware pour obtenir toutes les clés de télémétrie en une seule réponse.

**Accumulation de frames** : le scanner lit les frames successives jusqu'à :
- `(hasStrongId && frameCount >= 2)` → arrêt précoce si identité forte trouvée après 2 frames
- `frameCount >= 5` → limite haute
- timeout `websocketTimeout` (2200 ms) — décompte global

**Credential order** : le scanner essaie d'abord une connexion **sans auth** (unauthenticated), puis teste chaque credential sauvegardé (`Authorization: Basic base64(account:password)`). Il s'arrête dès que `isCrealityLike` est validé.

**Filtre faux-positifs** : `skipUnconfirmed = true` par défaut — les hôtes avec le port 9999 ouvert mais sans réponse JSON Creality validée sont **silencieusement écartés** (NAS, Nagios, domotique…).

**mDNS** : un scanner mDNS (`MDnsScanner`) est disponible mais désactivé sur iOS (pas de droits multicast). Sur Android/desktop il interroge `_services._dns-sd._udp.local` — résultats utiles pour debug uniquement.

### Règle de validation `isCrealityLike`

**Condition A** (identité forte, au moins une) :
- Payload contient `model`, `modelVersion` ou `deviceSn`
- Hostname contient : `creality`, `k1`, `k2`, `f039`, `f030`, `i8-`, `ender`, `hi-`, `hi_` (insensible à la casse)

**Condition B** (télémétrie Creality, au moins une des clés) :
```
printerStatus | printProgress | printJobTime | nozzleTemp | targetNozzleTemp
bedTemp0 | bedTemp | targetBedTemp0 | targetBedTemp | boxTemp | chamberTemp
boxsInfo | cfsConnected | retMaterials | lightSw | webrtcSupport | ModeCode
curPosition | workingLayer | totalLayers | filename
```

```js
const TELEMETRY_KEYS = new Set([
  'printerStatus','printProgress','printJobTime','nozzleTemp','targetNozzleTemp',
  'bedTemp0','bedTemp','targetBedTemp0','targetBedTemp','boxTemp','chamberTemp',
  'boxsInfo','cfsConnected','retMaterials','lightSw','webrtcSupport','ModeCode',
  'curPosition','workingLayer','totalLayers','filename'
]);

function isCrealityLike(payload, hostname) {
  if (!payload) return false;
  const keys = new Set(Object.keys(payload));
  const hasStrongId = keys.has('model') || keys.has('modelVersion') || keys.has('deviceSn');
  const hostnameHit = hostname && /creality|k1|k2|f039|f030|i8-|ender|hi-|hi_/i.test(hostname);
  const hasTelemetry = [...keys].some(k => TELEMETRY_KEYS.has(k));
  return (hasStrongId || hostnameHit) && hasTelemetry;
}
```

### Codes modèle connus

| Code `model` | Modèle | ID interne |
|-------------|--------|------------|
| `F009` | Ender-3 V4 | `10` |
| `F022` | SparkX | `11` |
| `F039` | K3 (nom d'hôte par défaut `F039-XXXX`, XXXX = fin de l'adresse MAC) | `12` |
| `F030` | SparkX i8 (nom d'hôte par défaut `i8-XXXX`, XXXX = fin de l'adresse MAC) | `13` |

### K3 (`F039`) — read from the official firmware image, not yet seen on a real K3

- Same :9999 WebSocket service (`web-server`) and same camera as the K2 (WebRTC on :8000,
  `POST /call/webrtc_local`). Four nozzles (Klipper `extruder` … `extruder3`, named T1A–T1D), fed by
  CFS Nano modules. **No external spool holder**: box 0 ("Ext.") is hidden for the K3 (and for the SparkX i8).
- Extra query sent to the K3 only: `{"method":"get","params":{"nozzleState":1,"nozzleList":1}}`.
  The firmware's field names for the answer: `nozzleState` → `selected`, `nozzles[]` → `id`,
  `state`, `movement`, `progress`, `temperature` (`targetTemp` …), `filamentSource` (`boxId`,
  `slotId`); `nozzleList` → `diameter`, `flow`, `texture`.
- Studio reads them tolerantly (merged by nozzle id) and draws one pill per nozzle (E1–E4). Only the
  nozzle in use stays editable, through the existing nozzle set-temperature action. The per-nozzle
  commands the firmware also knows (`setNozzleTemp`, `setNozzleInfo`, `loadNozzle`) are **not**
  sent: their parameters were not seen on a real machine.
- A CFS Nano may report a `type` other than 0 in `boxsInfo`; on the K3 any numbered box that holds
  slots is shown as a CFS module.

### SparkX i8 (`F030`) — read from the official firmware image, not yet seen on a real i8

- Same :9999 WebSocket service and same camera as the other Creality models (WebRTC on :8000, `POST /call/webrtc_local`).
  One nozzle (a single Klipper `extruder`), a four-colour CFS-lite rack, no chamber sensor, hotend fan only: an open-frame
  machine like the i7, so it gets the part-cooling fan only. Its rack is treated like the K3's: no external spool (box 0 is
  hidden) and any numbered box that holds slots is shown as a CFS module, whatever its `type` (not seen on a real i8).
- The default host name is `i8-XXXX` (the word "sparkx" is not in it); the `i8` rule comes before the generic
  `sparkx` rule so that a machine named "SparkX i8" is not taken for the i7. The i7 is unchanged.

---

## 4. Séquence d'initialisation

```
1. TCP connect :9999
2. WS Upgrade (+ Authorization si credentials)
3. Recevoir frames push initiales (nozzleTemp, bedTemp, printProgress…)
4. ← gérer heartbeat {"ModeCode":"heart_beat"} → répondre "ok"
5. Envoyer : {"method":"get","params":{"printerInfo":1}}
6. Dès 1er message reçu, envoyer en une seule trame :
   {
     "method": "get",
     "params": {
       "reqGcodeFile": 1,
       "reqGcodeList": 1,
       "boxsInfo": 1,
       "boxConfig": 1,
       "reqMaterials": 1
     }
   }
7. Merger toutes les frames reçues dans un objet d'état cumulatif
8. Après init : seuls les mini-blobs périodiques arrivent (nozzleTemp + bedTemp0, ~1.5 s)
   Pas de polling nécessaire — l'imprimante push seule.
```

**Stratégie Tiger Studio** :

| Moment | Requête |
|--------|---------|
| Connexion WS (une fois) | `printerInfo` + `reqGcodeFile` + `reqGcodeList` + `boxsInfo` + `boxConfig` + `reqMaterials` |
| Ouverture file explorer | `getGcodeFileInfo2` uniquement |
| Après impression / suppression | `getGcodeFileInfo2` pour rafraîchir |

---

## 5. Commandes `get` (Client → Imprimante)

### Format général

```json
{ "method": "get", "params": { "<paramName>": 1, ... } }
```

Plusieurs params dans la même trame acceptés.

### Commandes disponibles

| Paramètre | Réponse | Usage |
|-----------|---------|-------|
| `printerInfo` | Champs identité (`model`, `hostname`…) | Identification |
| `reqGcodeFile` | `printFileName` + `printProgress` + `printStartTime` | Fichier en cours |
| `reqGcodeList` | Liste brute des fichiers (sans thumbnails) | Peu utilisé |
| `boxsInfo` | Structure complète CFS (voir §9) | Filaments |
| `boxConfig` | Config boîtes (autoRefill, cAutoFeed…) | Config CFS |
| `reqMaterials` | Catalogue Klipper des profils matière | Base matériaux |
| `getGcodeFileInfo2` | Liste enrichie : thumbnails, durées, couleurs (voir §11) | File explorer |

---

## 6. Commandes `set` — Contrôle (Client → Imprimante)

### Format général

```json
{ "method": "set", "params": { "<commandName>": <payload> } }
```

### 6.1 Modifier un slot filament — `modifyMaterial` ✅

```json
{
  "method": "set",
  "params": {
    "modifyMaterial": {
      "id":         0,
      "boxId":      1,
      "rfid":       "00001",
      "type":       "PLA",
      "vendor":     "Generic",
      "name":       "Generic PLA",
      "color":      "#0ff5722",
      "minTemp":    190.0,
      "maxTemp":    230.0,
      "pressure":   0.04,
      "selected":   1,
      "percent":    100,
      "editStatus": 1,
      "state":      1
    }
  }
}
```

| Champ | Type | Notes |
|-------|------|-------|
| `id` | int | Index slot dans la boîte (0-based) |
| `boxId` | int | `0` = extrudeur externe, `1+` = module CFS |
| `rfid` | string | ID Creality du matériau (`"00001"` = PLA). `"0"` si inconnu. **Conservé seulement si `vendor` + `type` + `name` correspondent exactement à un profil de la bibliothèque de l'imprimante**, sinon remis à `"0"` — voir la note |
| `type` | string | La **famille** de matériau, pas le libellé : `material_type`, suivi de `-` + `filled_type` s'il est renseigné (`"PLA"`, `"ABS-CF"`). `"PLA High Speed"` n'est pas un `type` valide |
| `vendor` | string | `"Generic"`, `"Creality"`, `"Hyper"`… |
| `name` | string | Nom affiché (ex: `"Generic PLA"`) |
| `color` | string | Format `#0RRGGBB` — voir §10 |
| `minTemp` / `maxTemp` | float | Températures buse (°C) — **toujours écrites avec un point décimal** (`190.0`) : un entier est ignoré, voir la note ci-dessous |
| `pressure` | float | Pressure advance (typique : `0.04`) |
| `selected` | int | `1` = sélectionné |
| `percent` | int | % filament restant (0–100) |
| `editStatus` | int | `1` = configuré manuellement |
| `state` | int | `1` = actif |

> ⚠️ **`minTemp` / `maxTemp` doivent être écrits avec un point décimal — un entier est ignoré en silence.**
> Le firmware lit ces températures d'après le **texte** JSON, pas d'après leur valeur. Même trame `modifyMaterial`, même slot (1D), relue par `{"method":"get","params":{"boxsInfo":1}}`, sur Ender-3 V4 + CFS :
>
> | Envoyé | Relu |
> |---|---|
> | `"minTemp":215.0,"maxTemp":230.0` | `215` / `230` |
> | `"minTemp":216,"maxTemp":231` | **`0` / `0`** |
> | `"minTemp":217.0,"maxTemp":232.0` | `217` / `232` |
> | `"minTemp":211.0,"maxTemp":236.0` *(trame construite par Tiger Studio)* | `211` / `236` |
> | `"minTemp":212,"maxTemp":237` *(sérialisation d'avant le correctif)* | **`0` / `0`** |
>
> L'imprimante répond pourtant sans erreur : rien ne signale la perte. **En JavaScript, `JSON.stringify` ne peut pas produire `190.0`** — `190` et `190.0` sont le même `Number` — donc il faut écrire le texte explicitement. Tiger Studio le fait dans `renderer/printers/creality/material-frame.js` (`buildModifyMaterialFrame`). L'app mobile Flutter n'a jamais eu le problème, car Dart sérialise un `double` sous la forme `190.0`.
>
> **Autres comportements mesurés sur le même modèle :**
> - **`pressure` est toujours conservé**, avec ou sans décimale.
> - **`rfid` n'est conservé que si `vendor` + `type` + `name` correspondent exactement** à un profil de la bibliothèque renvoyée par `{"method":"get","params":{"reqMaterials":1}}` (18 profils sur Ender-3 V4). `00001` + `PLA` + `Generic` + `"Generic PLA"` est conservé ; `00001` + `PLA` + `R3D` + `"Generic PLA"` est remis à `"0"`.
> - **`type` est la famille** (`material_type`, plus `-` + `filled_type` si renseigné — `ABS-CF`), jamais le libellé commercial (`"PLA High Speed"`, `"Hyper PLA"`).
> - Sur un slot **sans filament chargé** (1D), `selected`, `editStatus` et `state` envoyés à `1` ont été relus à `0` : le firmware ne les reprend pas simplement de la trame. Observé sur un seul slot vide — ne pas généraliser à un slot chargé sans mesure.
>
> **Conséquence dans Tiger Studio** : `type`, `vendor`, `name` et `rfid` ne sont plus composés à partir du libellé choisi. La bibliothèque (`retMaterials`, demandée à la connexion) est conservée dans `conn.data.materialLibrary`, et `resolveCrealityMaterial` (`material-frame.js`) cherche dans l'ordre : le profil dont l'`id` est le `crealityID` de la base **et** dont la marque est celle choisie ; puis le profil `"<vendor> <famille>"` de cette marque ; puis un profil portant exactement ce nom et cette famille sous une autre marque (la gamme « Hyper » est rangée sous `Creality`). Le profil trouvé est repris **tel quel**. Sinon `rfid` part à `"0"`, volontairement.
>
> **Bobine envoyée depuis l'inventaire** (`creWriteSlotFilament`) : le `crealityID` du filament lui-même passe avant tout, sans condition de marque ; s'il n'en a pas, celui de sa matière sert quand aucun profil de sa marque ne convient (une bobine R3D part en `"Generic PETG"`, `00003`, au lieu de `"0"`). Températures : celles du filament (`renderer/printers/filament.js`).
>
> Mesuré sur 1D : *Creality + PLA High Speed* → `01001 · Creality · PLA · "Hyper PLA"` → **relu `01001`** ; *Hyper + PETG* → `06002 · Creality · PETG · "Hyper PETG"` → **relu `06002`** ; l'ancienne composition (`type "PLA High Speed"`, `name "Creality PLA High Speed"`) → **`rfid` relu `0`**. Sur les 23 combinaisons du sélecteur, le `rfid` est conservable dans 11 cas (4 avant) et `type` est une famille valide dans les 23 (18 avant).

### 6.2 Pause / reprise impression ✅

```json
{ "method": "set", "params": { "pause": 1 } }
{ "method": "set", "params": { "pause": 0 } }
```

### 6.3 Stop / annulation impression ✅

```json
{ "method": "set", "params": { "stop": 1 } }
```

### 6.4 Toggle LED ✅

```json
{ "method": "set", "params": { "lightSw": 1 } }
{ "method": "set", "params": { "lightSw": 0 } }
```

### 6.5 Multiplicateurs vitesse / débit ⬜

```json
{ "method": "set", "params": { "curFeedratePct": 120 } }
{ "method": "set", "params": { "curFlowratePct": 95 } }
```

### 6.6 CFS — charger / décharger un slot (`feedInOrOut`) ✅

```json
{ "method": "set", "params": { "feedInOrOut": { "boxId": 1, "materialId": 2, "isFeed": 1 } } }
```

| Champ | Type | Notes |
|-------|------|-------|
| `boxId` | int | Module CFS (1, 2, 3…). `0` = extrudeur externe (chemin différent, non couvert ici) |
| `materialId` | int | Index du slot dans le module, **0-based** (`0`=A, `1`=B, `2`=C, `3`=D) |
| `isFeed` | int | `1` = charger (feed *in*), `0` = décharger (feed *out* / retract) |

Le firmware exécute **toute** la séquence managée tout seul (auto-chauffe → coupe → feed/retract) ; on n'envoie que cette trame. **Commande capturée au MITM sur le WS 9999 entre Creality Print et une K2 Plus réelle** (le screen de l'imprimante, lui, ne passe pas par le 9999). Le `feed` (isFeed=1) est confirmé matériel ; le `unload` (isFeed=0) est déduit du nom du champ.

> ⚠️ Ceci ne passe **PAS** par Moonraker : la macro Klipper `BOX_LOAD_MATERIAL` agit sur le slot « pré-sélectionné » par le canal propriétaire, et la sélection du slot n'est **pas** exposée côté Moonraker (`/printer/gcode/script` ne voit que les effets : déplacement, chauffe, capteur filament, flush). Le seul point d'entrée par slot est ce `feedInOrOut` sur le WS 9999.

### 6.7 Ventilateurs — `gcodeCmd` / `M106` ✅

⚠️ **Ce n'est PAS `{ "modelFanPct": N }`** (ça ne s'applique pas). Le réglage passe par un
**wrapper `gcodeCmd`** qui exécute un `M106` Klipper — capturé au MITM sur le WS 9999 :

```json
{ "method": "set", "params": { "gcodeCmd": "M106 P2 S107" } }
```

| `P` | Ventilateur | Champ télémétrie | Statut |
|-----|-------------|------------------|--------|
| `P0` | Refroidissement pièce (part cooling) | `modelFanPct` | ✅ |
| `P1` | Caisson (case) | `caseFanPct` | ✅ (par élimination) |
| `P2` | Latéral (side / auxiliary) | `auxiliaryFanPct` | ✅ confirmé (capture, side=42 % → `S107`) |

`S` est sur **0-255** : `S = round(pct/100 · 255)` (42 % → 107) — donc granularité 1 %. `S0` éteint.
Le `gcodeCmd` permet en fait d'exécuter n'importe quel G-code Klipper via le WS 9999.

Les champs `*FanPct` (+ booléens `fan` / `fanCase` / `fanAuxiliary`) sont en **lecture** dans la
télémétrie. Le caisson + le latéral sont normalement **auto-pilotés** par la température d'enceinte
(`temperature_fan`) ; un `M106` manuel **écrase** ce contrôle auto. Les valeurs n'arrivent de façon
fiable que dans le **push d'état complet à la connexion** (pas de push périodique des ventilos) →
relecture limitée, suivi optimiste côté UI.

---

## 7. Messages reçus — Format et merge d'état

Les frames reçues sont des objets JSON **plats** (pas d'enveloppe, pas d'écho du `method`). Une frame peut contenir n'importe quel sous-ensemble de champs. Il faut **merger toutes les frames** dans un objet d'état local.

⚠️ Beaucoup de valeurs numériques arrivent en **strings JSON** (`"27.940000"`) — toujours parser avec `parseFloat()`.

### Fonction de merge

```js
function mergeState(state, msg) {
  if (typeof msg !== 'object' || msg === null) return;

  const direct = [
    'hostname','model','modelVersion','deviceSn',
    'printerStatus','printProgress','printJobTime','printLeftTime',
    'nozzleTemp','targetNozzleTemp',
    'bedTemp0','bedTemp','targetBedTemp0','targetBedTemp',
    'boxTemp','chamberTemp',
    'layer','TotalLayer','curPosition',
    'printFileName','printStartTime','printId','printFileType',
    'state','deviceState','feedState','print_state',
    'err','errcode',
    'dProgress','usedMaterialLength',
    'lightSw','webrtcSupport','ModeCode',
    'cfsConnect','totalJob','totalUsageTime','totalUsageMaterial',
    'pause','isPaused'
  ];

  for (const key of direct) {
    if (key in msg) state[key] = msg[key];
  }

  if ('boxsInfo'   in msg) state.boxsInfo  = msg.boxsInfo;
  if ('boxConfig'  in msg && typeof msg.boxConfig === 'object') state.boxConfig = msg.boxConfig;
  if ('retGcodeFile' in msg)  state.gcodeFile = msg.retGcodeFile;
  if ('reqGcodeFile' in msg)  state.gcodeFile = msg.reqGcodeFile;
  if ('retGcodeFileInfo2' in msg) state.fileList = msg.retGcodeFileInfo2;

  // Normalisation des températures (parfois string "219.930000")
  for (const k of ['nozzleTemp','bedTemp0','bedTemp','targetNozzleTemp',
                   'targetBedTemp0','targetBedTemp','boxTemp','chamberTemp']) {
    if (k in state && typeof state[k] === 'string') state[k] = parseFloat(state[k]) || 0;
  }

  // Historique
  if ('historyList' in msg && Array.isArray(msg.historyList) && msg.historyList.length > 0) {
    state.historyList = msg.historyList;
    const first = msg.historyList[0];
    if (first?.filename)    state.lastHistoryFilename = first.filename;
    if (first?.printfinish) state.lastHistoryPrintFinish = parseInt(first.printfinish) || 0;
  }
}
```

### Table des champs

| Clé wire | Clé interne | Type | ✅/🔶 | Notes |
|----------|-------------|------|--------|-------|
| `nozzleTemp` | `nozzleTemp` | string→float | ✅ | Ex: `"27.940000"` |
| `targetNozzleTemp` | `nozzleTarget` | string→float | ✅ | Consigne buse |
| `bedTemp0` / `bedTemp` | `bedTemp` | string→float | ✅ | |
| `targetBedTemp0` / `targetBedTemp` | `bedTarget` | string→float | ✅ | |
| `boxTemp` / `chamberTemp` | `chamberTemp` | string→float | ✅ | 0 = pas d'enceinte (V4) |
| `state` | `state` | int | ✅ | 0=idle, 1=printing, 2=fini |
| `deviceState` | `deviceState` | int | 🔶 | Sous-état interne |
| `feedState` | `feedState` | int | 🔶 | État alimentation |
| `print_state` | `print_state` | string | 🔶 | État textuel alternatif |
| `printProgress` | `printProgress` | int | ✅ | 0–100 |
| `dProgress` | `dProgress` | int | ✅ | Fallback progression |
| `layer` | `layer` | int | ✅ | Couche courante |
| `TotalLayer` | `totalLayer` | int | ✅ | Note : T majuscule |
| `printLeftTime` | `printLeftTime` | int | ✅ | Secondes restantes |
| `printJobTime` | `printJobTime` | int | ✅ | Secondes écoulées |
| `printFileName` | `printFileName` | string | ✅ | Path complet — extraire basename |
| `pause` / `isPaused` | `isPaused` | int | ✅ | 1 = en pause |
| `lightSw` | `lightSw` | int | ✅ | 1 = LED allumée |
| `cfsConnect` | `cfsConnect` | int | 🔶 | 1 = module CFS branché |
| `webrtcSupport` | `webrtcSupport` | int | 🔶 | |
| `hostname` | `hostname` | string | ✅ | Ex: `"Ender-3_V4-574A"` |
| `model` | `model` | string | 🔶 | `"F009"` = Ender-3 V4 |
| `err` | `err` | obj/int | 🔶 | `{errcode, key, value}` |
| `curFeedratePct` | `curFeedratePct` | int | 🔶 | Multiplicateur vitesse % |
| `curFlowratePct` | `curFlowratePct` | int | 🔶 | Multiplicateur débit % |
| `curPosition` | `curPosition` | string | 🔶 | `"X:0.00 Y:220.00 Z:58.56"` |
| `realTimeSpeed` | `realTimeSpeed` | string→float | 🔶 | mm/s |
| `usedMaterialLength` | `usedMaterialLength` | string→float | 🔶 | mm consommés |
| `maxNozzleTemp` | `maxNozzleTemp` | int | 🔶 | 300 sur V4 |
| `maxBedTemp` | `maxBedTemp` | int | 🔶 | 100 sur V4 |
| `boxsInfo` | `boxsInfo` | object | ✅ | Voir §9 |
| `historyList[0].filename` | `lastHistoryFilename` | string | ✅ | Fallback nom fichier |

---

## 8. États d'impression

### Valeurs numériques (`state`)

| Valeur | Signification |
|--------|---------------|
| `0` | Idle |
| `1` | En cours |
| `2` | Terminé |

### Logique de déduction d'état UI

```js
function deriveDisplayState(s) {
  const {
    printProgress = 0, printLeftTime = 0, printJobTime = 0, layer = 0,
    state, print_state = '',
    nozzleTemp: nt = 0, targetNozzleTemp: nttarget = 0,
    bedTemp0: bt = 0, targetBedTemp0: bttarget = 0,
    err
  } = s;

  let errCode = 0;
  if (err && typeof err === 'object') errCode = err.errcode || 0;
  else if (typeof err === 'number') errCode = err;

  const isFinished = printProgress >= 100 || state === 2;
  const isPrinting = !isFinished && (
    printProgress > 0 || printLeftTime > 0 || printJobTime > 0 ||
    layer > 0 || print_state === 'printing'
  );
  const isHeating = !isFinished && !isPrinting && (
    (nttarget > 0 && (nttarget - nt) > 5) ||
    (bttarget > 0 && (bttarget - bt) > 3)
  );

  if (errCode !== 0) return 'Error';
  if (isFinished)   return 'Completed';
  if (isPrinting)   return 'Printing';
  if (isHeating)    return 'Heating';
  if (print_state)  return print_state.charAt(0).toUpperCase() + print_state.slice(1);
  if (state != null && state !== 0) return `State ${state}`;
  return 'Idle';
}
```

**Spinner UI** sur : `Printing`, `Preparing`, `Prepare`, `Busy`, `Heating`.

---

## 9. Structure CFS — `boxsInfo`

### Payload réelle (Ender-3 V4 + module CFS 4 slots)

```json
{
  "boxsInfo": {
    "same_material": [
      ["000003", "0D4C8AA", [{"boxId": 1, "materialId": 0}], "PETG"],
      ["001001", "0FF8B1F", [{"boxId": 1, "materialId": 2}], "PLA"]
    ],
    "materialBoxs": [
      {
        "id": 0,
        "state": 0,
        "type": 1,
        "materials": [
          {
            "id": 0,
            "vendor": "Generic",
            "type": "PLA",
            "color": "#0ff00ff",
            "name": "Generic PLA",
            "rfid": "00001",
            "minTemp": 0,
            "maxTemp": 0,
            "pressure": 0.04,
            "percent": 100,
            "editStatus": 1,
            "state": 1,
            "selected": 0
          }
        ]
      },
      {
        "id": 1,
        "state": 1,
        "type": 0,
        "temp": 27,
        "humidity": 45,
        "materials": [
          { "id": 0, "vendor": "Generic", "type": "PETG", "color": "#0d4c8aa", "rfid": "00003", "state": 1 },
          { "id": 1, "vendor": "Hyper",   "type": "PLA",  "color": "#0ff5722", "rfid": "0",     "state": 0 },
          { "id": 2, "vendor": "Creality", "type": "PLA", "color": "#0ff8b1f", "rfid": "01001", "state": 1 },
          { "id": 3, "vendor": "Generic", "type": "HIPS", "color": "#0c8a4d6", "rfid": "0",     "state": 0 }
        ]
      }
    ]
  }
}
```

### Structure

| Champ | Valeur | Signification |
|-------|--------|---------------|
| `materialBoxs[].type` | `1` | Slot EXT (extrudeur externe) — toujours `id: 0`, 1 seul slot |
| `materialBoxs[].type` | `0` | Module CFS multi-slots |
| `materialBoxs[].temp` | int °C | Capteur interne du module CFS (absent sur EXT) |
| `materialBoxs[].humidity` | int % | Humidité interne du module CFS |
| `materials[].state` | `0` / `1` / `2` | **`0` = vide** · **`1` = filament présent** · **`2` = tag RFID lu (verrouillé)**. Confirmé sur K2 Plus réel (5 CFS). `≥1` = sélectionnable ; `2` = non éditable (le tag définit le slot) |
| `materials[].editStatus` | int | `1` = configuré manuellement (un slot RFID édité à la main repasse `state=1`) ; `0`/`2` sinon |
| `materials[].rfid` | `"0"` / `""` | Slot sans tag RFID valide |
| `same_material[]` | tableau | Tuples `[rfidCode, colorCode, [{boxId, materialId}], type]` |

### Layout Ender-3 V4 + CFS

| Boîte | `boxId` | `type` | Slots | Notes |
|-------|---------|--------|-------|-------|
| Extrudeur EXT | `0` | `1` | 1 (id: 0) | Pas de temp/humidity |
| Module CFS | `1` | `0` | 4 (id: 0–3) | temp + humidity disponibles |

### Parsing

```js
function parseBoxsInfo(boxsInfo) {
  const result = { external: null, modules: [] };
  const materialBoxs = boxsInfo?.materialBoxs;
  if (!Array.isArray(materialBoxs)) return result;

  const moduleEntries = [];

  for (const box of materialBoxs) {
    const mats = box.materials;
    if (box.type === 1 && Array.isArray(mats) && mats.length > 0) {
      // type 1 = extrudeur externe (id: 0)
      const m = mats[0];
      result.external = {
        color: parseCrealityHex(m.color || ''),
        type: m.type || '', vendor: m.vendor || '',
        active: m.state === 1
      };
    } else if (box.type === 0 && Array.isArray(mats)) {
      // type 0 = module CFS
      moduleEntries.push({ id: box.id, temp: box.temp, humidity: box.humidity, mats });
    }
  }

  moduleEntries.sort((a, b) => a.id - b.id);
  for (const { id: boxId, temp, humidity, mats } of moduleEntries) {
    result.modules.push({
      boxId, temp, humidity,
      slots: mats.map((m, i) => ({
        boxId, slotId: i,
        color: parseCrealityHex(m.color || ''),
        type: m.type || '', vendor: m.vendor || '',
        active: m.state === 1
      }))
    });
  }

  return result;
}
```

---

## 10. Format couleur : `#0RRGGBB`

Creality utilise ARGB 8 caractères, octet alpha toujours `0` :

```
#0rrggbb
 ^       octet alpha fixe (= opaque dans leur convention)
  ^^^^^^ R G B hex
```

| Wire | RGB | Couleur |
|------|-----|---------|
| `#0d4c8aa` | `(212,200,170)` | Beige |
| `#0ff5722` | `(255,87,34)` | Orange |
| `#0ff8b1f` | `(255,139,31)` | Ambre |

```js
// Wire → #rrggbb HTML
function parseCrealityHex(s) {
  let hex = s.trim().replace(/^#/, '');
  if (hex.length === 7 && hex.startsWith('0')) hex = hex.slice(1);
  if (hex.length !== 6) return null;
  const r = parseInt(hex.slice(0,2),16);
  const g = parseInt(hex.slice(2,4),16);
  const b = parseInt(hex.slice(4,6),16);
  return { r, g, b, hex: `#${hex.toUpperCase()}` };
}

// #rrggbb HTML → wire Creality
function colorToCrealityHex(r, g, b) {
  return '#0' +
    r.toString(16).padStart(2,'0') +
    g.toString(16).padStart(2,'0') +
    b.toString(16).padStart(2,'0');
}
// Ex : (255,87,34) → "#0ff5722"
```

---

## 11. Liste de fichiers — `getGcodeFileInfo2`

### Requête

```json
{ "method": "get", "params": { "getGcodeFileInfo2": 1 } }
```

### Réponse réelle (Ender-3 V4)

```json
{
  "retGcodeFileInfo2": [
    {
      "name":           "Wheel logo-Ender-3 V4-PLA_3m28s.gcode",
      "path":           "/mnt/UDISK/printer_data/gcodes/Wheel logo-Ender-3 V4-PLA_3m28s.gcode",
      "file_size":      138548,
      "create_time":    1761292120,
      "timeCost":       208,
      "consumables":    158,
      "material":       "PLA",
      "nozzleTemp":     22000,
      "bedTemp":        6000,
      "thumbnail":      "/mnt/UDISK/creality/local_gcode/humbnail/Wheel logo-Ender-3 V4-PLA_3m28s.png",
      "preview":        "/mnt/UDISK/creality/local_gcode/original/Wheel logo-Ender-3 V4-PLA_3m28s.png",
      "materialColors": "#00FF00",
      "materialIds":    "01001",
      "filamentWeight": "0.47",
      "match":          "T1A=T1C "
    },
    {
      "name":           "Maker2-Ender-3 V4-PLA_1h1m.gcode",
      "timeCost":       3662,
      "material":       "PLA;PLA;PLA;PLA",
      "nozzleTemp":     19000,
      "bedTemp":        6000,
      "thumbnail":      "/mnt/UDISK/creality/local_gcode/humbnail/Maker2-Ender-3 V4-PLA_1h1m.png",
      "materialColors": "#211C16;#65B167;#FFFFFF;#B1BBBD",
      "materialIds":    ";;;",
      "filamentWeight": "8.74, 2.20, 0.89, 1.47",
      "match":          "T1A=  T1B=  T1C=  T1D=T1C "
    }
  ]
}
```

### Encodages

| Champ | Encodage | Exemple | Valeur réelle |
|-------|----------|---------|---------------|
| `nozzleTemp` | °C × 100 | `22000` | 220 °C |
| `bedTemp` | °C × 100 | `6000` | 60 °C |
| `timeCost` | secondes | `208` | 3 min 28 s |
| `file_size` | octets | `138548` | ⚠️ underscore |
| `create_time` | timestamp UNIX (s) | `1761292120` | tri par date |
| `materialColors` | hex RGB séparés par `;` | `"#211C16;#65B167"` | une couleur par matière |
| `material` | labels séparés par `;` | `"PLA;PLA;PLA;PLA"` | 4 matières |
| `filamentWeight` | grammes séparés par `,` | `"8.74, 2.20, 0.89, 1.47"` | poids par couleur |
| `thumbnail` | path filesystem | — | voir §12 pour URL HTTP |
| `preview` | path filesystem grande résolution | — | voir §12 |
| `match` | ex: `"T1A=T1C "` | mapping CFS↔filament | |

---

## 12. Thumbnails — Serveur HTTP port 80

### ⚠️ Typo firmware intentionnelle

Le dossier s'appelle `humbnail` (sans `t`) — c'est la vraie orthographe dans le firmware.

### Routes disponibles

| Route HTTP | Contenu | Disponible |
|------------|---------|------------|
| `http://<ip>/downloads/humbnail/<file>.png` | Miniature ~96×96 px pré-slicée | Dès le slicing |
| `http://<ip>/downloads/original/<file>.png` | Preview grande résolution | Dès le slicing |
| `http://<ip>/downloads/original/current_print_image.png` | Frame live de l'impression en cours | Pendant + après impression |

### Construction de l'URL thumbnail (fichier)

```js
function creThumbUrl(ip, fileEntry) {
  // Extraire uniquement le basename (le sous-dossier filesystem n'est pas la route HTTP)
  const base = String(fileEntry.thumbnail || '').split('/').pop();
  return base ? `http://${ip}/downloads/humbnail/${encodeURIComponent(base)}` : '';
}
// Ex : thumbnail = "/mnt/UDISK/creality/local_gcode/humbnail/Benchy.png"
//      → http://192.168.40.106/downloads/humbnail/Benchy.png
```

### Logique de priorité (Tiger Studio)

```js
function resolveJobThumbnail(conn, d) {
  const fileName = String(d.printFileName || '').split('/').pop();
  const isPrinting = deriveDisplayState(d) === 'Printing';

  // 1. Priorité : thumbnail pré-slicé du fichier (toujours correct)
  if (fileName && Array.isArray(d.fileList)) {
    const match = d.fileList.find(f => f.name === fileName);
    if (match) return creThumbUrl(conn.ip, match);
  }

  // 2. Fallback : image live — uniquement pendant une impression active
  //    (après la fin, cette image reste celle du job précédent → ne pas utiliser)
  if (isPrinting) {
    return `http://${conn.ip}/downloads/original/current_print_image.png`;
  }

  return null;
}
```

> **Pourquoi `background-image` plutôt que `<img>`** : si l'URL répond 404, un `<img>` affiche l'icône "image cassée". Un `background-image` échoue silencieusement.

---

## 13. Moonraker HTTP — port 7125

Utilisé en parallèle du WebSocket pour les actions fichiers.

| Action | Méthode | Endpoint | Body |
|--------|---------|----------|------|
| Lancer impression | POST | `/printer/print/start` | `{"filename":"benchy.gcode"}` |
| Supprimer fichier | DELETE | `/server/files/gcodes/<filename>` | — |
| Liste fichiers | GET | `/server/files/list?root=gcodes` | — |
| Metadata fichier | GET | `/server/files/metadata?filename=<name>` | — |
| **Contrôle manuel (G-code)** | **POST** | **`/printer/gcode/script`** | **`{"script":"M104 S200"}`** |

```js
async function creStartPrint(ip, filename) {
  await fetch(`http://${ip}:7125/printer/print/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename }),
  });
}

async function creDeleteFile(ip, filename) {
  await fetch(`http://${ip}:7125/server/files/gcodes/${encodeURIComponent(filename)}`, {
    method: 'DELETE',
  });
}
```

### 13.1 Contrôle manuel — `/printer/gcode/script` ✅

Le WS propriétaire (9999) n'expose aucun setter température/mouvement documenté. Comme la
K-series tourne sous **Klipper + Moonraker**, le contrôle manuel passe par l'endpoint
G-code standard. `script` peut contenir plusieurs lignes séparées par `\n` ; Moonraker
exécute tout le bloc. La réponse `{"result":"ok"}` (HTTP 200) confirme l'exécution ;
une erreur Klipper revient en `{"error":{"message":"…"}}` (ex. extrusion à froid,
heater inconnu) — à logger et remonter à l'utilisateur.

> ⚠️ **CORS — ne PAS appeler depuis le renderer.** Moonraker ne renvoie **aucun en-tête
> CORS**. Un `fetch()` depuis le renderer Electron échoue silencieusement : un POST avec
> `Content-Type: application/json` (ou tout DELETE) déclenche un préflight `OPTIONS` que
> Moonraker rejette en **405**, et même une « simple request » a sa réponse illisible
> (pas d'`Access-Control-Allow-Origin`). `curl` n'a pas de préflight — c'est pourquoi le
> test direct fonctionne mais l'app non. **Solution (comme `snap:http-get` / `ffg:http-post`)**
> : router l'appel par le **process principal** (IPC `cre:http` → `fetch()` Node, exempt de
> CORS). Idem pour `print/start` et la suppression de fichiers.

```js
// Process principal (main.js) — pas de CORS. Le renderer appelle via IPC `cre:http`.
ipcMain.handle('cre:http', async (_e, ip, method, path, query) => {
  let url = `http://${ip}:7125${path}`;            // path allow-list omis ici
  if (query) url += '?' + new URLSearchParams(query); // ex. { script: "M104 S200" }
  const res = await fetch(url, { method });          // GET | POST | DELETE
  return { ok: res.ok, status: res.status, json: await res.json().catch(() => null) };
});
// G28 bloque jusqu'à la fin du homing (~30 s) → prévoir un timeout large (≥60 s).
```

| Contrôle | G-code | Notes |
|----------|--------|-------|
| Buse (consigne) | `M104 S<t>` | `S0` = éteindre |
| Plateau (consigne) | `M140 S<t>` | |
| Enceinte (consigne) | `M141 S<t>` | macro Creality ; ne **chauffe** qu'au-delà de **40 °C**, en-deçà règle juste le ventilateur de circulation. Max ~60 °C (K2 Plus) |
| Jog X/Y | `G91\nG1 X<d> F6000\nG90` | relatif puis retour absolu |
| Jog Z | `G91\nG1 Z<d> F600\nG90` | feedrate Z plus lent |
| Home | `G28` / `G28 X` / `G28 Y` / `G28 Z` | sans argument = tous les axes |
| Extruder / rétracter | `M83\nG1 E<d> F300` | nécessite buse chaude (`min_extrude_temp`) |
| Désactiver moteurs | `M84` | |
| Ventilateur pièce | `M106 S<0-255>` / `M107` | macros Creality (pas de section `[fan]` ; piloté via `output_pin fan0`). L'imprimante ne renvoie pas l'état — suivi optimiste côté UI |

> **Vérifié sur K2 Plus réel** (`192.168.1.4`, Moonraker `:7125`, Fluidd `:4408`) : `M104`/`M140` confirmés
> par relecture des `target`, `M106`/`M107` font varier `output_pin fan0`, `M84` OK. `M141` est une macro
> (heater `chamber_heater` au-delà de 40 °C, sinon `temperature_fan chamber_fan`). La K-series n'a **pas**
> de section `[fan]` standard — `M106`/`M107` passent par des macros gcode qui pilotent `output_pin fan0`.

> **Sécurité** : la carte de contrôle (jog / extrude / désactivation moteurs / ventilateur)
> est masquée pendant une impression active — un mouvement d'axe ruinerait le job. Les
> consignes de température restent éditables en cours d'impression (réglage légitime).

### 13.2 Skip objects (`exclude_object`)

Read on a **K2, firmware V1.1.8.3** (the only model tried: the others are "built, not tested").

- **WebSocket 9999**: the printer pushes on its own `objects` (JSON TEXT: a list of
  `{ name, center: [x, y], polygon: [[x, y], …] }`, in mm, `y` toward the back of the bed),
  `excluded_objects` (JSON TEXT: a list of names) and `current_object` (a name). No plate picture:
  Studio draws the plate from the outlines.
- **Moonraker** (the same state, as real JSON, plus the bed size):
  `GET /printer/objects/query?exclude_object=&toolhead=axis_minimum,axis_maximum` →
  `status.exclude_object.{objects, excluded_objects, current_object}` and `status.toolhead.axis_minimum/maximum`.
  It is the fallback for a model that does not push the list; the bed size always comes from there (no per-model table).
- **Skip**: `POST /printer/gcode/script?script=EXCLUDE_OBJECT NAME=<name>` (standard Klipper G-code, through the
  main process's `creHttp`). Studio refuses a name with a space or a quote.
- ⚠ The printer **refuses the object it is printing at that very moment**: HTTP 200, but its log says
  `// Forbidden EXCLUDE_OBJECT current_print_object:<name>`. It moves from object to object layer by layer:
  Studio waits for `current_object` to change (30 s at most) before sending.
- **Confirmation**: the name shows up in `excluded_objects` (`// Excluding object <name>` in the log).
- The firmware also has an `excludeObjects` WebSocket command: its format was not seen, it is not used.
- Display (`creSkipState`): printing or paused, at least 2 objects; button in the top row, beside the lamp.

---

## 14. Gestion des erreurs

| Situation | Comportement |
|-----------|-------------|
| Port 9999 fermé | Ignorer, timeout 650 ms |
| WS handshake échoue | Log + retry après délai, ne pas retry immédiatement |
| Heartbeat reçu | Répondre `"ok"` (string brute), obligatoire |
| Frame non-JSON | `try/catch` autour de `JSON.parse`, ignorer |
| Payload > 2000 chars | Logger uniquement la taille (retMaterials très volumineux) |
| `err.errcode !== 0` | Afficher état "Error" avec le code |
| Déconnexion (`onClose`) | `connected = false`, reconnexion au retour en foreground (délai 300 ms) |
| `current_print_image.png` 404 | Pas d'impression en cours — afficher placeholder |

### Extraction erreur

```js
function extractErrCode(state) {
  const err = state.err;
  if (err && typeof err === 'object') return err.errcode || 0;
  if (typeof err === 'number') return err;
  if (typeof state.errcode === 'number') return state.errcode;
  return 0;
}
```

### Parsing robuste de `TotalLayer`

```js
const TOTAL_LAYER_KEYS = new Set([
  'totallayer','totallayers','totallayernum','totallayercount',
  'totallayernumber','totallayerindex','total_layer','total_layer_num',
  'total_layer_count','print_layer_total','print_layer_num',
  'targetprintlayer','layernumtotal','layercount','layer_count'
]);

function normalizeKey(k) { return k.toLowerCase().replace(/[^a-z0-9]/g,''); }

function extractTotalLayer(node, depth=0) {
  if (depth > 5 || node == null) return null;
  if (typeof node === 'object' && !Array.isArray(node)) {
    for (const [k, v] of Object.entries(node)) {
      if (TOTAL_LAYER_KEYS.has(normalizeKey(k))) {
        const n = parseInt(v);
        if (!isNaN(n) && n > 0) return n;
        if (typeof v === 'string') {
          const nums = [...v.matchAll(/\d+/g)].map(m => parseInt(m[0]));
          if (nums.length) return Math.max(...nums);
        }
      }
    }
    for (const v of Object.values(node)) {
      const found = extractTotalLayer(v, depth+1);
      if (found != null) return found;
    }
  } else if (Array.isArray(node)) {
    for (const item of node.slice(0,40)) {
      const found = extractTotalLayer(item, depth+1);
      if (found != null) return found;
    }
  } else if (typeof node === 'string') {
    try { return extractTotalLayer(JSON.parse(node), depth+1); } catch {}
  }
  return null;
}
```

---

## 15. Checklist d'implémentation

### Transport & Connexion

- [ ] WebSocket `ws://<ip>:9999/`
- [ ] Header `Authorization: Basic <base64>` si credentials (`root`/`creality_2025` par défaut)
- [ ] **Heartbeat `{"ModeCode":"heart_beat"}` → répondre `"ok"` (string brute)**
- [ ] Reconnexion automatique sur `onClose` (délai 300 ms)
- [ ] `try/catch` sur tout `JSON.parse`
- [ ] Ne pas logger les payloads `retMaterials` complets en prod

### Séquence d'init

- [ ] À l'ouverture WS → envoyer `get printerInfo`
- [ ] Dès 1er message reçu → envoyer `get {reqGcodeFile, reqGcodeList, boxsInfo, boxConfig, reqMaterials}`
- [ ] Merger toutes les frames dans un état cumulatif
- [ ] Pas de polling — l'imprimante push seule (mini-blobs ~1.5 s)

### Télémétrie

- [ ] `parseFloat()` sur toutes les températures (arrivent souvent comme strings)
- [ ] Accepter `bedTemp0` ET `bedTemp` pour le plateau
- [ ] Accepter `boxTemp` ET `chamberTemp` pour l'enceinte
- [ ] `printProgress` OU `dProgress` pour la progression
- [ ] Algo robuste `extractTotalLayer()` (`TotalLayer` — T majuscule)

### États

- [ ] `deriveDisplayState()` avec heuristiques impression/chauffe
- [ ] `state === 2` = terminé
- [ ] `extractErrCode()` depuis `err.errcode` ET `errcode` direct

### Filaments CFS

- [ ] Parser `boxsInfo.materialBoxs[]`
- [ ] `type === 1` = extrudeur externe (id: 0) — **1 seul slot, pas de temp/humidity**
- [ ] `type === 0` = module CFS — 4 slots, temp + humidity disponibles
- [ ] `state === 1` = slot actif
- [ ] Décoder couleurs avec `parseCrealityHex()` (format `#0RRGGBB`)
- [ ] `modifyMaterial` avec tous les champs obligatoires
- [ ] Encoder couleur avec `colorToCrealityHex()` (format `#0rrggbb`)

### Commandes

- [ ] `set pause: 1/0` — pause/reprise
- [ ] `set stop: 1` — annulation
- [ ] `set lightSw: 1/0` — toggle LED

### Thumbnails

- [ ] `getGcodeFileInfo2` pour la liste avec thumbnails
- [ ] `nozzleTemp` et `bedTemp` dans les fichiers sont × 100 (diviser par 100)
- [ ] `timeCost` en secondes
- [ ] URL thumb → extraire **uniquement le basename** → `http://<ip>/downloads/humbnail/<basename>.png`
- [ ] ⚠️ Typo firmware : `humbnail` sans `t`
- [ ] `current_print_image.png` : uniquement en fallback pendant une impression active

### Moonraker (port 7125)

- [ ] `POST /printer/print/start { filename }` pour lancer
- [ ] `DELETE /server/files/gcodes/<filename>` pour supprimer

### Caméra

- [ ] Port 8000, page HTML WebRTC autonome
- [ ] Option A : `<webview>` + CSS injection + arrêt tracks explicite
- [ ] Option B (Tiger Studio) : `RTCPeerConnection` direct, POST offer → `/call/webrtc_local`, `<video>` CSS-contrôlé

### Découverte

- [ ] TCP port 9999, timeout 650 ms, concurrence 64
- [ ] TCP port 8000 en parallèle (info caméra)
- [ ] WS handshake + `printerInfo` → 5 frames max ou identité confirmée, timeout 2200 ms
- [ ] `isCrealityLike()` : identité forte + télémétrie
- [ ] Tester `root`/`creality_2025` en fallback auth
- [ ] Balayer `192.168.1.x` et `192.168.40.x`

---

*Sources : Flutter `creality_websocket_page.dart` · `creality_scan_printers.dart` · widgets CFS/temp/print/camera · SSH live Ender-3 V4 `model:F009` mai 2026*
