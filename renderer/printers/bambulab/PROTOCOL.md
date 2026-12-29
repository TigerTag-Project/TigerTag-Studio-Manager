# Bambu Lab MQTT — Agent Skill

> Référence complète pour implémenter l'intégration Bambu Lab dans une app Node.js/Electron.
> Extraite de l'app Flutter TigerTag Connect (tigertag_connect1).
>
> **Deux modes.** Les sections 1 à 16 décrivent le mode **LAN** (broker local, une
> connexion par machine). La section **17** décrit le mode **CLOUD** (broker de
> compte, joignable de partout) — même `push_status`, donc tout le parsing des
> sections 6 à 9 s'y applique tel quel.

---

## 1. Prérequis sur l'imprimante

L'API locale Bambu Lab est verrouillée derrière deux modes que l'utilisateur doit activer **sur l'écran de l'imprimante** avant toute connexion :

| Étape | Modèle | Chemin de l'interface |
|-------|--------|-----------------------|
| 1 | X1 / X1C / X1E | Settings → LAN Only Mode → activer |
| 1 | P1P / P1S | Settings → WLAN → LAN Only Mode → Yes |
| 1 | A1 / A1 Mini | Settings → LAN Only Mode → activer |
| 1 | P2S / H2x | Settings → LAN Only Mode → activer |
| 2 | Tous | Developer Mode → activer (accepter l'avertissement de risque) |

Une fois Developer Mode activé, l'imprimante affiche son **IP**, son **Serial Number** et son **Access Code** (= mot de passe MQTT).

---

## 2. Paramètres de connexion MQTT

| Paramètre | Valeur |
|-----------|--------|
| **Host** | IP de l'imprimante (ex. `192.168.1.42`) |
| **Port** | `8883` |
| **TLS** | Oui — TLS sur TCP, certificat auto-signé de l'imprimante |
| **Vérification certificat** | Désactivée (`rejectUnauthorized: false`) |
| **Username** | `bblp` (fixe, toujours identique) |
| **Password** | Access Code affiché sur l'écran de l'imprimante (ex. `12345678`) |
| **Client ID** | Chaîne quelconque, ex. `studio_${Date.now()}` |
| **keepAlive** | `20` secondes |
| **Clean session** | `true` |
| **Protocole** | MQTT 3.1.1 |

```js
// Exemple Node.js avec mqtt.js
const mqtt = require('mqtt');

const client = mqtt.connect({
  host: '192.168.1.42',
  port: 8883,
  protocol: 'mqtts',
  rejectUnauthorized: false,
  username: 'bblp',
  password: '12345678',   // Access Code
  clientId: `studio_${Date.now()}`,
  keepalive: 20,
  clean: true,
});
```

---

## 3. Structure des topics MQTT

| Direction | Topic | Description |
|-----------|-------|-------------|
| **Subscribe** | `device/{serialNumber}/report` | Toutes les données poussées par l'imprimante |
| **Publish** | `device/{serialNumber}/request` | Commandes envoyées à l'imprimante |

`{serialNumber}` est le numéro de série de l'imprimante (ex. `00M09A123456789`).

---

## 4. Séquence d'initialisation

Après connexion MQTT réussie, exécuter dans cet ordre :

### Étape 1 — Subscribe au topic report

```js
client.subscribe(`device/${serialNumber}/report`, { qos: 1 });
```

### Étape 2 — get_version (info burst)

```json
{
  "info": {
    "sequence_id": "0",
    "command": "get_version"
  }
}
```

Topic : `device/{serialNumber}/request`

### Étape 3 — pushall (état complet)

```json
{
  "pushing": {
    "sequence_id": "0",
    "command": "pushall"
  }
}
```

Topic : `device/{serialNumber}/request`

L'imprimante répond avec un message `print` complet contenant tout l'état (températures, AMS, progression, fichier en cours, etc.).

### Étape 4 — Refresh périodique (optionnel)

Après `pushall`, l'imprimante envoie des mises à jour **partielles** en temps réel. Si une mise à jour partielle arrive sans champ AMS alors qu'un champ `vt_tray` est présent, relancer un `pushall` pour récupérer l'état AMS complet :

```json
{
  "pushing": {
    "sequence_id": "42",
    "command": "pushall",
    "version": 1,
    "push_target": 1
  }
}
```

**Règle pratique** : programmer un timer de 5 secondes après chaque message reçu. Si aucun nouveau message n'arrive pendant 5 s, envoyer un `pushall`.

---

## 5. Commandes de contrôle (publish)

### 5.1 Pause impression

```json
{
  "print": {
    "sequence_id": "1",
    "command": "pause"
  }
}
```

### 5.2 Reprendre impression

```json
{
  "print": {
    "sequence_id": "2",
    "command": "resume"
  }
}
```

### 5.3 Stopper/annuler impression

```json
{
  "print": {
    "sequence_id": "3",
    "command": "stop"
  }
}
```

### 5.4 Modifier le filament AMS (ams_filament_setting)

Envoyé après lecture d'un tag NFC pour enregistrer la couleur et le type de filament dans un slot AMS ou dans la bobine externe.

```json
{
  "print": {
    "sequence_id": "10",
    "command": "ams_filament_setting",
    "ams_id": 0,
    "tray_id": 2,
    "slot_id": 2,
    "tray_color": "FF0000FF",
    "nozzle_temp_min": 190,
    "nozzle_temp_max": 220,
    "tray_type": "PLA",
    "tray_info_idx": "GFA00"
  }
}
```

| Champ | Type | Description |
|-------|------|-------------|
| `ams_id` | int | ID du module AMS (0-based). `255` = bobine externe |
| `tray_id` | int | ID du slot dans l'AMS (0-based). `254` = bobine externe |
| `slot_id` | int | Même que `tray_id`. `0` pour la bobine externe |
| `tray_color` | string | Couleur RRGGBBAA en hexadécimal majuscule (ex. `"FF0000FF"`) |
| `nozzle_temp_min` | int | Température minimale buse (°C) |
| `nozzle_temp_max` | int | Température maximale buse (°C) |
| `tray_type` | string | Type de filament Bambu (ex. `"PLA"`, `"PETG"`, `"ABS"`, `"PLA-CF"`) |
| `tray_info_idx` | string | Identifiant du profil : Bambu ou générique (`"GF…"`, ex. `"GFA00"`), ou profil personnel (`"P"` + 7 hexadécimaux) |

**Profil personnel** : la machine accepte l'identifiant d'un profil créé dans Bambu Studio et le garde tel quel, sans connaître son nom ; Bambu Studio y reconnaît le profil (vérifié sur une X1C en LAN). Le nom est dans les fichiers de Bambu Studio, `<données d'application>/BambuStudio/user/<compte>/filament/base/*.json` (`filament_id`, `name`, `filament_vendor`, `filament_type`, `nozzle_temperature_range_low` / `_high`), un fichier par modèle et par buse. `services/bambuStudioProfiles.js` les lit, la feuille « Modifier le filament » les range sous leur marque (`filament_vendor`, sans tenir compte des majuscules), avec les autres. Un profil bâti sur un profil Bambu n'a pas d'identifiant à lui : il n'est pas listé.

**Profils de Bambu Studio** : la même feuille propose la liste de Bambu Studio lui-même, et non la liste des matières TigerTag : d'abord les marques (Bambu Lab, Generic, Polymaker, eSUN…), puis les filaments de la marque ouverte ; une recherche faite depuis les marques porte sur toutes. Elle est gérée dans le Manager (Printer profiles) et publiée sur GitHub (TigerTag-RFID-Guide, `database/printer_profiles/`) ; `renderer/printers/profiles.js` garde la dernière copie reçue, `assets/db/tigertag/printer_profiles/bambu_lab.json` sert hors ligne. `scripts/bambu-filament-profiles.mjs` liste ce que Bambu Studio a de plus ou de différent. `tray_type` d'un support PLA ou PA : `"PLA-S"`, `"PA-S"`, comme l'envoie Bambu Studio.

**Bobine externe** :
```json
{
  "print": {
    "sequence_id": "11",
    "command": "ams_filament_setting",
    "ams_id": 255,
    "tray_id": 254,
    "slot_id": 0,
    "tray_color": "00FF00FF",
    "nozzle_temp_min": 200,
    "nozzle_temp_max": 240,
    "tray_type": "PETG",
    "tray_info_idx": "GFB00"
  }
}
```

### 5.5 Gestion du sequence_id

Compteur entier incrémenté à chaque publish, réinitialisé à `0` quand il atteint `4086` :

```js
let seqId = 0;
function nextSeqId() {
  if (seqId >= 4086) seqId = 0;
  return String(seqId++);
}
```

### 5.6 Contrôle machine temps réel (lumière, axes, ventilo, température, vitesse)

> ⚠️ **Source : OpenBambuAPI (communauté), pas l'app Flutter.** Contrairement aux
> commandes §5.1-5.5, ces payloads sont issus de la rétro-ingénierie communautaire
> (OpenBambuAPI / pybambu / ha-bambulab). Ils fonctionnent sur la plupart des
> modèles mais le comportement peut varier (ex. la **A1** n'a pas de `chamber_light`
> mais une lumière de tête). **À valider par modèle sur du vrai matériel.**

Tout passe par le topic `device/{serialNumber}/request`. Les déplacements,
température, ventilo et home utilisent la commande générique `gcode_line`.

**Lumière** (topic racine `system`, pas `print`) :
```json
{ "system": { "sequence_id": "N", "command": "ledctrl",
  "led_node": "chamber_light", "led_mode": "on",
  "led_on_time": 500, "led_off_time": 500, "loop_times": 0, "interval_time": 0 } }
```
`led_node` = `chamber_light` (X1C/P1S) ou `work_light` (lumière de tête A1).
`led_node` = aussi `chamber_light2` (second ruban des H2 / X2D : le bouton envoie les deux, §16.7). `led_mode` = `on` | `off` (`flashing` également supporté). L'état réel revient en
push dans `print.lights_report` = `[{ "node": "chamber_light", "mode": "on" }]`.

**Jog d'un axe** (mouvement relatif encadré par G91/G90 pour ne pas laisser
l'imprimante en relatif) :
```json
{ "print": { "sequence_id": "N", "command": "gcode_line",
  "param": "G91\nG1 Z10 F900\nG90\n" } }
```
Vitesses conseillées : `F3000` pour X/Y, `F900` pour Z.

**Home** : `G28` (tout), `G28 X Y` (XY), `G28 Z` (Z).
```json
{ "print": { "sequence_id": "N", "command": "gcode_line", "param": "G28\n" } }
```

**Désactiver les moteurs** : `M84` (ou `M18`).

**Ventilos** : `P1` = ventilo de couche (pièce), `P2` = ventilo **auxiliaire** « assist »
(big fan), `P3` = ventilo de **caisson** « case » (modèles fermés : X1C, etc.), `S` sur 0-255.
```json
{ "print": { "sequence_id": "N", "command": "gcode_line", "param": "M106 P1 S255\n" } }
{ "print": { "sequence_id": "N", "command": "gcode_line", "param": "M106 P2 S255\n" } }
{ "print": { "sequence_id": "N", "command": "gcode_line", "param": "M106 P3 S255\n" } }
```
Le push renvoie la vitesse **réelle** (pas la consigne) : `print.cooling_fan_speed` (P1),
`print.big_fan1_speed` (P2) et `print.big_fan2_speed` (P3, caisson), en paliers **0-15**
→ % = `round(v/15*100)`. Comme c'est
la vitesse réelle (qui rampe/fluctue) et qu'il n'existe pas de champ « consigne », l'UI
n'accepte une valeur que lorsqu'elle **se répète deux relevés de suite** (stable) — ça
filtre les valeurs transitoires de la rampe tout en captant un changement fait sur
l'imprimante. Une commande UI fixe la valeur immédiatement (optimiste).

**Consigne de température** : buse `M104 S{°C}`, plateau `M140 S{°C}`.
```json
{ "print": { "sequence_id": "N", "command": "gcode_line", "param": "M104 S220\n" } }
```

**Niveau de vitesse d'impression** (n'agit que pendant une impression) :
```json
{ "print": { "sequence_id": "N", "command": "print_speed", "param": "2" } }
```
`param` = `1` (Silencieux) | `2` (Standard) | `3` (Sport) | `4` (Extrême).
L'état revient en push dans `print.spd_lvl`.

---

### 5.7 Sauter des objets (skip_objects, LAN seulement)

Pendant une impression de **2 objets ou plus** sur le même plateau, on peut en annuler un seul.
```json
{ "print": { "sequence_id": "N", "command": "skip_objects", "obj_list": [1204, 1206] } }
```
`obj_list` = les `identify_id` des objets à sauter (entiers). Irréversible : un objet sauté ne
reprend pas. L'imprimante rapporte les objets déjà sautés dans le push `print.s_obj` (liste
d'entiers, cumulative pour l'impression en cours) : c'est **la seule confirmation**, Studio
n'affiche « sauté » qu'après l'avoir lue.

Où trouver les objets : dans le `.3mf` téléchargé en FTPS pour la miniature (§11) —
- `Metadata/slice_info.config` : un `<object identify_id="…" name="…" skipped="true|false"/>` par
  objet du `<plate>` (Studio ignore les objets déjà `skipped="true"`, borne à 100 objets et 80
  caractères de nom) ;
- `Metadata/pick_N.png` : le plateau où chaque objet est peint d'une couleur unie, `id = B<<16 |
  G<<8 | R`. Un clic sur l'image lit le pixel (les pixels semi-transparents sont ignorés) et
  retrouve l'objet ; sans objet reconnu sur l'image, la fenêtre n'affiche que la liste.

Conditions d'affichage (`bambuSkipState`) : imprimante **LAN** connectée (le mode cloud n'affiche
rien), impression en cours ou en pause, au moins 2 objets, `.3mf` du plateau courant lu.

⚠ Sur firmware récent, la commande peut être ignorée tant que le **mode développeur LAN** est
désactivé. Studio ne sait pas le détecter : il attend 8 s l'écho `s_obj`, sinon affiche que
l'imprimante n'a pas confirmé et rappelle ce mode.

---

## 6. Format des messages PUSH (report)

Tous les messages reçus sur `device/{serialNumber}/report` sont du JSON. La racine contient généralement une clé `print` avec les données d'état.

### 6.1 Structure générale

```json
{
  "print": {
    "command": "push_status",
    "sequence_id": "0",
    "msg": 0,
    "gcode_state": "RUNNING",
    "mc_percent": 45,
    "mc_print_stage": 2,
    "mc_remaining_time": 32,
    "remaining_time": 32,
    "layer_num": 120,
    "total_layer_num": 300,
    "subtask_name": "my_print.gcode",
    "gcode_file": "/sdcard/cache/my_print.3mf",
    "nozzle_temper": 220.5,
    "nozzle_target_temper": 220,
    "bed_temper": 60.2,
    "bed_target_temper": 60,
    "chamber_temper": 35.0,
    "ams": {
      "ams": [
        {
          "id": "0",
          "tray": [
            {
              "id": "0",
              "tray_color": "FF0000FF",
              "tray_type": "PLA",
              "is_active": true,
              "state": 11
            }
          ]
        }
      ],
      "ams_exist_bits": "1",
      "version": 3
    },
    "vt_tray": {
      "id": "254",
      "tray_color": "00FF00FF",
      "tray_type": "PETG",
      "is_active": false
    },
    "ipcam": {
      "rtsp_url": "rtsps://bblp:password@192.168.1.42:322/streaming/live/1",
      "file_name": "my_print"
    },
    "device": {
      "extruder": {
        "state": 16,
        "info": [
          {
            "id": 0,
            "temp": 14417376
          }
        ]
      },
      "bed": {
        "info": {
          "temp": 3932220
        }
      },
      "ctc": {
        "info": {
          "temp": 2293760
        }
      }
    }
  }
}
```

### 6.2 Table des champs `print`

| Champ | Type | Description |
|-------|------|-------------|
| `gcode_state` | string | État principal (voir §7) |
| `print_type` | string | Alternative à `gcode_state` (anciens firmwares) |
| `state` | string | Alternative à `gcode_state` |
| `status` | string | Alternative à `gcode_state` |
| `mc_percent` | int/string | Progression 0–100 (%) |
| `mc_print_stage` | int | Étape interne. `0` = pas d'impression en cours |
| `mc_remaining_time` | int | Temps restant en **MINUTES** (alias de `remaining_time`). Vérifié sur matériel réel : une impression à 32 min restantes envoie `32`, pas `1920`. Cette ligne annonçait des secondes et a produit un « 0m » dans la carte latérale (v2.19.1) — convertir en secondes avant tout formatage |
| `remaining_time` | int | Temps restant en **minutes** (voir ci-dessus) |
| `layer_num` | int | Couche actuelle |
| `total_layer_num` | int | Nombre total de couches |
| `subtask_name` | string | Nom du sous-job / fichier en cours |
| `gcode_file` | string | Chemin du fichier gcode |
| `project_file` | string | Chemin du fichier projet |
| `nozzle_temper` | float | Température buse actuelle (°C) — anciens firmwares |
| `nozzle_target_temper` | float | Température buse cible (°C) — anciens firmwares |
| `bed_temper` | float | Température plateau actuelle (°C) — anciens firmwares |
| `bed_target_temper` | float | Température plateau cible (°C) — anciens firmwares |
| `chamber_temper` | float | Température enceinte actuelle (°C) — anciens firmwares |
| `ams` | object | Données AMS complètes (voir §8) |
| `vt_tray` | object | Bobine externe (anciens firmwares) |
| `vir_slot` | array | Bobine externe (nouveaux firmwares, 1er élément) |
| `ams_exist_bits` | string | Bits indiquant les modules AMS présents |
| `ipcam` | object | Informations caméra (voir §10) |
| `device` | object | Températures packed 32-bit nouveaux firmwares (voir §9.2) |
| `upgrade_state` | object | État de mise à jour firmware |
| `fun` | int | Bitmask de capacités firmware. Bit `0x20000000` = `MQTT_SIGNATURE_REQUIRED` — les messages publiés doivent être signés (firmwares récents). Ignorer les autres bits pour l'instant. |

---

## 7. États d'impression (`gcode_state`)

Logique de priorité : `gcode_state` > `print_type` > `state` > `status` > `upgrade_state.status`

| Valeur (minuscules normalisées) | Signification |
|---------------------------------|---------------|
| `running` | Impression en cours |
| `printing` | Impression en cours (alias) |
| `prepare` | Préparation (chauffage, leveling) |
| `preparing` | Préparation (alias) |
| `heating` | Chauffage en cours |
| `busy` | Occupé (générique) |
| `pause` | Pause manuelle |
| `paused` | Pause (alias) |
| `idle` | Aucune impression |
| `finish` | Impression terminée avec succès |
| `finished` | Terminée (alias) |
| `failed` | Échec de l'impression |
| `failure` | Échec (alias) |
| `error` | Erreur |
| `slicing` | Découpage en cours (rare, cloud) |
| `init` | Initialisation imprimante |
| `offline` | Hors-ligne |

**Règle spéciale** : si `gcode_state` == `failed`/`failure`/`error` ET qu'un autre champ (`print_type`, `state`, `status`) vaut `idle`, retourner `idle` (le firmware laisse parfois `gcode_state=FAILED` après un print qui s'est bien terminé ensuite).

**Spinner UI** : afficher un indicateur de progression pour `printing`, `prepare`, `preparing`, `busy`, `heating`.

---

## 8. Structure AMS et filaments

### 8.1 JSON complet AMS

```json
{
  "ams": {
    "ams": [
      {
        "id": "0",
        "humidity": "3",
        "temp": "28.0",
        "tray": [
          {
            "id": "0",
            "tray_color": "FF0000FF",
            "tray_type": "PLA",
            "tray_sub_brands": "",
            "tray_weight": "1000",
            "tray_diameter": "1.75",
            "tray_temp": "190",
            "tray_time": "8",
            "bed_temp_type": "1",
            "bed_temp": "60",
            "nozzle_temp_max": "220",
            "nozzle_temp_min": "190",
            "is_active": true,
            "state": 11
          },
          {
            "id": "1",
            "tray_color": "FFFFFFFF",
            "tray_type": "PLA",
            "is_active": false,
            "state": 0
          },
          {
            "id": "2",
            "tray_color": "00000000",
            "tray_type": "",
            "is_active": false,
            "state": 0
          },
          {
            "id": "3",
            "tray_color": "0000FFFF",
            "tray_type": "PETG",
            "is_active": false,
            "state": 2
          }
        ]
      }
    ],
    "ams_exist_bits": "1",
    "tray_exist_bits": "15",
    "tray_is_bbl_bits": "15",
    "tray_read_done_bits": "15",
    "tray_reading_bits": "0",
    "version": 3,
    "insert_flag": true,
    "power_on_flag": false
  }
}
```

### 8.2 Table des champs d'un slot AMS (`tray`)

| Champ | Type | Description |
|-------|------|-------------|
| `id` | string/int | Index du slot dans ce module (0-based) |
| `tray_color` | string | Couleur RRGGBBAA hex (ex. `"FF0000FF"`) |
| `tray_type` | string | Type de filament (`"PLA"`, `"PETG"`, `"ABS"`, etc.) |
| `tray_info_idx` | string | Identifiant du profil (voir §5.4) |
| `tray_sub_brands` | string | Sous-marque |
| `is_active` | bool | `true` si ce slot est actif/en cours d'utilisation |
| `state` | int | `11` = actif/en cours, `0` = inactif, `2` = chargé non actif |
| `nozzle_temp_min` | string/int | Temp. buse min recommandée (°C) |
| `nozzle_temp_max` | string/int | Temp. buse max recommandée (°C) |
| `bed_temp` | string/int | Temp. plateau recommandée (°C) |
| `cols[]` | string[] | Couleurs multiples pour filaments dégradés/multicolore |
| `ctype` | int | Type de couleur : `0` = uni, non-zero = dégradé/spécial |
| `tray_temp` | string/int | Température de séchage recommandée (°C) |
| `tray_time` | string/int | Durée de séchage recommandée (h) |

**Détection tray vide** : un tray vide n'envoie que `{"id":"X"}` ou `{"id":"X","state":Y}`. Tout champ supplémentaire au-delà de `id`/`state` indique des données filament. Ne pas utiliser `tray_type == ""` comme critère vide.

### 8.3 Identification du type d'AMS (via `get_version`)

Le type d'AMS est déterminé depuis le message `info` (commande `get_version`), pas depuis le payload `print`. Dans le tableau `module[]` de la réponse, le préfixe du champ `name` identifie le type :

| Préfixe `name` | Type | Slots |
|----------------|------|-------|
| `ams/0`, `ams/1`… | AMS standard | **4 slots** |
| `ams_f1/0`… | AMS Lite | **4 slots** |
| `n3f/0`… | AMS 2 Pro | **4 slots** |
| `n3s/0`… | **AMS HT** | **1 slot** |

**AMS HT — comportement spécial** :
- **`ams[].id` vaut `128` (0x80), pas la position dans le tableau.** Mesuré sur un
  X1C portant deux AMS v1 + un AMS HT : `ams.ams[]` contient les id `"0"`, `"1"`,
  `"128"` (l'AMS HT se reconnaît aussi à `info: "2004"`, contre `"1001"` pour un
  AMS v1). C'est cet id qui doit être envoyé comme `ams_id` dans
  `ams_filament_setting` (§5.4) — indexer le tableau par position écrit dans un
  `ams_id: 2` qui n'existe pas. `ams_exist_bits` est un champ de bits hexadécimal
  où l'AMS HT occupe un bit haut (`"13"` = bits 0, 1 et 4 pour ce même X1C).
  Pour deux AMS HT, l'usage communautaire donne `128` puis `129` — non vérifié.
- Un seul slot (id `0`) par unité AMS HT
- `tray_now` ≥ `128` (0x80) → AMS HT actif, tray index = 0 (la formule standard `ams_index = tray_now >> 2` ne s'applique **pas**)
- `ams[].humidity_raw` : humidité réelle en % (vs `humidity` qui est une note 1–5)
- `ams[].dry_time` : temps de séchage restant en minutes
- Supporte la commande `ams_filament_drying`

### 8.4 Champs AMS supplémentaires (AMS 2 Pro / AMS HT)

| Champ | Type | Description |
|-------|------|-------------|
| `humidity_raw` | int | Humidité réelle en % (AMS 2 Pro, AMS HT, et AMS standard sur une X1C) |
| `dry_time` | int | Temps de séchage restant (minutes) |
| `dry_setting.dry_temperature` | int | Température de séchage active (°C) |
| `dry_setting.dry_duration` | int | Durée de séchage active (h) |
| `dry_setting.dry_filament` | string | Type de filament à sécher |

**Commande de séchage** :
```json
{
  "ams_filament_drying": {
    "ams_id": 0,
    "temp": 55,
    "cooling_temp": 35,
    "duration": 8,
    "humidity": 3,
    "mode": 0,
    "rotate_tray": true
  }
}
```

### 8.3 Parsing de la couleur

Format : `RRGGBBAA` (8 hex chars) ou `RRGGBB` (6 hex chars).

```js
function parseFilamentColor(hex) {
  const h = hex.replace('#', '').toUpperCase();
  if (h.length === 8) {
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = parseInt(h.slice(6, 8), 16);
    return { r, g, b, a };
  }
  if (h.length === 6) {
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return { r, g, b, a: 255 };
  }
  return null;
}
```

### 8.4 Bobine externe

Deux formats selon firmware :

| Clé | Firmware | Valeur |
|-----|----------|--------|
| `vt_tray` | Anciens firmwares | Object direct |
| `vir_slot` | Nouveaux firmwares | Array, lire `[0]` |

Les deux peuvent être à la racine du `print` block ou directement dans le payload.

```js
function extractExternalTray(printBlock) {
  if (printBlock?.vt_tray && typeof printBlock.vt_tray === 'object') {
    return printBlock.vt_tray;
  }
  if (Array.isArray(printBlock?.vir_slot) && printBlock.vir_slot.length > 0) {
    return printBlock.vir_slot[0];
  }
  return null;
}
```

### 8.5 Slot actif

Un slot est considéré actif si : `tray.is_active === true` **OU** `tray.state === 11`.

---

## 9. Températures

### 9.1 Anciens firmwares (champs directs dans `print`)

| Champ | Température |
|-------|-------------|
| `nozzle_temper` | Buse actuelle (°C, float) |
| `nozzle_target_temper` | Buse cible (°C) |
| `bed_temper` | Plateau actuel (°C, float) |
| `bed_target_temper` | Plateau cible (°C) |
| `chamber_temper` | Enceinte actuelle (°C, float) |

### 9.2 Nouveaux firmwares (packed 32-bit dans `print.device`)

Les firmwares récents encodent température actuelle + cible dans un entier 32 bits.

**Format packed** : `temp = current | (target << 16)` (little-endian 16 bits chaque)

```js
function decodePackedTemp32(raw) {
  const v = typeof raw === 'number' ? raw : parseInt(raw);
  if (isNaN(v)) return { current: null, target: null };
  const current = v & 0xFFFF;
  const target = (v >> 16) & 0xFFFF;
  return { current, target };
}
```

**Structure `device`** :

```json
{
  "device": {
    "extruder": {
      "state": 16,
      "info": [
        { "id": 0, "temp": 14417376 }
      ]
    },
    "bed": {
      "info": { "temp": 3932220 }
    },
    "ctc": {
      "info": { "temp": 2293760 }
    }
  }
}
```

| Clé `device` | Capteur |
|--------------|---------|
| `extruder.info[].temp` | Buse (packed 32-bit, choisir le nozzle actif par `state >> 4 & 0xF`) |
| `bed.info.temp` | Plateau (packed 32-bit) |
| `ctc.info.temp` | Enceinte/CTC (packed 32-bit) |

**Algorithme complet de lecture des températures** (priorité nouveaux firmwares) :

```js
function parseTemperatures(print) {
  let nozzleCurrent = null, nozzleTarget = null;
  let bedCurrent = null, bedTarget = null;
  let chamberCurrent = null, chamberTarget = null;

  const device = print?.device;

  // 1. Buse — nouveaux firmwares
  const extruder = device?.extruder;
  if (extruder) {
    const state = typeof extruder.state === 'number' ? extruder.state : null;
    const activeNozzleIndex = state !== null ? (state >> 4) & 0xF : null;
    const info = extruder.info;
    if (Array.isArray(info)) {
      let activeNozzle = info.find(e => e?.id === activeNozzleIndex) ?? info[0];
      if (activeNozzle?.temp != null) {
        const p = decodePackedTemp32(activeNozzle.temp);
        nozzleCurrent = p.current;
        nozzleTarget = p.target;
      }
    }
  }
  // Fallback
  if (nozzleCurrent == null && print.nozzle_temper != null)
    nozzleCurrent = Math.round(print.nozzle_temper);
  if (nozzleTarget == null && print.nozzle_target_temper != null)
    nozzleTarget = Math.round(print.nozzle_target_temper);

  // 2. Plateau — nouveaux firmwares
  const bed = device?.bed;
  if (bed?.info?.temp != null) {
    const p = decodePackedTemp32(bed.info.temp);
    bedCurrent = p.current; bedTarget = p.target;
  }
  // Fallback
  if (bedCurrent == null && print.bed_temper != null)
    bedCurrent = Math.round(print.bed_temper);
  if (bedTarget == null && print.bed_target_temper != null)
    bedTarget = Math.floor(print.bed_target_temper);

  // 3. Enceinte — nouveaux firmwares
  const ctc = device?.ctc;
  if (ctc?.info?.temp != null) {
    const p = decodePackedTemp32(ctc.info.temp);
    chamberCurrent = p.current; chamberTarget = p.target;
  }
  // Fallback
  if (chamberCurrent == null && print.chamber_temper != null)
    chamberCurrent = Math.round(print.chamber_temper);

  return { nozzleCurrent, nozzleTarget, bedCurrent, bedTarget, chamberCurrent, chamberTarget };
}
```

---

## 10. Caméra

Bambu Lab utilise **deux protocoles différents** selon la famille de modèle.

### 10.1 Détermination du protocole par modèle

| Famille (model IDs) | Protocole |
|---------------------|-----------|
| `1` (A1 Mini), `2` (A1), `3` (P1S), `4` (P1P) | **JPEG TCP** (port 6000) |
| `5` (X1C), `6` (X1E), `7` (H2S), `8` (H2D), `9` (H2D Pro), `10` (P2S), `11` (H2C), `12` (X2D) | **RTSP** (port 322) |
| Modèle inconnu | Fallback : lire `print.ipcam.rtsp_url` (RTSP si non vide et non `"disable"`) |

### 10.2 Flux RTSP (X1, P2S, H2x, X2D)

**URL toujours reconstruite localement** à partir des credentials — ne jamais utiliser directement `print.ipcam.rtsp_url` (l'IP auto-rapportée peut être incorrecte sur certains réseaux) :

```
rtsps://bblp:{accessCode}@{ip}:322/streaming/live/1
```

```js
function buildRtspUrl(ip, accessCode) {
  const pass = encodeURIComponent(accessCode);
  return `rtsps://bblp:${pass}@${ip}:322/streaming/live/1`;
}
```

Si `print.ipcam.rtsp_url == "disable"` → caméra LAN désactivée par l'utilisateur sur cette session, ne pas afficher ni tenter de connecter.

**Implémentation Electron/Node.js** : Chromium ne peut pas jouer `rtsps://` nativement. Le main process spawn un processus `ffmpeg` qui tire le flux RTSP et émet des frames JPEG sur stdout, transmises au renderer via IPC (`bambulab:cam-frame`). Même canal IPC que le flux JPEG TCP — le renderer n'a pas besoin de distinguer les deux protocoles.

```js
const proc = spawn(ffmpegBin, [
  '-loglevel', 'quiet',
  '-rtsp_transport', 'tcp',
  '-i', rtspUrl,
  '-vf', 'fps=5',
  '-f', 'image2pipe',
  '-vcodec', 'mjpeg',
  '-qscale:v', '4',
  'pipe:1',
], { stdio: ['ignore', 'pipe', 'ignore'] });
// Parser les frames JPEG (SOI=FF D8 … EOI=FF D9) depuis proc.stdout
```

**Fallback** : si `ffmpeg` n'est pas disponible, afficher l'URL et un bouton "Copier" / "Ouvrir dans lecteur".

### 10.3 Flux JPEG TCP (A1, A1 Mini, P1P, P1S)

**Port** : `6000` (TLS, certificat auto-signé ignoré)

**Protocole** :
1. Ouvrir `SecureSocket` vers `{ip}:6000` (`rejectUnauthorized: false`)
2. Envoyer le paquet d'authentification (80 octets) immédiatement après connexion
3. Lire en boucle des frames JPEG encapsulées

**Paquet d'authentification** (80 octets) :

```
Bytes  0-15  : Header (16 octets)
  [0-3]   = 0x40000000   (uint32 LE)
  [4-7]   = 0x00003000   (uint32 LE)
  [8-11]  = 0x00000000   (uint32 LE)
  [12-15] = 0x00000000   (uint32 LE)
Bytes 16-47 : Username (32 octets, UTF-8 zero-padded) — "bblp"
Bytes 48-79 : Password (32 octets, UTF-8 zero-padded) — Access Code
```

```js
function buildBambuVideoAuthPacket(username, password) {
  const buf = Buffer.alloc(80, 0);
  buf.writeUInt32LE(0x40, 0);
  buf.writeUInt32LE(0x3000, 4);
  buf.writeUInt32LE(0, 8);
  buf.writeUInt32LE(0, 12);
  const userBytes = Buffer.from(username, 'utf8').slice(0, 32);
  const passBytes = Buffer.from(password, 'utf8').slice(0, 32);
  userBytes.copy(buf, 16);
  passBytes.copy(buf, 48);
  return buf;
}
```

**Format d'une frame** :

```
Bytes  0-3  : payloadSize (uint32 LE) — taille du JPEG suivant
Bytes  4-15 : 12 octets inconnus (padding/header)
Bytes 16-N  : données JPEG brutes (SOI=0xFF 0xD8, EOI=0xFF 0xD9)
```

```js
async function readJpegFrame(socket) {
  const header = await readExactly(socket, 16);
  const payloadSize = header.readUInt32LE(0);
  if (payloadSize <= 0 || payloadSize > 8 * 1024 * 1024) return null; // frame invalide

  const payload = await readExactly(socket, payloadSize);

  // Vérifier signature JPEG
  const isJpeg = payload[0] === 0xFF && payload[1] === 0xD8 &&
                 payload[payload.length - 2] === 0xFF && payload[payload.length - 1] === 0xD9;
  if (!isJpeg) return null; // ignorer, lire la suivante

  return payload; // Buffer JPEG complet, affichable directement
}
```

---

## 11. Miniature d'impression (FTPS)

La miniature de l'impression en cours est extraite via **FTPS implicite** depuis le fichier `.3mf` stocké sur l'imprimante.

### 11.1 Paramètres FTPS

| Paramètre | Valeur |
|-----------|--------|
| **Host** | IP de l'imprimante |
| **Port** | `990` (FTPS implicite — TLS dès la connexion) |
| **Username** | `bblp` |
| **Password** | Access Code |
| **TLS** | Oui, certificat auto-signé ignoré |
| **Mode données** | PASV (passif) |
| **Type transfert** | Binaire (`TYPE I`) |
| **Protection canal données** | `PBSZ 0` + `PROT P` |

### 11.2 Séquence FTPS

```
→ Connexion TLS sur port 990
← 220 Welcome
→ USER bblp
← 331 Password required
→ PASS {accessCode}
← 230 Logged in
→ TYPE I
← 200 OK
→ PBSZ 0
← 200 OK
→ PROT P
← 200 OK
→ PASV
← 227 Entering Passive Mode (h1,h2,h3,h4,p1,p2)
→ NLST /model        (print en cours ; sinon /cache puis /)
← 150 Opening transfer
← [liste des fichiers]
← 226 Transfer complete
→ PASV
→ RETR /model/{filename}.3mf
← 150 Opening transfer
← [données binaires .3mf]
← 226 Transfer complete
→ QUIT
```

Port données passif : `(p1 * 256) + p2` extrait de la réponse PASV.

### 11.3 Extraction de la miniature depuis le `.3mf`

Un fichier `.3mf` est un **ZIP**. La miniature est un PNG dans le dossier `metadata/` :

```
metadata/plate_1.png   (plateau 1)
metadata/plate_2.png   (plateau 2)
metadata/plate_N.png   (plateau N)
```

**Algorithme de sélection** :
1. Récupérer `plateIndex` depuis `print.plate_idx` / `print.plate_index` / `print.cur_plate`
2. Tenter `metadata/plate_{plateIndex}.png` puis `metadata/plate_{plateIndex+1}.png`
3. Si pas trouvé, prendre le premier fichier `metadata/plate_*.png` disponible

**Correspondance fichier .3mf** (approche validée par [bambuddy](https://github.com/maziggy/bambuddy), impl. multi-modèles éprouvée) :
- ⚠️ **Le `.3mf` du print EN COURS vit dans `/model/`** (le slice envoyé à l'impression y est copié). `/cache/` contient les jobs plus anciens, la racine `/` les uploads slicer (A1/P1), `/data` + `/data/Metadata` selon le firmware/modèle. Tenter d'abord un **hit direct par nom exact**, chaque variante de nom × chaque dossier (`/model` en premier).
- **Variantes de nom** : le firmware rapporte `gcode_file`/`subtask_name` de façon incohérente (stem nu, `.3mf`, ou `.gcode.3mf`) et Bambu Studio remplace les espaces par des underscores. Générer donc `{stem}.gcode.3mf`, `{stem}.3mf` **+ leurs variantes espaces→`_`** avant tout scan.
- **Fallback fuzzy** seulement si le hit direct échoue : lister les dossiers candidats, comparer le basename sans extension **en normalisant espaces↔underscores**.
- **Ne JAMAIS prendre un `.3mf` au hasard** si rien ne correspond — une mauvaise miniature (autre modèle) est pire que pas de miniature. Retourner « introuvable ».
- **Edge-case multi-plateaux (bambuddy #1204)** : sur des plateaux consécutifs d'un même modèle, `subtask_name` peut traîner et pointer vers le `.3mf` du plateau précédent encore résident. Pour être infaillible, vérifier après download que le plateau embarqué (`slice_info` dans le `.3mf`) == `plate_idx` parsé du `gcode_file`, et re-télécharger avec le suffixe de plateau corrigé sinon. *(Non implémenté ici : on se contente d'extraire `plate_{plate_idx}.png` du `.3mf` trouvé — suffisant pour une miniature ; à ajouter si un cas réel de mauvais plateau apparaît.)*
- **Planned grams (`plateFilaments`, print consumption)**: `used_g` / `type` / `color` of each `<filament>` of the plate in `slice_info.config`, from the same download. Only when the file has the job's exact name and its plate is the printed one (`plate_idx`, else the number in `gcode_file`; unknown: only a single-plate file). `_bblForgetPlate` drops them, with `skipPlate`, as soon as a new job starts or `subtask_name` changes: a failed read means "unknown", never the last print's grams.

```js
const DIRS = ['/model', '/cache', '', '/data', '/data/Metadata'];

function candidateNames(fileHint) {          // ex. "Bag Clip by squinn.gcode.3mf"
  const base = basename(fileHint);
  const stem = base.replace(/\.gcode\.3mf$/i, '').replace(/\.gcode$/i, '').replace(/\.3mf$/i, '');
  const n = [];
  if (/\.3mf$/i.test(base)) n.push(base);
  if (stem) { n.push(`${stem}.gcode.3mf`); n.push(`${stem}.3mf`); }
  for (const x of n.slice()) if (x.includes(' ')) n.push(x.replace(/ /g, '_'));
  return [...new Set(n)];
}

async function fetchCurrent3mf(dl, list, fileHint) {
  // 1) Hit direct : chaque variante de nom × chaque dossier (/model d'abord).
  for (const name of candidateNames(fileHint))
    for (const dir of DIRS) {
      const buf = await dl(`${dir}/${name}`).catch(() => null);
      if (buf?.length) return buf;
    }
  // 2) Fallback fuzzy — normalise espaces↔underscores, jamais de fichier arbitraire.
  const norm = s => basenameNoExt(s).toLowerCase().replace(/ /g, '_');
  const target = norm(fileHint);
  const paths = [];
  for (const dir of DIRS)
    for (const f of await list(dir || '/').catch(() => []))
      if (/\.3mf$/i.test(f.name)) paths.push(dir + '/' + f.name);
  const pick = target && paths.find(p => { const f = norm(p); return f === target || f.includes(target) || target.includes(f); });
  return pick ? dl(pick).catch(() => null) : null; // null = introuvable, pas de fallback aveugle
}
```

**Fréquence de rafraîchissement** : ne re-fetcher que si le nom de fichier a changé, ou toutes les 30 secondes minimum.

---

## 12. Découverte réseau (SSDP + TLS scan)

Le scan utilise deux méthodes en parallèle.

### 12.1 SSDP (UPnP multicast)

| Paramètre | Valeur |
|-----------|--------|
| **Adresse multicast** | `239.255.255.250` |
| **Port** | `1900` (UDP) |
| **Search Target** | `urn:bambulab-com:device:3dprinter:1` |

**Requête M-SEARCH** (envoyée 2 fois à 120 ms d'intervalle) :

```
M-SEARCH * HTTP/1.1\r\n
HOST: 239.255.255.250:1900\r\n
MAN: "ssdp:discover"\r\n
MX: 1\r\n
ST: urn:bambulab-com:device:3dprinter:1\r\n
\r\n
\r\n
```

**Fenêtre d'écoute** : 4 secondes.

**Parsing de la réponse SSDP** (headers HTTP-like) :

| Header | Alias | Contenu |
|--------|-------|---------|
| `usn` | — | Serial number (après stripping UUID prefix et `::`) |
| `serial` | — | Serial number (fallback) |
| `devname.bambu.com` | `devname`, `friendlyname` | Nom de l'imprimante |
| `devmodel.bambu.com` | `devmodel`, `model` | Code modèle (ex. `C12`, `N2S`) |
| `devversion.bambu.com` | `devversion`, `firmware` | Version firmware |
| `devconnect.bambu.com` | `devconnect` | Mode connexion |
| `devbind.bambu.com` | `devbind` | État de bind |
| `devseclink.bambu.com` | `devseclink` | Lien sécurité |
| `devsignal.bambu.com` | `devsignal` | Force signal WiFi |
| `location` | — | IP (extraire du header Location URL) |

Normalisation du serial : supprimer tout caractère non alphanumérique.
Stripping USN : retirer le préfixe `uuid:` et tout ce qui suit `::`.

### 12.2 Scan TLS actif

Pour chaque IP à scanner, tenter une connexion TLS sur port `8883` (timeout 260 ms). Si le certificat contient dans son `subject` ou `issuer` le mot `bambu` ou `bbl`, c'est une imprimante Bambu.

Extraire le serial depuis le CN du certificat :
```
Subject: CN=00M09A123456789, O=Bambu Lab
Issuer:  C=CN, O=BBL Technologies Co., Ltd, CN=BBL CA
```

> ⚠️ **Ajout manuel par IP (mono-hôte) — timeout ≥ 4 s, PAS 260 ms.** Le 260 ms ci-dessus est calibré pour le scan de masse d'un `/24` (la plupart des IP sont mortes ; on ne veut pas attendre). Pour l'ajout manuel d'une IP **connue**, c'est l'inverse : le handshake TLS vers le MCU d'une Bambu est lent — mesuré **~1,4 s sur une A1**, davantage à travers un sous-réseau. Un timeout trop court coupe le handshake en plein milieu et l'utilisateur voit `No reply from <ip>` alors que le port 8883 est ouvert et la printer joignable. Handler `bambu:tls-probe` dans `main.js` → `timeout: 4000`.
>
> Le probe mono-hôte **suffit à pré-remplir le formulaire** : `issuer`/`subject` confirme la marque, le **CN = numéro de série complet**, et le préfixe de série (3 car.) résout le modèle (`039` → A1, voir §12.3 / `BBL_SERIAL_PREFIX_TO_ID`). Seul l'Access Code reste à saisir par l'utilisateur (jamais présent dans le certificat).

**Sous-réseaux par défaut scannés** :
- Le sous-réseau de l'interface WiFi active
- `192.168.0.x`
- `192.168.1.x`
- `192.168.40.x`

**Taille des batches** : 24 connexions parallèles.

### 12.3 Déduplication

Clé de déduplication : **serial number** si non vide, sinon **IP**. Deux entrées avec le même serial (trouvées via SSDP et TLS) sont fusionnées en gardant le candidat au score le plus élevé.

### 12.4 Score de qualité

```dart
int qualityScore(candidate) {
  if (printerName?.trim().isNotEmpty)      score += 5;
  if (printerModelName?.trim().isNotEmpty) score += 4;
  if (serialNumber?.trim().isNotEmpty)     score += 5;
  if (firmwareVersion?.trim().isNotEmpty)  score += 1;
  if (connectMode?.trim().isNotEmpty)      score += 1;
  if (bindState?.trim().isNotEmpty)        score += 1;
  if (signal?.trim().isNotEmpty)           score += 1;
  if (source == 'ssdp')                    score += 3;  // SSDP = plus riche
  if (source == 'tls')                     score += 1;  // TLS = identité seule
  // max théorique : 22
}
```

### 12.5 Résolution modèle depuis code ou serial

**Par code modèle SSDP** :

| Code | Modèle ID | Nom |
|------|-----------|-----|
| `N2S` | 2 | A1 |
| `N1` | 1 | A1 Mini |
| `C11` | 4 | P1P |
| `C12` | 3 | P1S |
| `C13` | 6 | X1E |
| `N7` | 10 | P2S |
| `00M` | 5 | X1C |
| `BL-P002` | 5 | X1C (alias) |
| `3DPRINTER-X1` | 5 | X1C (alias) |
| `3DPRINTER-X1-CARBON` | 5 | X1C (alias) |
| `O1D` | 8 | H2D |
| `O1C` | 11 | H2C |
| `O1S` | 7 | H2S |
| `O1E` | 9 | H2D Pro |

**Par préfixe du serial (3 premiers chars)** :

| Préfixe | Modèle ID | Nom |
|---------|-----------|-----|
| `039` | 2 | A1 |
| `030` | 1 | A1 Mini |
| `01S` | 4 | P1P |
| `01P` | 3 | P1S |
| `22E` | 10 | P2S |
| `03W` | 6 | X1E |
| `00M` | 5 | X1C |

---

## 13. Persistance et synchronisation des configurations

La configuration de chaque imprimante est stockée localement (JSON) et optionnellement synchronisée dans Firebase Firestore sous `users/{uid}/printers/bambulab/devices/{printerId}`.

### 13.1 Objet `PrinterConfig`

```json
{
  "id": "1700000000000_5432",
  "printerName": "Mon X1C",
  "broker": "192.168.1.42",
  "serialNumber": "00M09A123456789",
  "password": "12345678",
  "printerModelId": "5",
  "isActive": true,
  "sortIndex": 0,
  "updatedAt": 1700000000000
}
```

| Champ | Type | Description |
|-------|------|-------------|
| `id` | string | ID unique local (timestamp + random) |
| `printerName` | string | Nom affiché |
| `broker` | string | IP de l'imprimante |
| `serialNumber` | string | Numéro de série (utilisé dans les topics MQTT) |
| `password` | string | Access Code |
| `printerModelId` | string | ID du modèle (1–11, voir §12.3) |
| `isActive` | bool | `true` = connexion active |
| `sortIndex` | int | Ordre dans la liste |
| `updatedAt` | int | Timestamp ms (pour merge local/cloud) |

### 13.2 Merge hybride local / Firestore

Règle de résolution de conflit : **le plus récent (`updatedAt`) gagne**.

---

## 14. Gestion des erreurs

| Situation | Action |
|-----------|--------|
| Connexion MQTT timeout (> 10 s) | Afficher état `Disconnected`, ne pas retry automatiquement |
| `client.onDisconnected` | Mettre `isConnected = false`, afficher status |
| Certificat TLS invalide | Ignorer (`rejectUnauthorized: false`), toujours accepter |
| Message MQTT non parsable (JSON invalide) | Logger l'erreur, ignorer le message |
| `gcode_state=FAILED` + autre champ `idle` | Retourner `idle` (règle spéciale §7) |
| `vt_tray` présent sans `ams` dans un message partiel | Envoyer un `pushall` pour récupérer l'état AMS complet |
| FTPS connexion timeout (> 8 s) | Logger, ignorer, réessayer au prochain changement de fichier |
| Thumbnail fetch : frame JPEG invalide (pas 0xFF 0xD8) | Ignorer la frame, continuer la lecture |
| Scan TLS : faux positifs port 8883 | Ne garder que les certs avec `bambu` ou `bbl` dans subject/issuer, ou modèle résolu |
| `pushall` sans réponse | Timer 5 s puis retry `pushall` |

---

## 15. Checklist d'implémentation

### Connexion
- [ ] TLS sur port 8883, `rejectUnauthorized: false`
- [ ] Username fixe `bblp`, password = Access Code
- [ ] Subscribe `device/{serialNumber}/report` (QoS 1)
- [ ] Envoyer `get_version` après connexion
- [ ] Envoyer `pushall` après connexion
- [ ] Timer 5 s de refresh si aucun message reçu

### Parsing des messages
- [ ] Extraire `print` block
- [ ] Parser `gcode_state` avec fallbacks et règle FAILED/idle
- [ ] Parser `mc_percent` (progression 0–100)
- [ ] Parser `mc_print_stage` (`0` = pas d'impression)
- [ ] Parser `layer_num` / `total_layer_num`
- [ ] Parser `remaining_time` ou `mc_remaining_time`
- [ ] Parser `subtask_name` / `gcode_file` / `project_file`
- [ ] Parser `plate_idx` / `plate_index` / `cur_plate`

### Températures
- [ ] Supporter les deux formats (direct et packed 32-bit)
- [ ] Décodage `decodePackedTemp32()` pour device.extruder/bed/ctc
- [ ] Fallback sur `nozzle_temper`, `bed_temper`, `chamber_temper`

### AMS / Filaments
- [ ] Parser `ams.ams[]` (liste de modules)
- [ ] Parser `ams.ams[].tray[]` (slots, couleur, type)
- [ ] Détecter slot actif : `is_active === true` OU `state === 11`
- [ ] Supporter `vt_tray` (anciens firmwares) et `vir_slot[0]` (nouveaux)
- [ ] Décoder couleur RRGGBBAA hex
- [ ] Commande `ams_filament_setting` (AMS et bobine externe)
- [ ] Identifier le type d'AMS via `get_version` module[].name (§8.3) : préfixe `ams/` = 4 slots, `n3s/` = AMS HT (1 slot), `ams_f1/` = AMS Lite, `n3f/` = AMS 2 Pro
- [ ] Générer les labels de slots avec lettre-rangée + indice 1-based (A1–A4, B1–B4…)
- [ ] Détecter `tray_now >= 128` = slot AMS HT actif
- [ ] Parser `humidity_raw` (AMS 2 Pro / HT) en plus de `humidity`
- [ ] Si `ipcam.rtsp_url === "disable"` : ne pas démarrer la caméra

### Caméra
- [ ] Déterminer transport par modèle ID (JPEG TCP vs RTSP, voir Annexe A)
- [ ] RTSP : construire URL `rtsps://bblp:{pass}@{ip}:322/streaming/live/1` (toujours depuis l'IP connue, ignorer `rtsp_url` auto-rapportée)
- [ ] Vérifier `ipcam.rtsp_url !== "disable"` avant de démarrer
- [ ] RTSP Electron : spawner ffmpeg, parser frames JPEG (0xFF 0xD8 … 0xFF 0xD9) depuis stdout
- [ ] JPEG TCP : TLS port 6000, auth packet 80 octets, lire frames
- [ ] Vérifier signature JPEG (0xFF 0xD8 / 0xFF 0xD9)

### Firmware / compatibilité
- [ ] Lire `fun` dans le bloc `print`
- [ ] Si `fun & 0x20000000` (MQTT_SIGNATURE_REQUIRED) : implémenter la signature des messages publiés (réservé)

### Miniature
- [ ] FTPS implicite port 990, TLS, `bblp` / Access Code
- [ ] Séquence : `TYPE I` → `PBSZ 0` → `PROT P` → `PASV` → `RETR /model/{gcode_file}` (print actif ; fallback `/cache`, `/`)
- [ ] Unzip `.3mf` → extraire `metadata/plate_{N}.png`
- [ ] Ne pas re-fetcher si même fichier dans les 30 dernières secondes

### Découverte
- [ ] SSDP multicast UDP `239.255.255.250:1900`, ST `urn:bambulab-com:device:3dprinter:1`
- [ ] Envoyer M-SEARCH 2 fois (intervalle 120 ms), écouter 4 s
- [ ] Parser headers SSDP (devname, devmodel, devversion, etc.)
- [ ] TLS scan port 8883 par batches de 24, timeout 260 ms
- [ ] Valider par certificat (bambu/bbl dans subject/issuer)
- [ ] Résoudre modèle par code SSDP ou préfixe serial

### Contrôle
- [ ] Implémenter pause / resume / stop
- [ ] Incrémenter `sequence_id`, reset à 4086

### Persistance
- [ ] Stocker `PrinterConfig` en JSON local
- [ ] Merge hybride local/Firestore par `updatedAt`

---

## 16. Série H2 — double tête, râtelier de buses, chambre chauffée, airduct

> Source faisant autorité : **ha-bambulab / pybambu** (`commands.py`, `utils.py`,
> `models.py`, `const.py`). La série H2 = **H2C, H2D, H2D Pro, H2S** (+ X2D proche).
> Détectées chez nous par `printerModelId` : **H2S 7, H2D 8, H2D Pro 9, H2C 11,
> X2D 12** (et X1E 6 pour la chambre). pybambu, lui, détecte par `product_name`
> du `get_version` (ex. `"Bambu Lab H2C"`).

### 16.1 Principe — tout passe par `gcode_line`

Contrairement à ce que laissent croire les ACK `set_fan`/`xyz_ctrl`/`set_airduct`
vus dans les reports, **pybambu n'envoie PAS de commandes structurées** pour
chambre/ventilo/temp/mouvement : il construit du **g-code** et l'emballe dans
`gcode_line`. Les commandes structurées sont réservées à : print control, AMS,
`print_speed`, `set_airduct` (mode), `ledctrl`, `buzzer_ctrl`, `print_option`.

### 16.2 Chambre chauffée — `M141` + `M145` (mode airduct)

Sur la H2-série, le chauffe-chambre est **conditionné par le mode airduct**
(`M145 P1` = chauffage, `M145 P0` = refroidissement). Le X1E n'a pas d'airduct
→ `M141` seul.

```json
// H2*/X2D — consigne > 40 °C (activer le chauffage)
{ "print": { "sequence_id":"N", "command":"gcode_line", "param":"M145 P1\nM141 S{T}\n" } }
// H2*/X2D — consigne ≤ 40 °C (mode refroidissement)
{ "print": { "sequence_id":"N", "command":"gcode_line", "param":"M141 S{T}\nM145 P0\n" } }
// X1E uniquement
{ "print": { "sequence_id":"N", "command":"gcode_line", "param":"M141 S{T}\n" } }
```

**Lecture** : `print.device.ctc.info.temp` est **packed 32-bit** (`current | (target<<16)`)
→ courant `& 0xFFFF`, consigne `>> 16 & 0xFFFF`. (`ctc.state` = état.) Fallback
ancien firmware : `chamber_temper` (courant seul).

> Modèles à chambre **activement chauffée** (consigne éditable) : X1E, H2S, H2D,
> H2D Pro, H2C, X2D. Le X1C a une chambre **passive** (lecture seule).

### 16.3 Double tête + buses

`print.device.extruder.info[]` = **2 entrées** (`id 0` = buse **droite**, `id 1`
= **gauche**), chacune avec `temp` packed 32-bit. La **buse active** vient de
`print.device.extruder.state` : bits 0-3 = nombre d'extrudeurs, bits 4-7 = index
actif (`(state>>4)&0xF`). Slot AMS actif par tête : `extruder.info[].snow`
(`ams_index = snow>>8`, `tray = snow & 0x3`).

### 16.4 Râtelier de buses échangeables (Vortek — H2C)

`print.device.nozzle` :
- `nozzle.info[]` — entrées `id`/`diameter`/`type`/`sn`/`tm`/`wear`/`stat`/`color_m`/`fila_id`.
  **`id` 0/1 = buses montées** (droite/gauche) ; **`id` 16-21 = slots du râtelier**.
- `nozzle.exist` — bitmask des slots occupés (`occupé(id) = exist & (1<<id)`).
- `nozzle.src_id` / `nozzle.tar_id` — slots source/cible d'un échange ; `tar_id`
  = slot de la buse montée actuellement. `nozzle.state` = état.
- Dock : `print.device.holder.{pos, stat, step}`.
- Type buse `type` : ex. `HS01` → 2ᵉ car. `H` = haut-débit ; 2 derniers chiffres =
  matériau (`00` inox, `01` acier trempé, `05` carbure de tungstène).
- **Pas de commande client d'échange de buse** dans pybambu — piloté par le job /
  firmware (`src_id`→`tar_id`), suivi via les stage-ids (13 homing_toolhead,
  62 hotend_pick_place_test, 64 preparing_hotend).

### 16.5 Ventilos (rappel — identiques aux autres modèles)

`M106 P{n} S{0-255}` via `gcode_line` : **P1** pièce, **P2** auxiliaire, **P3**
caisson, **P10** aux. secondaire. Lecture : `cooling_fan_speed` (P1),
`big_fan1_speed` (P2), `big_fan2_speed` (P3) — paliers 0-15.

### 16.6 Airduct (mode ventilation/chauffage) — commande structurée

```json
{ "print": { "sequence_id":"N", "command":"set_airduct", "modeId":0, "submode":-1 } }
```
`modeId` : 0 = cooling, 1 = heating, 2 = laser. Télémétrie : `print.device.airduct.{modeCur, modeList[], parts[]}`. (Le `M145 P0/P1` de §16.2 sélectionne ces modes.)

### 16.7 Autres structurées H2 (référence)

- **Buzzer** (H2D) : `{ "print":{"command":"buzzer_ctrl","mode":0|1|2,"reason":""} }` (0 silent, 1 alarm, 2 beep).
- **Lumières** : `ledctrl` (topic system) — `chamber_light`, plus `chamber_light2` + `heatbed_light` sur H2. **Deux rubans de caisson** (H2S, H2D, H2D Pro, H2C, X2D — ids catalogue 7, 8, 9, 11, 12) : le bouton lumière de Studio envoie `ledctrl` aux DEUX nœuds `chamber_light` et `chamber_light2` (`lights.js`), et la lumière est « allumée » si l'un des deux l'est ; un `lights_report` qui nomme `chamber_light2` suffit aussi à les piloter tous les deux. Le `heatbed_light` reste un interrupteur à part, non piloté. Même approche que ha-bambulab (MIT). ⚠️ Constaté sur une H2C (un seul ruban s'éteignait), **jamais vu sur une vraie H2 côté correctif**.
- **Son d'invite** : `{ "print":{"command":"print_option","sound_enable":true|false} }`.
- **AMS séchage** : `{ "print":{"command":"ams_filament_drying","ams_id":N,"temp":…,"cooling_temp":…,"duration":…,"humidity":…,"mode":0,"rotate_tray":false} }` (AMS 2 Pro / HT ; H2C ≥ fw 01.01.50.00).

### 16.8 État d'implémentation (chez nous)

| Élément | État |
|---------|------|
| Consigne chambre (`M145`+`M141`, lecture cible packed) | ✅ implémenté |
| Hygro/temp **multi-AMS** (`humidity_raw` par unité) | ✅ implémenté |
| Ventilos P1/P2/P3 + jog/home/play-pause-stop/vitesse | ✅ implémenté (g-code) |
| **Double-tête** (afficher les 2 buses droite/gauche) | ✅ implémenté — 2 pastilles R/L, buse active surlignée, consigne par tête (`M104 T{id}`) |
| **Râtelier de buses** (UI type T1-T… avec type/diamètre/usure) | ⏳ TODO |
| Lumière H2 : les deux rubans (`chamber_light` + `chamber_light2`) | ✅ implémenté — **non vu sur une vraie H2** |
| Airduct UI / buzzer / `heatbed_light` H2 | ⏳ backlog |

---

## 17. CLOUD mode — reaching a printer through Bambu's cloud

> Written in English, unlike the rest of this file, per the project rule that all
> documentation is English. The sections above predate that and are French.
>
> Product-level spec, Firebase model and multi-device token strategy:
> `docs/bambu_connect_cloud.md`. This section is the wire reference.

### 17.1 The one thing that makes this cheap

**The cloud broker delivers the very same `print.push_status` the LAN broker
does.** Everything in sections 6 to 9 — states, temperatures, AMS, colours,
job — applies unchanged. Only the transport and the credential differ, so the
driver emits cloud messages on the SAME renderer channel as LAN ones and reuses
the whole parser.

Two structural differences:

| | LAN | Cloud |
|---|---|---|
| Broker | one per printer, at its IP | **one per ACCOUNT**, every machine a topic on it |
| Credential | that printer's 8-char access code | an account access token (~3 months) |
| Reached from | the same network | anywhere |

### 17.2 REST — and why it must go through Electron's `net`

`api.bambulab.com` sits behind **Cloudflare**, which judges callers by their TLS
fingerprint. Node's `https`, `fetch`/undici and plain `curl` are answered with a
403 challenge page — which is why the reference Python implementation
(`pybambu`) reaches for `cloudscraper` / `curl_cffi` impersonation.

**Electron's `net` IS Chromium's network stack**, so the fingerprint is a real
browser's and no impersonation is needed. Validated August 2026: the whole
sign-in chain succeeds from the main process. Do NOT move these calls to the
renderer (CORS) or to `fetch` (fingerprint).

Send Studio's OWN identity (`_bblHeaders`, `main.js`). Since 2026-11 Bambu's edge
refuses the OrcaSlicer / `bambu_network_agent` identity that third-party tools used to
borrow (HTTP 403, a Cloudflare HTML page, on every REST call: task list, bind,
preferences, version), and Bambu asks third parties to send their own name:

```
User-Agent: tiger-studio-manager/<app version>
X-BBL-Client-Name: tiger-studio-manager
X-BBL-Client-Type: desktop
X-BBL-Client-Version: 01.00.00.00
X-BBL-Agent-Version: 01.00.00.00
X-BBL-Language: en-US
X-BBL-OS-Type: macos|windows|linux
```

**Parse every response tolerantly.** Bambu's failures are frequently not JSON —
a 404 returns prose, a Cloudflare block returns HTML. A naive `JSON.parse` turns
a handled error into a crash.

| Purpose | Endpoint |
|---|---|
| Email code | `POST /v1/user-service/user/sendemail/code` — `{ email, type: "codeLogin" }` |
| Login | `POST /v1/user-service/user/login` — `{ account, code }` or `{ account, password, apiError: "" }` |
| Second factor | `POST https://bambulab.com/api/sign-in/tfa` — `{ tfaKey, tfaCode }` — **different host** |
| uid | `GET /v1/design-user-service/my/preference` |
| Machines | `GET /v1/iot-service/api/user/bind` |
| Firmware | `GET /v1/iot-service/api/user/device/version?dev_id=…` |

### 17.3 Sign-in

```
sendemail/code(email)  →  login(email, code)  →  accessToken
```

- The emailed code is **single-use and valid 10 minutes** (stated by the mail
  itself). Each new request **invalidates the previous one**, so ask for one and
  use it straight away. Mail comes from `noreply@notify.bambulab.com`, subject
  *Account Verification* — worth telling the user, it is what they will search
  for in their spam folder.
- For an account linked to Google SSO the code is the **only** way in: there is
  no password to offer.
- `login` answers in one of three shapes, and only the first is a success:
  - `accessToken` present → done;
  - `loginType: "verifyCode"` → an emailed code is required;
  - `loginType: "tfa"` → keep `tfaKey`, finish against the TFA host — where the
    token comes back **in a `token` COOKIE**, not in the body.
- A rejected code is a **400 that distinguishes the two cases**: `code: 1` the
  code expired (Bambu has already sent a replacement), `code: 2` it was wrong.
  Do not flatten them — one needs a new code, the other needs a better one.

### 17.3b China mainland — a separate platform

Mainland-China accounts live on **their own Bambu platform**, not a region of
the Global one: a Global token means nothing there and vice versa. Every host
is the `.cn` twin of its `.com` counterpart (hosts as in the maintained Home
Assistant integration, pybambu):

| | Global | China mainland |
|---|---|---|
| REST | `api.bambulab.com` | `api.bambulab.cn` |
| Second factor | `bambulab.com/api/sign-in/tfa` | `bambulab.cn/api/sign-in/tfa` |
| MQTT | `us.` / `eu.mqtt.bambulab.com` | `cn.mqtt.bambulab.com` (single broker — no us/eu fallback) |

- Accounts there usually sign in with a **phone number**. The code comes by SMS:
  `POST https://api.bambulab.cn/v1/user-service/user/sendsmscode` —
  `{ phone, type: "codeLogin" }`. The host is the `api.` subdomain: the same
  path on the web domain (`bambulab.cn/api/…`) answers a Cloudflare 403 page.
  Then `login` takes the phone as `account`.
- Send the number as digits, **without** the `+86` country code.
- The region is chosen at sign-in and stored in `cloud_session.region` (`"cn"`);
  every later call (uid, bind, tasks, version, broker) must use it.
- Not yet validated on a real China account (issues #33, #187).

### 17.4 uid — the MQTT username

The MQTT username is `u_<uid>`, and the uid must be **asked for**: the access
token is **no longer a JWT** (opaque `AQC…`), so nothing can be read out of it.

- Use `design-user-service/my/preference`. The similarly-named
  `/v1/user-service/my/preference` returns **404 with a non-JSON body**.
- If the uid is missing the broker refuses the connection **without saying why**.
  Check it before connecting.

### 17.5 The machine list — and the free LAN credentials

`GET /v1/iot-service/api/user/bind` returns, per machine: `dev_id` (which IS the
serial), `name`, `online`, `dev_product_name`, `dev_model_name`, `dev_structure`,
`nozzle_diameter`, `print_status`, and **`dev_access_code`**.

That access code is what makes the setup effortless: the camera and every local
transport are derivable from the login alone, with nothing to read off the
printer's screen.

⚠️ **`print_status` is NOT a liveness signal.** Observed on a real account: a
machine with `online: false` still reported `print_status: "ACTIVE"`. Only
`online` says whether it is reachable.

⚠️ **The printer's own reports carry no liveness field either** (the broker's
`client.disconnected` event does, §17.6). A switched-off printer stops answering
on `device/<dev_id>/report`; the account's broker stays up, so the session never
drops the way a LAN one does. The `online` object
inside `push_status` (`{ahb, ext, version}`) is about accessories (AMS hub,
external module), not the printer. Studio (#376, `index.js`): the broker's
event marks a machine offline at once; as a fallback (`_cloudLivenessCheck`), a
cloud printer silent for 20 s is looked up in this list (one call
for the account, at most every 60 s, from a 10 s watchdog) and shown offline when
it says `online: false`; its next report brings it back. `isActive` on the
Firestore printer record is a client setting ("connection enabled", §13.1), not
a liveness signal — it reads `false` on machines that are on and answering.

⚠️ `dev_model_name` for an X1 Carbon is **`BL-P001`** (the LAN discovery table
only knew `BL-P002`). See Annexe A / §12.5 for the code → model mapping.

### 17.6 Cloud MQTT

```
Host : us.mqtt.bambulab.com  |  eu.mqtt.bambulab.com
Port : 8883 (TLS)
User : u_<uid>
Pass : <accessToken>          (the whole token, no prefix)
```

- **Region**: try `us`, fall back to `eu` when the broker refuses the
  credentials, and store which one worked. There is no way to ask beforehand.
- **client_id must be unique per device.** The same account may be connected from
  the phone and from another machine; a shared id makes the broker kick the
  previous connection.
- Topics are the LAN ones: subscribe `device/<dev_id>/report`, publish
  `device/<dev_id>/request`. Every command in §5 works unchanged.
- **`pushall` on every (re)connection**, and only then: the X1 repeats its whole
  object on each message, but the P1 sends only what CHANGED, so without a first
  full push there is nothing to apply the deltas to. Asking a P1 repeatedly makes
  it lag.
- **Liveness comes from the broker, as an event on the report topic**:
  `{"event":{"event":"client.disconnected","disconnected_at":"<ms>"}}` when the
  machine drops off the cloud (seen on an X1C switched off at the plug, ~10 s
  later), and `client.connected` when it is back. It is not a printer report and
  must not be read as one (it would mark the machine online). It is not retained:
  a machine already off when the client subscribes is only known from the
  account's machine list (`online`, §17.5) — which lagged ~2 min behind the event
  on the same power-off. Studio uses both (#376).
- One client for the account: subscriptions must be **restored on reconnect**
  (mqtt.js reconnects by itself, and a silent reconnection that forgot its topics
  is a board that quietly stops updating).

### 17.7 What the cloud does NOT give: the address

The `bind` response carries no IP. The machine reports its own, in the telemetry:

1. `print.ipcam.rtsp_url` — `rtsps://192.168.20.110:322/streaming/live/1`, the
   address literally. The value `"disable"` means the user turned the camera off
   on the printer's screen; it is not an address.
2. Failing that, `print.net.info[0].ip` — a **little-endian** 32-bit integer, so
   the first byte of the address is the LOW byte of the number:
   `${n & 255}.${(n>>8) & 255}.${(n>>16) & 255}.${(n>>>24) & 255}`.
   Use the **unsigned** `>>>` for the last byte, or an address above 127 in that
   position yields a negative number. Validated: `1846847680` → `192.168.20.110`,
   agreeing with the camera URL from the same payload.

⚠️ **Compare it on every report, do not adopt it once.** An address is a DHCP
lease and it changes; a value adopted a single time goes stale for good the day
the router hands out a different one, and the camera stays broken because nothing
ever looks again. The comparison is a string compare, so the steady state costs
nothing. On a real change, tear the camera stream down before restarting it — it
points at a machine that is no longer there.

With the address plus the access code from §17.5, the LAN camera works for a
cloud printer: `rtsps://bblp:<code>@<ip>:322/streaming/live/1`. It still requires
**LAN Mode Liveview** enabled on the printer's screen (§10.2).

### 17.8 HMS codes — decoding

`print.hms` is an array of `{ attr, code }`; empty means OK. The lookup key is
the four 16-bit halves, uppercase hex, zero-padded:

```js
[attr >>> 16, attr & 0xFFFF, code >>> 16, code & 0xFFFF]
  .map(v => v.toString(16).toUpperCase().padStart(4, '0')).join('')
```

Validated: `{ attr: 83887360, code: 65543 }` → `0500050000010007` →
*"MQTT Command verification failed. Please update Studio (including the network
plugin) or Handy to the latest version."* — i.e. recent firmware verifies command
signatures, which is worth knowing when a control silently does nothing.

Tables (all locales) ship with `pybambu`: `hms_error_text/hms_<lang>.json.gz`,
under the `device_hms` key.

**What Studio reads** (`errors.js`, LAN and cloud alike), formats and tables as in the ha-bambulab
integration (MIT):

- `print.print_error` (int) → 8 hex digits, `117473286` → `0700_8006`. `0` is none; `50348044`
  (`0300_400C`) is the user's own cancel, not an error.
- `print.hms[]`: severity is `code >>> 16` (1 fatal, 2 serious, 3 common, 4 info), module is
  `(attr >>> 24) & 0xFF` (`0x03` motion controller, `0x05` mainboard, `0x07` AMS, `0x08` toolhead,
  `0x0C` camera). `0C00_0300_0003_000B` (inspecting the first layer) is ignored.
- `print.stg_cur`: kept to name a pause (`paused_user` 16, `paused_filament_runout` 6,
  `paused_ams_lost` 26, `paused_first_layer_error` 34, `paused_nozzle_clog` 35 …).

A banner shows for a `print_error` or a fatal / serious HMS entry (panel: under the job; board: one
line on the job widget). `list_printers` gives `job.stage` and `error`. No error text is shipped: the
code and Bambu Lab's wiki. Not seen on a real machine reporting an error (demo mode only).

### 17.9 Received but not yet used

Confirmed present in a real X1C payload and read by nothing today:
`wifi_signal` (`"-40dBm"`), `nozzle_type` + `device.nozzle.info[].wear`,
`printer.print_time`, `sdcard`, `upgrade_state`.

### 17.10 Pitfalls, in one list

- [ ] REST from the MAIN process via Electron's `net` — anything else meets Cloudflare.
- [ ] Tolerant parsing on every response; errors are often not JSON.
- [ ] uid via `design-user-service` (the other one 404s). The token is NOT a JWT.
- [ ] Region `us` first, `eu` on refusal; store the answer.
- [ ] Email code: single-use, 10 minutes, each request kills the last.
- [ ] Distinguish expired (`code: 1`) from wrong (`code: 2`).
- [ ] Unique `client_id`, or the broker drops your other session.
- [ ] `pushall` once per connection; P1 sends deltas.
- [ ] Re-subscribe after an automatic reconnect.
- [ ] `print_status` is not liveness — `online` is.
- [ ] The address is a DHCP lease: re-check it on every report.
- [ ] `net.info[0].ip` is little-endian, unsigned on the last byte.

### 16.9 H3C — changeur d'outils « Swaptek » (9 outils) + AMS 3H

Source : ha-bambulab (PR #2210, télémétrie capturée sur une vraie H3C) et les profils de Bambu Studio
(`resources/profiles/BBL/machine/Bambu Lab H3C.json`, `model_id` **`N10`**). **Compilé et rejoué sur des
données capturées — jamais vu sur une vraie H3C.**

| Point | Ce que la machine envoie | Chez nous |
|-------|--------------------------|-----------|
| Identité | module `ota` : `product_name "Bambu Lab H3C"` ; code `N10` ; sa carte `AP05` ressemble à une X1C — ne pas se fier au matériel | catalogue id **14**, `N10` → 14 (`probe.js`) |
| **9 outils** | `device.nozzle.info[]`, un objet par outil : `addr_id` 0-8 (définitif), `id` = **0 quand monté** sur le chariot, **16 + addr_id** rangé ; `temp` (packé : bas 16 bits = courant, haut = cible), `diameter`, `type` (`HS01`, `HT01`), `color_m`, `fila_id`, `snow` (bac qui l'alimente : `ams_id << 8 \| bac`, valeur « aucun » ≈ `0xFDFF`), `wear` | `conn.data.tools[]` (fusion par `addr_id` : un delta ne porte que l'outil qui bouge) + `mountedTool` ; une pastille `T1…T9` par outil, le monté en surbrillance (carte Température, comme la FlashForge Creator 5 Pro) |
| **Une seule extrudeuse** | `device.extruder.info` n'a qu'une entrée (`id 0`) | la pastille « buse » héritée est remplacée par les 9 outils |
| **AMS 3H** | module **`n10a`** (sans « /N » : l'id est dans `module.id`, 32 sur la capture ; matériel `N10A05`) ; **9 bacs** (`tray[].id` 0-8) | `amsType[id] = "3h"`, unité `ams3h` : 9 bacs, dessinée 4 + 4 + 1 |
| **2 zones de séchage** | pas d'humidité au niveau de l'unité : `ams.ams[].zone_info[]` = `{ zone_id, zone_slots, humidity (note 1-5), humidity_raw (%), temp, dry_time, dry_setting }` | `zones[]` par unité ; le titre « Filament » affiche `Z1 24 % 28 °C · Z2 …` |
| Pas de bobine extérieure | ni `vt_tray` ni `vir_slot` sur la capture ; les 9 outils sont alimentés par l'AMS 3H, d'autres AMS se branchent sur l'outil 1 | la case « Ext. » n'est montrée que si la machine en annonce une |
| Chambre | `device.ctc.info.temp` (packé), chambre chauffée active | consigne éditable (id 14 dans la liste des modèles à chambre chauffée) |
| **Consigne par outil** | commande structurée `{"print":{"command":"set_nozzle_temp","extruder_index":N,"target_temp":T}}` — celle du contrôle du râtelier de Bambu Studio (`DevNozzleRack::SetNozzleTargetTemp` → `command_set_nozzle_new`) : `N` = `id` vivant de l’outil, moins 16 quand il est rangé (0 pour le monté). Home Assistant n’en a pas (capteurs en lecture seule) | `bambuSetToolTemp` ; les 9 pastilles sont des consignes. **Non vue sur une vraie H3C** |
| Divers | état `stg_cur` 82 = plateau en stabilisation ; carte SD `not_applicable` | non utilisés |

Pas encore fait : commandes de séchage par zone, AMS supplémentaires sur l'outil 1,
éclairage de la H3C (rubans inconnus).

### 16.10 P3C — la H3C à 7 outils + AMS 3P

Source : Bambu Studio (`resources/printers/N11.json` comparé à `N10.json`,
`resources/profiles/BBL/machine/Bambu Lab P3C.json`, `model_id` **`N11`**) et la fiche du store
Bambu Lab. **Jamais vue sur une vraie P3C : on suppose qu'elle parle comme la H3C** (même famille
Swaptek, mêmes clés dans le fichier imprimante).

| Point | Bambu Studio / store | Chez nous |
|-------|----------------------|-----------|
| Identité | `display_name "Bambu Lab P3C"`, code `N11`, `sn_prefix` **`331`** | catalogue id **15**, `N11` → 15 et préfixe `331` → 15 (`probe.js`) |
| **7 outils** | `default_nozzle_count` 7 (H3C : 9) ; livrée avec 5 PrintTools 0,4 mm + 2 emplacements libres | même lecture que la H3C (`device.nozzle.info[]`, `addr_id` 0-6) : pastilles `T1…T7` |
| **AMS 3P** | `hotend_ams_type_string` **`n11a`** (H3C : `n10a`) ; 7 bobines dans la machine, séchage actif sur 2 bacs avec le Dryer Module en option | `amsType[id] = "3p"`, unité `ams3p` : 7 bacs, dessinée 4 + 3 sur le tableau, 5 + 2 sur la carte Filament |
| Pas de bobine extérieure | comme la H3C | la case « Ext. » n'est montrée que si la machine en annonce une |
| Chambre | `support_chamber_temp_edit` **false** dans Bambu Studio (la fiche du store annonce un chauffage actif à 65 °C) | température affichée, **pas de consigne** (id 15 absent de la liste des chambres chauffées) tant qu'une vraie P3C n'a pas montré le contraire |
| Limites | buse 0-300 °C, plateau 0-110 °C (H3C : 350 / 120) | non utilisées |

---

## Annexe A — Modèles et IDs

| Model ID | Nom | Protocole caméra | Préfixe serial | Code SSDP |
|----------|-----|------------------|----------------|-----------|
| 1 | A1 Mini | JPEG TCP | `030` | `N1` |
| 2 | A1 | JPEG TCP | `039` | `N2S` |
| 3 | P1S | JPEG TCP | `01P` | `C12` |
| 4 | P1P | JPEG TCP | `01S` | `C11` |
| 5 | X1C | RTSP | `00M` | `00M` / `3DPRINTER-X1-CARBON` |
| 6 | X1E | RTSP | `03W` | `C13` |
| 7 | H2S | RTSP | — | `O1S` |
| 8 | H2D | RTSP | — | `O1D` |
| 9 | H2D Pro | RTSP | — | `O1E` |
| 10 | P2S | RTSP | `22E` | `N7` |
| 11 | H2C | RTSP | — | `O1C` |
| 12 | X2D | RTSP | — | — |
| 13 | A2L | JPEG TCP | `26A` | `N9` |
| 14 | H3C | RTSP | `32X` | `N10` |
| 15 | P3C | RTSP | `331` | `N11` |

---

## Annexe B — Champs de nom de fichier imprimé

Chercher dans cet ordre dans le bloc `print` :

1. `gcode_file`
2. `subtask_name`
3. `project_file`
4. `project_name`
5. `filename`
6. `file`
7. `task_name`
8. `job_name`
9. `ipcam.file_name` (fallback)

Décoder URI (`decodeURIComponent`) avant utilisation.
