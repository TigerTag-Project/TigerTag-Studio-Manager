/**
 * printers/klipper/plugin.js — Klipper plugin, entry point (BETA).
 *
 * Any printer running Klipper + Moonraker (Voron, RatRig, Sovol SV08, Qidi,
 * rooted Creality K1…). Self-contained: this folder holds its connection core,
 * cards, camera, discovery, add flow, styles, model catalogue, strings and its
 * main-process side (main.cjs). It imports host services only — never another
 * brand's files. Contract: docs/PRINTER-PLUGINS.md. Protocol: ./PROTOCOL.md.
 */
import { ctx } from '../context.js';
import { registerPrinterPlugin } from '../plugins.js';
import { schemaWidget } from '../modal-helpers.js';
import { betaBadgeHtml } from '../beta-badge.js';
import {
  BRAND, klipperKey, klipperGetConn, klipperIsOnline, klipperPing, klipperConnect,
  klipperDisconnect, klipperDisconnectAll, klipperJobControl, klipperWriteSlot,
  onKlipperChange, remainingSec, klipperSetTemp, klipperSetLight,
} from './core.js';
import { wireTempEdit } from '../temp-edit.js';
import { openKlipperFilamentEdit } from './filament-edit.js';
import { openTigerTagMacroInstall } from './macro-install.js';
import { morphInner } from '../dom-morph.js';
import {
  renderKlipperJobCard, renderKlipperTempCard, renderKlipperFilamentCard,
  renderKlipperSensorsCard, wireKlipperSensors,
} from './cards.js';
import { renderKlipperCamBanner, renderKlipperCamWallBanner, klipperCamStopAll, klipperHasCamera } from './camera.js';
import { openKlipperAddFlow } from './add-flow.js';
import { renderKlipperLogo } from './logo.js';
import { renderControlCard, patchControlCard, controlSig, wireControl } from './control.js';

const HERE = new URL('./', import.meta.url).href;
const $ = id => document.getElementById(id);

const meta = {
  label: "Klipper",
  accent: "#b12f36",
  connection: "Moonraker (LAN)",
  beta: true,
};

const schema = {
  docsUrl: "https://moonraker.readthedocs.io/en/latest/configuration/#authorization",
  sections: [
    { titleKey: "printerSecConnection", fields: [
      { key: "ip", labelKey: "printerLblIP", hintKey: "printerHintKlipperIP",
        placeholder: "192.168.1.50", mono: true, required: true },
      { key: "port", labelKey: "klipperManualPortLabel", hintKey: "klipperManualPortHint",
        placeholder: "7125", mono: true, toggleKey: "klipperCustomPort", toggleDefault: "7125" },
    ]},
    { fields: [
      { key: "apiKey", labelKey: "printerLblKlipperApiKey", hintKey: "printerHintKlipperApiKey",
        placeholder: "••••••••", mono: true, required: false, secret: true },
    ]},
  ],
  // The port is shown in its own box but STORED inside `ip` ("host:port") —
  // the one field Studio and the Tiger Touch firmware both read.
  toForm: d => {
    const m = /^(.*?):(\d{1,5})$/.exec(String(d.ip || "").trim());
    return m ? { ...d, ip: m[1], port: m[2] } : d;
  },
  fromForm: d => {
    const { port: raw = "", ...rest } = d;
    const host = String(rest.ip || "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
    const port = String(raw).trim();
    if (port && !(/^\d{1,5}$/.test(port) && +port >= 1 && +port <= 65535)) throw new Error("klipperManualPortInvalid");
    return { ...rest, ip: port && +port !== 7125 && !/:\d+$/.test(host) ? `${host}:${port}` : host };
  },
};

const helper = { titleKey: "printerHelperKlipperTitle", bulletsKey: "printerHelperKlipperBullets" };

// ── Live block (side card) ──────────────────────────────────────────────────
const banner = (icon, text, extra = "") =>
  `<div class="ffg-error-banner${extra}"><span class="icon icon-${icon} icon-14"></span><span>${ctx.esc(text)}</span></div>`;

function renderLiveInner(p) {
  const conn = klipperGetConn(p);
  if (!conn) return `
    <div class="snap-empty"><span class="icon icon-cloud icon-18"></span><span>${ctx.esc(ctx.t("snapNoConnection"))}</span></div>`;
  const beta = betaBadgeHtml();
  if (conn.status === "error") return beta + banner("info", conn.lastError === "auth" ? ctx.t("klipperErrAuth") : String(conn.lastError || ""));
  if (conn.status === "connected" && !conn.ready) {
    const msg = conn.data.stateMessage ? String(conn.data.stateMessage).split("\n")[0] : (conn.data.klippyState || "");
    return beta + banner("alert", ctx.t("klipperErrKlippy", { msg }));
  }
  // Three hosts so a poll can patch the control card instead of rebuilding it.
  return `<div data-klp-part="top">${renderTop(p, conn)}</div>
    <div data-klp-part="ctrl" data-sig="${ctx.esc(controlSig(conn))}">${renderControlCard(p, conn)}</div>
    <div data-klp-part="bottom">${renderBottom(p, conn)}</div>`;
}

function renderTop(p, conn) {
  const d = conn.data;
  const beta = betaBadgeHtml();
  const err = d.printState === "error" && d.stateMessage ? banner("alert", String(d.stateMessage).split("\n")[0]) : "";
  return `${beta}${err}${renderKlipperJobCard(p, conn)}`;
}

// Same order as every other brand: job · control · temperature · filament.
const renderBottom = (p, conn) => `${renderKlipperTempCard(conn)}${renderKlipperSensorsCard(conn)}${renderKlipperFilamentCard(p, conn)}`;

/** Poll refresh: top + bottom re-rendered, the control card patched in place. */
function refreshLive(live, p) {
  const conn = klipperGetConn(p);
  const top = live.querySelector('[data-klp-part="top"]'), ctrl = live.querySelector('[data-klp-part="ctrl"]');
  if (!conn || conn.status !== "connected" || !conn.ready || !top || !ctrl) {
    live.innerHTML = renderLiveInner(p); wireLive(live, p); return;
  }
  top.innerHTML = renderTop(p, conn);
  morphInner(live.querySelector('[data-klp-part="bottom"]'), renderBottom(p, conn));   // keeps an open temperature editor
  const sig = controlSig(conn);
  if (ctrl.dataset.sig !== sig) { ctrl.dataset.sig = sig; ctrl.innerHTML = renderControlCard(p, conn); }
  else patchControlCard(ctrl, conn);
  wireLive(live, p);
}

function renderLogInner(p) {
  const log = klipperGetConn(p)?.log || [];
  if (!log.length) return `<div class="snap-log-empty">${ctx.esc(ctx.t("snapLogEmpty"))}</div>`;
  return log.slice().reverse().map((e, i) => {
    let pretty = e.raw;
    try { pretty = JSON.stringify(JSON.parse(e.raw), null, 2); } catch (_) {}
    return `
      <div class="snap-log-row snap-log-row--${e.dir === "→" ? "out" : "in"}" data-log-idx="${log.length - 1 - i}">
        <button type="button" class="snap-log-row-head" data-row-toggle="1">
          <span class="snap-log-dir">${ctx.esc(e.dir)}</span>
          <span class="snap-log-ts">${ctx.esc(e.ts)}</span>
          <span class="snap-log-summary">${ctx.esc(e.summary)}</span>
          <span class="snap-log-row-chev icon icon-chevron-r icon-13"></span>
        </button>
        <div class="snap-log-detail" hidden>
          <button type="button" class="snap-log-detail-copy" data-copy="${ctx.esc(pretty)}">${ctx.esc(ctx.t("copyLabel"))}</button>
          <pre>${ctx.esc(pretty)}</pre>
        </div>
      </div>`;
  }).join("");
}

function wireLive(root, p) {
  if (!root || !p) return;
  wireControl(root, () => ctx.getActivePrinter());
  wireTempEdit(root, (heater, v) => { const ap = ctx.getActivePrinter(); if (ap) klipperSetTemp(ap, heater, v); });
  wireKlipperSensors(root);
  if (!root.dataset.klpFilWired) {
    root.dataset.klpFilWired = "1";
    const open = e => {
      const ap = ctx.getActivePrinter();
      if (!ap) return;
      const el = e.target.closest("[data-klp-fil]");
      if (el) return openKlipperFilamentEdit(ap, el.dataset.klpFil);
      // A plain extruder without the TigerTag macro, or the line under the slots: install it.
      if (e.target.closest("[data-klp-mem]")) openTigerTagMacroInstall(ap);
    };
    root.addEventListener("click", open);
    root.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { if (e.target.closest("[data-klp-fil], [data-klp-mem]:not(button)")) { e.preventDefault(); open(e); } } });
  }
  root.querySelectorAll("[data-klipper-job]").forEach(btn => {
    if (btn.dataset.wired) return;
    btn.dataset.wired = "1";
    const action = btn.dataset.klipperJob;
    ctx.setupHoldToConfirm(btn, action === "stop" ? 1500 : 1200, () => klipperJobControl(p, action));
  });
}

function renderOnlineBadge(p, where) {
  const online = klipperIsOnline(p);
  const cls = online === true ? "is-online" : online === false ? "is-offline" : "is-checking";
  const lbl = online === true ? ctx.t("snapStatusOnline") : online === false ? ctx.t("snapStatusOffline") : ctx.t("snapStatusConnecting");
  return `<span class="printer-online printer-online--${ctx.esc(where)} ${cls}"${where === "side" ? ` id="ppOnlineRow"` : ""}>
            <span class="printer-online-dot"></span><span class="printer-online-lbl">${ctx.esc(lbl)}</span>
          </span>`;
}

// ── Change propagation (rAF-coalesced, like the HTTP brands) ────────────────
let _gridRaf = null, _statusRaf = null, _liveRaf = null;
onKlipperChange((kind, key) => {
  ctx.onPrinterData(key);
  if (kind === "status" || kind === "online") {
    if (!_statusRaf) _statusRaf = requestAnimationFrame(() => { _statusRaf = null; ctx.onPrinterGridChange(); });
    document.querySelectorAll(`[data-printer-key="${CSS.escape(key)}"] .printer-online`).forEach(el => {
      const p = (ctx.getState().printers || []).find(x => klipperKey(x) === key);
      if (p) el.outerHTML = renderOnlineBadge(p, "card");
    });
    if (kind === "status") ctx.onPrinterStatusChange(key, klipperGetConn(key)?.status ?? null);
  }
  if (!_gridRaf) _gridRaf = requestAnimationFrame(() => { _gridRaf = null; ctx.onGridJobsChange(); });
  const active = ctx.getActivePrinter();
  if (!active || klipperKey(active) !== key || _liveRaf) return;
  _liveRaf = requestAnimationFrame(() => {
    _liveRaf = null;
    const live = $("klipperLive");
    if (live) refreshLive(live, active);
    const logHost = $("klipperLog");
    if (logHost) logHost.innerHTML = renderLogInner(active);
    const count = $("klipperLogCount");
    if (count) count.textContent = String(klipperGetConn(active)?.log?.length || 0);
    const side = $("ppOnlineRow");
    if (side) side.outerHTML = renderOnlineBadge(active, "side");
  });
});

// ── Slots (the host's generic slot/unit model) ─────────────────────────────
function getSlots(p) {
  const conn = klipperGetConn(p);
  if (!conn || conn.status !== "connected" || !conn.ready) return [];
  return conn.data.filaments.map((f, i) => ({
    key: f.key, label: f.label, color: f.color, material: f.material, vendor: f.vendor || null,
    empty: !!f.empty || (!f.color && !f.material), loaded: !f.empty && !!(f.color || f.material), index: i,
  }));
}
function getUnits(p) {
  const slots = getSlots(p);
  if (!slots.length) return [];
  const sys = klipperGetConn(p)?.data?.slotSystem;
  if (sys === "mmu" || sys === "afc" || slots.length > 1) {
    return [{ kind: "holder", index: 0, label: sys === "mmu" ? "MMU" : sys === "afc" ? "AFC" : "", hwId: null,
      rows: 1, cols: slots.length, slots: slots.map((s, i) => ({ ...s, index: i, hw: { slot: s.key } })) }];
  }
  return [{ kind: "ext", index: 0, label: "", hwId: null, rows: 1, cols: 1,
    slots: slots.map((s, i) => ({ ...s, index: i, hw: { external: true } })) }];
}

/** The host's normalized job shape (board cards, job bar, notifications). */
function job(p) {
  const conn = klipperGetConn(p);
  if (!conn || conn.status !== "connected" || !conn.ready) return null;
  const d = conn.data;
  return {
    conn, state: d.printState || "idle", pct: Math.round((d.progress || 0) * 100),
    filename: d.printFilename, remainSec: remainingSec(d), thumbUrl: d.printPreviewUrl || null,
    layer: d.currentLayer, layerTotal: d.totalLayer, paused: d.printState === "paused",
    usedMm: d.filamentUsedMm ?? null,
  };
}

// ── Strings (merged into the app's locales by the host) ────────────────────
const i18n = {
  klipperCtrlFan: { en: "Part fan", fr: "Ventilo pièce", de: "Bauteillüfter", es: "Ventilador de pieza", it: "Ventola pezzo", zh: "模型风扇", pt: "Ventoinha da peça", "pt-pt": "Ventoinha da peça", pl: "Wentylator wydruku", ru: "Обдув детали", nl: "Onderdeelventilator", tr: "Parça fanı" },
  klipperCtrlSpeed: { en: "Speed", fr: "Vitesse", de: "Tempo", es: "Velocidad", it: "Velocità", zh: "速度", pt: "Velocidade", "pt-pt": "Velocidade", pl: "Prędkość", ru: "Скорость", nl: "Snelheid", tr: "Hız" },
  klipperCtrlStep: { en: "Step", fr: "Pas", de: "Schritt", es: "Paso", it: "Passo", zh: "步长", pt: "Passo", "pt-pt": "Passo", pl: "Krok", ru: "Шаг", nl: "Stap", tr: "Adım" },
  klipperCtrlLight: { en: "Light", fr: "Lumière", de: "Licht", es: "Luz", it: "Luce", zh: "灯光", pt: "Luz", "pt-pt": "Luz", pl: "Światło", ru: "Свет", nl: "Licht", tr: "Işık" },
  klipperCtrlHome: { en: "Home {{axes}}", fr: "Origine {{axes}}", de: "{{axes}} referenzieren", es: "Origen {{axes}}", it: "Home {{axes}}", zh: "{{axes}} 归零", pt: "Home {{axes}}", "pt-pt": "Origem {{axes}}", pl: "Bazuj {{axes}}", ru: "Домой {{axes}}", nl: "{{axes}} homen", tr: "Sıfırla: {{axes}}" },
  klipperCtrlLocked: { en: "Hands off the axes while it prints — fan and speed still answer.", fr: "On ne touche pas aux axes pendant l'impression — ventilo et vitesse répondent toujours.", de: "Finger weg von den Achsen, solange gedruckt wird — Lüfter und Tempo hören trotzdem.", es: "Los ejes no se tocan mientras imprime; ventilador y velocidad siguen respondiendo.", it: "Giù le mani dagli assi mentre stampa: ventola e velocità rispondono comunque.", zh: "打印中请勿动轴 —— 风扇和速度依然可调。", pt: "Nada de mexer nos eixos durante a impressão — ventoinha e velocidade continuam respondendo.", "pt-pt": "Nada de mexer nos eixos durante a impressão — ventoinha e velocidade continuam a responder.", pl: "Osie nie do ruszania w trakcie druku — wentylator i prędkość dalej słuchają.", ru: "Оси не трогаем, пока идёт печать — обдув и скорость по-прежнему слушаются.", nl: "Handen af van de assen tijdens het printen — ventilator en snelheid luisteren nog wel.", tr: "Baskı sürerken eksenlere dokunmak yok — fan ve hız yine de söz dinler." },
  klipperAddChoiceTitle: {
    en: "Add a Klipper printer", fr: "Ajouter une imprimante Klipper", de: "Klipper-Drucker hinzufügen",
    es: "Añadir una impresora Klipper", it: "Aggiungi una stampante Klipper", zh: "添加 Klipper 打印机",
    pt: "Adicionar uma impressora Klipper", "pt-pt": "Adicionar uma impressora Klipper",
    pl: "Dodaj drukarkę Klipper", ru: "Добавить принтер Klipper", nl: "Klipper-printer toevoegen",
    tr: "Klipper yazıcı ekle",
  },
  klipperScanEmpty: {
    en: "No Klipper in sight — is Moonraker running on port 7125?",
    fr: "Aucun Klipper en vue — Moonraker tourne bien sur le port 7125 ?",
    de: "Kein Klipper in Sicht — läuft Moonraker auf Port 7125?",
    es: "Ni rastro de Klipper — ¿Moonraker está en marcha en el puerto 7125?",
    it: "Nessun Klipper all'orizzonte — Moonraker gira sulla porta 7125?",
    zh: "没找到 Klipper —— Moonraker 是否在 7125 端口运行？",
    pt: "Nenhum Klipper à vista — o Moonraker está rodando na porta 7125?",
    "pt-pt": "Nenhum Klipper à vista — o Moonraker está a correr na porta 7125?",
    pl: "Ani śladu Klippera — czy Moonraker działa na porcie 7125?",
    ru: "Klipper не видно — Moonraker запущен на порту 7125?",
    nl: "Geen Klipper te zien — draait Moonraker op poort 7125?",
    tr: "Ortalıkta Klipper yok — Moonraker 7125 portunda çalışıyor mu?",
  },
  klipperCustomPort: { en: "Custom port", fr: "Port personnalisé", de: "Eigener Port", es: "Puerto personalizado", it: "Porta personalizzata", zh: "自定义端口", pt: "Porta personalizada", "pt-pt": "Porta personalizada", pl: "Własny port", ru: "Свой порт", nl: "Eigen poort", tr: "Özel port" },
  klipperManualPortLabel: { en: "Port", fr: "Port", de: "Port", es: "Puerto", it: "Porta", zh: "端口", pt: "Porta", "pt-pt": "Porta", pl: "Port", ru: "Порт", nl: "Poort", tr: "Port" },
  klipperManualPortHint: {
    en: "7125 is Moonraker's usual. Behind Mainsail or Fluidd on its own? Often 80.",
    fr: "7125, c'est le port habituel de Moonraker. Derrière Mainsail ou Fluidd tout seul ? Souvent 80.",
    de: "7125 ist Moonrakers Standard. Hinter Mainsail oder Fluidd allein? Oft 80.",
    es: "7125 es el de siempre de Moonraker. ¿Detrás de Mainsail o Fluidd solo? Suele ser 80.",
    it: "7125 è la solita di Moonraker. Dietro Mainsail o Fluidd da solo? Spesso 80.",
    zh: "7125 是 Moonraker 的默认端口。单独藏在 Mainsail 或 Fluidd 后面?通常是 80。",
    pt: "7125 é a de sempre do Moonraker. Atrás do Mainsail ou Fluidd sozinho? Muitas vezes é 80.",
    "pt-pt": "7125 é a habitual do Moonraker. Atrás do Mainsail ou Fluidd sozinho? Muitas vezes é 80.",
    pl: "7125 to zwykły port Moonrakera. Schowany za samym Mainsailem lub Fluiddem? Często 80.",
    ru: "7125 — обычный порт Moonraker. Спрятан за Mainsail или Fluidd? Часто это 80.",
    nl: "7125 is de gewone van Moonraker. Zit hij alleen achter Mainsail of Fluidd? Vaak 80.",
    tr: "Moonraker genelde 7125'te. Tek başına Mainsail ya da Fluidd arkasında mı? Çoğu zaman 80.",
  },
  klipperManualPortInvalid: {
    en: "A port is a number between 1 and 65535 — that one isn't.",
    fr: "Un port, c'est un nombre entre 1 et 65535 — celui-là n'en est pas un.",
    de: "Ein Port ist eine Zahl zwischen 1 und 65535 — der hier nicht.",
    es: "Un puerto es un número entre 1 y 65535, y este no lo es.",
    it: "Una porta è un numero tra 1 e 65535: questo no.",
    zh: "端口是 1 到 65535 之间的数字 —— 这个不是。",
    pt: "Uma porta é um número entre 1 e 65535 — essa não é.",
    "pt-pt": "Uma porta é um número entre 1 e 65535 — essa não é.",
    pl: "Port to liczba od 1 do 65535 — ta nią nie jest.",
    ru: "Порт — это число от 1 до 65535, а это не оно.",
    nl: "Een poort is een getal tussen 1 en 65535 — deze niet.",
    tr: "Port 1 ile 65535 arasında bir sayı olur — bu değil.",
  },
  klipperManualNoReply: {
    en: "Nobody answered at {{ip}}. Check the address — Moonraker listens on port 7125 unless told otherwise.",
    fr: "Personne n'a répondu à {{ip}}. Vérifie l'adresse — Moonraker écoute sur le port 7125, sauf avis contraire.",
    de: "Unter {{ip}} hat niemand geantwortet. Prüf die Adresse — Moonraker lauscht standardmäßig auf Port 7125.",
    es: "Nadie respondió en {{ip}}. Revisa la dirección: Moonraker escucha en el puerto 7125 salvo que digas lo contrario.",
    it: "Nessuno ha risposto a {{ip}}. Controlla l'indirizzo: Moonraker ascolta sulla porta 7125, salvo diversa indicazione.",
    zh: "{{ip}} 没有回应。请检查地址 —— Moonraker 默认监听 7125 端口。",
    pt: "Ninguém respondeu em {{ip}}. Confira o endereço — o Moonraker escuta na porta 7125, salvo indicação contrária.",
    "pt-pt": "Ninguém respondeu em {{ip}}. Verifica o endereço — o Moonraker escuta na porta 7125, salvo indicação em contrário.",
    pl: "Pod {{ip}} nikt nie odpowiedział. Sprawdź adres — Moonraker domyślnie słucha na porcie 7125.",
    ru: "По адресу {{ip}} никто не ответил. Проверь адрес — Moonraker по умолчанию слушает порт 7125.",
    nl: "Niemand antwoordde op {{ip}}. Check het adres — Moonraker luistert standaard op poort 7125.",
    tr: "Şu adreste kimse cevap vermedi: {{ip}}. Adresi kontrol et — Moonraker aksi söylenmedikçe 7125 portunu dinler.",
  },
  printerHintKlipperIP: {
    en: "The address you type to open Mainsail or Fluidd. Add :port if Moonraker isn't on 7125.",
    fr: "L'adresse que tu tapes pour ouvrir Mainsail ou Fluidd. Ajoute :port si Moonraker n'est pas sur 7125.",
    de: "Die Adresse, mit der du Mainsail oder Fluidd öffnest. Häng :Port an, wenn Moonraker nicht auf 7125 läuft.",
    es: "La dirección que escribes para abrir Mainsail o Fluidd. Añade :puerto si Moonraker no está en el 7125.",
    it: "L'indirizzo che digiti per aprire Mainsail o Fluidd. Aggiungi :porta se Moonraker non è sulla 7125.",
    zh: "就是你打开 Mainsail 或 Fluidd 时输入的地址。若 Moonraker 不在 7125 端口，请加上 :端口。",
    pt: "O endereço que você digita para abrir o Mainsail ou o Fluidd. Adicione :porta se o Moonraker não estiver na 7125.",
    "pt-pt": "O endereço que escreves para abrir o Mainsail ou o Fluidd. Junta :porta se o Moonraker não estiver na 7125.",
    pl: "Adres, który wpisujesz, żeby otworzyć Mainsail lub Fluidd. Dopisz :port, jeśli Moonraker nie siedzi na 7125.",
    ru: "Адрес, по которому ты открываешь Mainsail или Fluidd. Допиши :порт, если Moonraker не на 7125.",
    nl: "Het adres waarmee je Mainsail of Fluidd opent. Zet er :poort achter als Moonraker niet op 7125 zit.",
    tr: "Mainsail ya da Fluidd'i açmak için yazdığın adres. Moonraker 7125'te değilse :port ekle.",
  },
  printerLblKlipperApiKey: {
    en: "API key", fr: "Clé API", de: "API-Schlüssel", es: "Clave API", it: "Chiave API", zh: "API 密钥",
    pt: "Chave de API", "pt-pt": "Chave de API", pl: "Klucz API", ru: "API-ключ", nl: "API-sleutel",
    tr: "API anahtarı",
  },
  printerHintKlipperApiKey: {
    en: "Only if Moonraker asks for one (most home setups don't). Mainsail: Settings → General → API key.",
    fr: "Seulement si Moonraker en réclame une (la plupart des installs maison, non). Mainsail : Réglages → Général → Clé API.",
    de: "Nur wenn Moonraker danach fragt (die meisten Heim-Setups nicht). Mainsail: Einstellungen → Allgemein → API-Schlüssel.",
    es: "Solo si Moonraker la pide (la mayoría de instalaciones caseras no). Mainsail: Ajustes → General → Clave API.",
    it: "Solo se Moonraker la chiede (quasi nessuna installazione di casa lo fa). Mainsail: Impostazioni → Generale → Chiave API.",
    zh: "仅当 Moonraker 要求时填写（大多数家用环境不需要）。Mainsail：设置 → 常规 → API 密钥。",
    pt: "Só se o Moonraker pedir (a maioria das instalações caseiras não pede). Mainsail: Configurações → Geral → Chave de API.",
    "pt-pt": "Só se o Moonraker a pedir (a maioria das instalações caseiras não pede). Mainsail: Definições → Geral → Chave de API.",
    pl: "Tylko jeśli Moonraker o nią prosi (większość domowych instalacji nie). Mainsail: Ustawienia → Ogólne → Klucz API.",
    ru: "Только если Moonraker его просит (дома обычно нет). Mainsail: Настройки → Общие → API-ключ.",
    nl: "Alleen als Moonraker erom vraagt (de meeste thuisinstallaties niet). Mainsail: Instellingen → Algemeen → API-sleutel.",
    tr: "Sadece Moonraker isterse (evdeki kurulumların çoğu istemez). Mainsail: Settings → General → API key.",
  },
  printerHelperKlipperTitle: {
    en: "Before you start", fr: "Avant de commencer", de: "Bevor du loslegst", es: "Antes de empezar",
    it: "Prima di iniziare", zh: "开始之前", pt: "Antes de começar", "pt-pt": "Antes de começar",
    pl: "Zanim zaczniesz", ru: "Перед началом", nl: "Voordat je begint",
    tr: "Başlamadan önce",
  },
  printerHelperKlipperBullets: {
    en: ["Works with any printer running Klipper + Moonraker — if Mainsail or Fluidd opens, you're good.",
         "Same network as this computer. Moonraker answers on port 7125.",
         "Happy Hare and AFC filament changers show up on their own.",
         "Still in beta: tell us what your machine does that we don't."],
    fr: ["Marche avec toute imprimante sous Klipper + Moonraker — si Mainsail ou Fluidd s'ouvre, c'est bon.",
         "Même réseau que cet ordinateur. Moonraker répond sur le port 7125.",
         "Les changeurs de filament Happy Hare et AFC apparaissent tout seuls.",
         "Encore en bêta : dis-nous ce que ta machine fait et qu'on ne voit pas."],
    de: ["Läuft mit jedem Drucker mit Klipper + Moonraker — wenn Mainsail oder Fluidd aufgeht, passt alles.",
         "Gleiches Netzwerk wie dieser Computer. Moonraker antwortet auf Port 7125.",
         "Happy-Hare- und AFC-Filamentwechsler tauchen von selbst auf.",
         "Noch Beta: Sag uns, was deine Maschine kann und wir noch nicht sehen."],
    es: ["Funciona con cualquier impresora con Klipper + Moonraker: si abre Mainsail o Fluidd, vas bien.",
         "Misma red que este ordenador. Moonraker responde en el puerto 7125.",
         "Los cambiadores de filamento Happy Hare y AFC aparecen solos.",
         "Aún en beta: cuéntanos qué hace tu máquina que nosotros no vemos."],
    it: ["Funziona con qualsiasi stampante con Klipper + Moonraker: se Mainsail o Fluidd si apre, ci siamo.",
         "Stessa rete di questo computer. Moonraker risponde sulla porta 7125.",
         "I cambia-filamento Happy Hare e AFC compaiono da soli.",
         "Ancora in beta: dicci cosa fa la tua macchina che noi non vediamo."],
    zh: ["适用于任何运行 Klipper + Moonraker 的打印机 —— 能打开 Mainsail 或 Fluidd 就行。",
         "与这台电脑在同一网络。Moonraker 在 7125 端口应答。",
         "Happy Hare 和 AFC 换料器会自动出现。",
         "仍在测试中：告诉我们你的机器有什么功能我们还没显示。"],
    pt: ["Funciona com qualquer impressora com Klipper + Moonraker — se o Mainsail ou o Fluidd abre, está certo.",
         "Mesma rede deste computador. O Moonraker responde na porta 7125.",
         "Trocadores de filamento Happy Hare e AFC aparecem sozinhos.",
         "Ainda em beta: conte pra gente o que sua máquina faz e a gente não mostra."],
    "pt-pt": ["Funciona com qualquer impressora com Klipper + Moonraker — se o Mainsail ou o Fluidd abre, está feito.",
              "Mesma rede deste computador. O Moonraker responde na porta 7125.",
              "Os trocadores de filamento Happy Hare e AFC aparecem sozinhos.",
              "Ainda em beta: diz-nos o que a tua máquina faz e nós não mostramos."],
    pl: ["Działa z każdą drukarką na Klipper + Moonraker — jeśli otwiera się Mainsail albo Fluidd, jest dobrze.",
         "Ta sama sieć co ten komputer. Moonraker odpowiada na porcie 7125.",
         "Zmieniacze filamentu Happy Hare i AFC pojawią się same.",
         "Wciąż beta: powiedz nam, co robi twoja maszyna, a czego nie widzimy."],
    ru: ["Работает с любым принтером на Klipper + Moonraker — открывается Mainsail или Fluidd, значит всё ок.",
         "Та же сеть, что и у этого компьютера. Moonraker отвечает на порту 7125.",
         "Сменщики филамента Happy Hare и AFC появятся сами.",
         "Пока бета: расскажи, что умеет твоя машина, а мы не показываем."],
    nl: ["Werkt met elke printer met Klipper + Moonraker — opent Mainsail of Fluidd, dan zit je goed.",
         "Zelfde netwerk als deze computer. Moonraker antwoordt op poort 7125.",
         "Happy Hare- en AFC-filamentwisselaars verschijnen vanzelf.",
         "Nog in bèta: vertel ons wat jouw machine doet dat wij niet zien."],
    tr: ["Klipper + Moonraker çalıştıran her yazıcıyla olur — Mainsail ya da Fluidd açılıyorsa sorun yok.","Bu bilgisayarla aynı ağda olmalı. Moonraker 7125 portundan cevap verir.","Happy Hare ve AFC filament değiştiricileri kendiliğinden görünür.","Hâlâ beta: makinen bizim bilmediğimiz bir şey yapıyorsa söyle."],
  },
  klipperErrAuth: {
    en: "Moonraker wants an API key — add it in this printer's settings.",
    fr: "Moonraker réclame une clé API — ajoute-la dans les réglages de cette imprimante.",
    de: "Moonraker will einen API-Schlüssel — trag ihn in den Einstellungen dieses Druckers ein.",
    es: "Moonraker pide una clave API: añádela en los ajustes de esta impresora.",
    it: "Moonraker vuole una chiave API: aggiungila nelle impostazioni di questa stampante.",
    zh: "Moonraker 需要 API 密钥 —— 请在此打印机的设置中添加。",
    pt: "O Moonraker quer uma chave de API — adicione nas configurações desta impressora.",
    "pt-pt": "O Moonraker quer uma chave de API — junta-a nas definições desta impressora.",
    pl: "Moonraker chce klucza API — dodaj go w ustawieniach tej drukarki.",
    ru: "Moonraker хочет API-ключ — добавь его в настройках этого принтера.",
    nl: "Moonraker wil een API-sleutel — zet hem in de instellingen van deze printer.",
    tr: "Moonraker bir API anahtarı istiyor — bu yazıcının ayarlarına ekle.",
  },
  klipperErrKlippy: {
    en: "Moonraker is up, Klipper isn't ready yet: {{msg}}",
    fr: "Moonraker répond, Klipper n'est pas encore prêt : {{msg}}",
    de: "Moonraker läuft, Klipper ist noch nicht bereit: {{msg}}",
    es: "Moonraker responde, Klipper aún no está listo: {{msg}}",
    it: "Moonraker risponde, Klipper non è ancora pronto: {{msg}}",
    zh: "Moonraker 已在线，Klipper 尚未就绪：{{msg}}",
    pt: "O Moonraker responde, o Klipper ainda não está pronto: {{msg}}",
    "pt-pt": "O Moonraker responde, o Klipper ainda não está pronto: {{msg}}",
    pl: "Moonraker działa, Klipper jeszcze nie gotowy: {{msg}}",
    ru: "Moonraker на связи, Klipper ещё не готов: {{msg}}",
    nl: "Moonraker draait, Klipper is nog niet klaar: {{msg}}",
    tr: "Moonraker ayakta, Klipper henüz hazır değil: {{msg}}",
  },
  // Filament memory: the TigerTag macro installer (macro-install.js) and its line on the filament card.
  klipperMemCta: { en: "Make each extruder remember its spool.", fr: "Que chaque buse retienne sa bobine.", de: "Jeder Extruder soll sich seine Spule merken.", es: "Que cada extrusor recuerde su bobina.", it: "Fai ricordare a ogni estrusore la sua bobina.", zh: "让每个挤出头记住自己的料盘。", pt: "Faça cada extrusora lembrar do seu carretel.", "pt-pt": "Faz cada extrusora lembrar-se da sua bobina.", pl: "Niech każdy ekstruder pamięta swoją szpulę.", ru: "Пусть каждый экструдер помнит свою катушку.", nl: "Laat elke extruder zijn spoel onthouden.", tr: "Her ekstrüder kendi makarasını hatırlasın." },
  klipperMemEnable: { en: "Turn on", fr: "Activer", de: "Einschalten", es: "Activar", it: "Attiva", zh: "开启", pt: "Ativar", "pt-pt": "Ativar", pl: "Włącz", ru: "Включить", nl: "Aanzetten", tr: "Aç" },
  klipperMemTitle: { en: "Filament memory", fr: "Mémoire filament", de: "Filamentgedächtnis", es: "Memoria de filamento", it: "Memoria filamento", zh: "耗材记忆", pt: "Memória de filamento", "pt-pt": "Memória de filamento", pl: "Pamięć filamentu", ru: "Память филамента", nl: "Filamentgeheugen", tr: "Filament hafızası" },
  klipperMemText: { en: "Each extruder remembers its spool: material, brand, colour. Studio, your TigerSpool, Mainsail and Fluidd all see it.", fr: "Chaque buse retient sa bobine : matière, marque, couleur. Studio, ton TigerSpool, Mainsail et Fluidd la voient tous.", de: "Jeder Extruder merkt sich seine Spule: Material, Marke, Farbe. Studio, dein TigerSpool, Mainsail und Fluidd sehen sie alle.", es: "Cada extrusor recuerda su bobina: material, marca, color. Studio, tu TigerSpool, Mainsail y Fluidd la ven todos.", it: "Ogni estrusore ricorda la sua bobina: materiale, marca, colore. Studio, il tuo TigerSpool, Mainsail e Fluidd la vedono tutti.", zh: "每个挤出头记住自己的料盘：材料、品牌、颜色。Studio、你的 TigerSpool、Mainsail 和 Fluidd 都能看到。", pt: "Cada extrusora lembra do seu carretel: material, marca, cor. O Studio, seu TigerSpool, o Mainsail e o Fluidd veem tudo.", "pt-pt": "Cada extrusora lembra-se da sua bobina: material, marca, cor. O Studio, o teu TigerSpool, o Mainsail e o Fluidd veem tudo.", pl: "Każdy ekstruder pamięta swoją szpulę: materiał, markę, kolor. Studio, twój TigerSpool, Mainsail i Fluidd widzą to wszyscy.", ru: "Каждый экструдер помнит свою катушку: материал, бренд, цвет. Это видят Studio, твой TigerSpool, Mainsail и Fluidd.", nl: "Elke extruder onthoudt zijn spoel: materiaal, merk, kleur. Studio, je TigerSpool, Mainsail en Fluidd zien het allemaal.", tr: "Her ekstrüder makarasını hatırlar: malzeme, marka, renk. Studio, TigerSpool'un, Mainsail ve Fluidd hepsi görür." },
  klipperMemStepCheck: { en: "Check the printer is free", fr: "Vérifier que l'imprimante est libre", de: "Prüfen, ob der Drucker frei ist", es: "Comprobar que la impresora está libre", it: "Verificare che la stampante sia libera", zh: "检查打印机是否空闲", pt: "Verificar se a impressora está livre", "pt-pt": "Verificar se a impressora está livre", pl: "Sprawdzić, czy drukarka jest wolna", ru: "Проверить, что принтер свободен", nl: "Controleren of de printer vrij is", tr: "Yazıcının boşta olduğunu kontrol et" },
  klipperMemStepBackup: { en: "Back up printer.cfg", fr: "Sauvegarder printer.cfg", de: "printer.cfg sichern", es: "Guardar una copia de printer.cfg", it: "Salvare una copia di printer.cfg", zh: "备份 printer.cfg", pt: "Fazer backup do printer.cfg", "pt-pt": "Fazer cópia do printer.cfg", pl: "Zrobić kopię printer.cfg", ru: "Сделать копию printer.cfg", nl: "printer.cfg back-uppen", tr: "printer.cfg dosyasını yedekle" },
  klipperMemStepMacro: { en: "Add the TigerTag macro (tigertag.cfg)", fr: "Ajouter la macro TigerTag (tigertag.cfg)", de: "Das TigerTag-Makro hinzufügen (tigertag.cfg)", es: "Añadir la macro TigerTag (tigertag.cfg)", it: "Aggiungere la macro TigerTag (tigertag.cfg)", zh: "添加 TigerTag 宏（tigertag.cfg）", pt: "Adicionar a macro TigerTag (tigertag.cfg)", "pt-pt": "Adicionar a macro TigerTag (tigertag.cfg)", pl: "Dodać makro TigerTag (tigertag.cfg)", ru: "Добавить макрос TigerTag (tigertag.cfg)", nl: "De TigerTag-macro toevoegen (tigertag.cfg)", tr: "TigerTag makrosunu ekle (tigertag.cfg)" },
  klipperMemStepInclude: { en: "Hook it into printer.cfg", fr: "La brancher dans printer.cfg", de: "In printer.cfg einbinden", es: "Conectarla en printer.cfg", it: "Collegarla in printer.cfg", zh: "在 printer.cfg 中引入", pt: "Ligá-la no printer.cfg", "pt-pt": "Ligá-la no printer.cfg", pl: "Podpiąć je w printer.cfg", ru: "Подключить его в printer.cfg", nl: "Hem in printer.cfg koppelen", tr: "printer.cfg dosyasına bağla" },
  klipperMemStepRestart: { en: "Restart Klipper", fr: "Redémarrer Klipper", de: "Klipper neu starten", es: "Reiniciar Klipper", it: "Riavviare Klipper", zh: "重启 Klipper", pt: "Reiniciar o Klipper", "pt-pt": "Reiniciar o Klipper", pl: "Zrestartować Klippera", ru: "Перезапустить Klipper", nl: "Klipper herstarten", tr: "Klipper'ı yeniden başlat" },
  klipperMemStepVerify: { en: "Check the macro answers", fr: "Vérifier que la macro répond", de: "Prüfen, ob das Makro antwortet", es: "Comprobar que la macro responde", it: "Verificare che la macro risponda", zh: "检查宏是否响应", pt: "Verificar se a macro responde", "pt-pt": "Verificar se a macro responde", pl: "Sprawdzić, czy makro odpowiada", ru: "Проверить, что макрос отвечает", nl: "Controleren of de macro antwoordt", tr: "Makronun cevap verdiğini kontrol et" },
  klipperMemNote: { en: "Klipper restarts once (about ten seconds). Not while it prints.", fr: "Klipper redémarre une fois (une dizaine de secondes). Jamais pendant une impression.", de: "Klipper startet einmal neu (etwa zehn Sekunden). Nie während eines Drucks.", es: "Klipper se reinicia una vez (unos diez segundos). Nunca durante una impresión.", it: "Klipper si riavvia una volta (una decina di secondi). Mai durante una stampa.", zh: "Klipper 会重启一次（约十秒）。打印时不会进行。", pt: "O Klipper reinicia uma vez (uns dez segundos). Nunca durante uma impressão.", "pt-pt": "O Klipper reinicia uma vez (uns dez segundos). Nunca durante uma impressão.", pl: "Klipper zrestartuje się raz (około dziesięciu sekund). Nigdy w trakcie druku.", ru: "Klipper перезапустится один раз (секунд десять). Никогда во время печати.", nl: "Klipper herstart één keer (zo'n tien seconden). Nooit tijdens een print.", tr: "Klipper bir kez yeniden başlar (on saniye kadar). Baskı sırasında değil." },
  klipperMemInstall: { en: "Install", fr: "Installer", de: "Installieren", es: "Instalar", it: "Installa", zh: "安装", pt: "Instalar", "pt-pt": "Instalar", pl: "Zainstaluj", ru: "Установить", nl: "Installeren", tr: "Kur" },
  klipperMemInstalling: { en: "Installing…", fr: "Installation…", de: "Wird installiert…", es: "Instalando…", it: "Installazione…", zh: "正在安装…", pt: "Instalando…", "pt-pt": "A instalar…", pl: "Instalowanie…", ru: "Установка…", nl: "Bezig met installeren…", tr: "Kuruluyor…" },
  klipperMemRetry: { en: "Try again", fr: "Réessayer", de: "Nochmal versuchen", es: "Reintentar", it: "Riprova", zh: "重试", pt: "Tentar de novo", "pt-pt": "Tentar outra vez", pl: "Spróbuj ponownie", ru: "Ещё раз", nl: "Opnieuw proberen", tr: "Tekrar dene" },
  klipperMemManualBtn: { en: "Do it by hand", fr: "Le faire à la main", de: "Von Hand machen", es: "Hacerlo a mano", it: "Farlo a mano", zh: "手动操作", pt: "Fazer à mão", "pt-pt": "Fazer à mão", pl: "Zrobić ręcznie", ru: "Сделать вручную", nl: "Met de hand doen", tr: "Elle yap" },
  klipperMemDoneTitle: { en: "Filament memory is on", fr: "La mémoire filament est active", de: "Das Filamentgedächtnis ist an", es: "La memoria de filamento está activa", it: "La memoria filamento è attiva", zh: "耗材记忆已开启", pt: "A memória de filamento está ativa", "pt-pt": "A memória de filamento está ativa", pl: "Pamięć filamentu działa", ru: "Память филамента включена", nl: "Het filamentgeheugen staat aan", tr: "Filament hafızası açık" },
  klipperMemDoneText: { en: "Click an extruder to give it its spool.", fr: "Clique sur une buse pour lui donner sa bobine.", de: "Klick auf einen Extruder, um ihm seine Spule zu geben.", es: "Haz clic en un extrusor para darle su bobina.", it: "Clicca su un estrusore per dargli la sua bobina.", zh: "点击一个挤出头，给它指定料盘。", pt: "Clique numa extrusora para lhe dar o carretel.", "pt-pt": "Clica numa extrusora para lhe dar a bobina.", pl: "Kliknij ekstruder, żeby dać mu jego szpulę.", ru: "Нажми на экструдер, чтобы задать ему катушку.", nl: "Klik op een extruder om hem zijn spoel te geven.", tr: "Bir ekstrüdere tıkla, makarasını ver." },
  klipperMemDone: { en: "Done", fr: "Terminé", de: "Fertig", es: "Listo", it: "Fatto", zh: "完成", pt: "Pronto", "pt-pt": "Concluído", pl: "Gotowe", ru: "Готово", nl: "Klaar", tr: "Tamam" },
  klipperMemErrOffline: { en: "The printer isn't answering. Check it's on and on the network, then try again.", fr: "L'imprimante ne répond pas. Vérifie qu'elle est allumée et sur le réseau, puis réessaie.", de: "Der Drucker antwortet nicht. Prüf, ob er an und im Netzwerk ist, dann nochmal.", es: "La impresora no responde. Comprueba que está encendida y en la red, y vuelve a intentarlo.", it: "La stampante non risponde. Controlla che sia accesa e in rete, poi riprova.", zh: "打印机没有响应。请确认它已开机并连上网络，然后重试。", pt: "A impressora não responde. Veja se está ligada e na rede, e tente de novo.", "pt-pt": "A impressora não responde. Vê se está ligada e na rede, e tenta outra vez.", pl: "Drukarka nie odpowiada. Sprawdź, czy jest włączona i w sieci, i spróbuj ponownie.", ru: "Принтер не отвечает. Проверь, что он включён и в сети, и попробуй ещё раз.", nl: "De printer antwoordt niet. Kijk of hij aan staat en op het netwerk zit, en probeer opnieuw.", tr: "Yazıcı cevap vermiyor. Açık ve ağda olduğunu kontrol et, sonra tekrar dene." },
  klipperMemErrPrinting: { en: "It's printing. Try again once the print is done.", fr: "Elle imprime. Réessaie quand l'impression est finie.", de: "Er druckt gerade. Versuch es nach dem Druck nochmal.", es: "Está imprimiendo. Vuelve a intentarlo cuando termine la impresión.", it: "Sta stampando. Riprova quando la stampa è finita.", zh: "正在打印。打印完成后再试。", pt: "Ela está imprimindo. Tente de novo quando a impressão terminar.", "pt-pt": "Está a imprimir. Tenta outra vez quando a impressão terminar.", pl: "Drukuje. Spróbuj ponownie po zakończeniu druku.", ru: "Идёт печать. Попробуй, когда она закончится.", nl: "Hij is aan het printen. Probeer opnieuw als de print klaar is.", tr: "Baskı yapıyor. Baskı bitince tekrar dene." },
  klipperMemErrReadonly: { en: "This printer won't let Studio touch its config. Three steps by hand, below.", fr: "Cette imprimante ne laisse pas Studio toucher à sa config. Trois étapes à la main, juste en dessous.", de: "Dieser Drucker lässt Studio nicht an seine Config. Drei Schritte von Hand, gleich unten.", es: "Esta impresora no deja que Studio toque su configuración. Tres pasos a mano, justo debajo.", it: "Questa stampante non lascia toccare la sua config a Studio. Tre passi a mano, qui sotto.", zh: "这台打印机不允许 Studio 修改配置。下面是三步手动操作。", pt: "Esta impressora não deixa o Studio mexer na configuração. Três passos à mão, logo abaixo.", "pt-pt": "Esta impressora não deixa o Studio mexer na configuração. Três passos à mão, logo abaixo.", pl: "Ta drukarka nie pozwala Studio ruszać swojej konfiguracji. Trzy kroki ręcznie, poniżej.", ru: "Этот принтер не даёт Studio менять конфиг. Три шага вручную — ниже.", nl: "Deze printer laat Studio niet aan zijn config komen. Drie stappen met de hand, hieronder.", tr: "Bu yazıcı Studio'nun ayarlarına dokunmasına izin vermiyor. Aşağıda elle üç adım var." },
  klipperMemErrWrite: { en: "Studio couldn't write the file ({{why}}).", fr: "Studio n'a pas pu écrire le fichier ({{why}}).", de: "Studio konnte die Datei nicht schreiben ({{why}}).", es: "Studio no pudo escribir el archivo ({{why}}).", it: "Studio non è riuscito a scrivere il file ({{why}}).", zh: "Studio 无法写入文件（{{why}}）。", pt: "O Studio não conseguiu gravar o arquivo ({{why}}).", "pt-pt": "O Studio não conseguiu gravar o ficheiro ({{why}}).", pl: "Studio nie mogło zapisać pliku ({{why}}).", ru: "Studio не смог записать файл ({{why}}).", nl: "Studio kon het bestand niet schrijven ({{why}}).", tr: "Studio dosyayı yazamadı ({{why}})." },
  klipperMemErrKlipper: { en: "Klipper didn't like the new config: {{why}}", fr: "Klipper n'a pas aimé la nouvelle config : {{why}}", de: "Klipper mochte die neue Config nicht: {{why}}", es: "A Klipper no le gustó la nueva configuración: {{why}}", it: "A Klipper non è piaciuta la nuova config: {{why}}", zh: "Klipper 不接受新配置：{{why}}", pt: "O Klipper não gostou da nova configuração: {{why}}", "pt-pt": "O Klipper não gostou da nova configuração: {{why}}", pl: "Klipperowi nie spodobała się nowa konfiguracja: {{why}}", ru: "Klipper не принял новый конфиг: {{why}}", nl: "Klipper vond de nieuwe config niks: {{why}}", tr: "Klipper yeni ayarları beğenmedi: {{why}}" },
  klipperMemErrTimeout: { en: "Klipper took too long to come back.", fr: "Klipper a mis trop de temps à revenir.", de: "Klipper hat zu lange gebraucht, um wiederzukommen.", es: "Klipper tardó demasiado en volver.", it: "Klipper ci ha messo troppo a tornare.", zh: "Klipper 恢复时间过长。", pt: "O Klipper demorou demais para voltar.", "pt-pt": "O Klipper demorou demasiado a voltar.", pl: "Klipper za długo nie wracał.", ru: "Klipper слишком долго не возвращался.", nl: "Klipper deed er te lang over om terug te komen.", tr: "Klipper'ın geri dönmesi çok uzun sürdü." },
  klipperMemErrMissing: { en: "Klipper restarted, but the macro isn't there.", fr: "Klipper a redémarré, mais la macro n'est pas là.", de: "Klipper ist neu gestartet, aber das Makro fehlt.", es: "Klipper se reinició, pero la macro no está.", it: "Klipper si è riavviato, ma la macro non c'è.", zh: "Klipper 已重启，但宏不在。", pt: "O Klipper reiniciou, mas a macro não está lá.", "pt-pt": "O Klipper reiniciou, mas a macro não está lá.", pl: "Klipper się zrestartował, ale makra nie ma.", ru: "Klipper перезапустился, но макроса нет.", nl: "Klipper is herstart, maar de macro is er niet.", tr: "Klipper yeniden başladı ama makro ortada yok." },
  klipperMemRestored: { en: "printer.cfg is back exactly as it was.", fr: "printer.cfg est revenu exactement comme avant.", de: "printer.cfg ist wieder genau wie vorher.", es: "printer.cfg ha vuelto exactamente como estaba.", it: "printer.cfg è tornato esattamente com'era.", zh: "printer.cfg 已完全恢复原样。", pt: "O printer.cfg voltou exatamente como era.", "pt-pt": "O printer.cfg voltou exatamente como estava.", pl: "printer.cfg wrócił dokładnie do poprzedniej postaci.", ru: "printer.cfg вернулся ровно таким, каким был.", nl: "printer.cfg is weer precies zoals het was.", tr: "printer.cfg tam olarak eski haline döndü." },
  klipperMemManualTitle: { en: "By hand, in three steps", fr: "À la main, en trois étapes", de: "Von Hand, in drei Schritten", es: "A mano, en tres pasos", it: "A mano, in tre passi", zh: "手动操作，三步完成", pt: "À mão, em três passos", "pt-pt": "À mão, em três passos", pl: "Ręcznie, w trzech krokach", ru: "Вручную, в три шага", nl: "Met de hand, in drie stappen", tr: "Elle, üç adımda" },
  klipperMemManual1: { en: "Save tigertag.cfg on this computer.", fr: "Enregistre tigertag.cfg sur cet ordinateur.", de: "Speichere tigertag.cfg auf diesem Computer.", es: "Guarda tigertag.cfg en este ordenador.", it: "Salva tigertag.cfg su questo computer.", zh: "把 tigertag.cfg 保存到这台电脑。", pt: "Salve o tigertag.cfg neste computador.", "pt-pt": "Guarda o tigertag.cfg neste computador.", pl: "Zapisz tigertag.cfg na tym komputerze.", ru: "Сохрани tigertag.cfg на этот компьютер.", nl: "Bewaar tigertag.cfg op deze computer.", tr: "tigertag.cfg dosyasını bu bilgisayara kaydet." },
  klipperMemManualSave: { en: "Save tigertag.cfg", fr: "Enregistrer tigertag.cfg", de: "tigertag.cfg speichern", es: "Guardar tigertag.cfg", it: "Salva tigertag.cfg", zh: "保存 tigertag.cfg", pt: "Salvar tigertag.cfg", "pt-pt": "Guardar tigertag.cfg", pl: "Zapisz tigertag.cfg", ru: "Сохранить tigertag.cfg", nl: "tigertag.cfg bewaren", tr: "tigertag.cfg dosyasını kaydet" },
  klipperMemManual2: { en: "In Mainsail (Machine) or Fluidd (Configuration), upload it next to printer.cfg.", fr: "Dans Mainsail (Machine) ou Fluidd (Configuration), dépose-le à côté de printer.cfg.", de: "Lade sie in Mainsail (Machine) oder Fluidd (Configuration) neben printer.cfg hoch.", es: "En Mainsail (Machine) o Fluidd (Configuration), súbelo junto a printer.cfg.", it: "In Mainsail (Machine) o Fluidd (Configuration), caricalo accanto a printer.cfg.", zh: "在 Mainsail（Machine）或 Fluidd（Configuration）中，把它上传到 printer.cfg 旁边。", pt: "No Mainsail (Machine) ou no Fluidd (Configuration), envie-o para junto do printer.cfg.", "pt-pt": "No Mainsail (Machine) ou no Fluidd (Configuration), envia-o para junto do printer.cfg.", pl: "W Mainsail (Machine) albo Fluidd (Configuration) wgraj go obok printer.cfg.", ru: "В Mainsail (Machine) или Fluidd (Configuration) загрузи его рядом с printer.cfg.", nl: "Upload hem in Mainsail (Machine) of Fluidd (Configuration) naast printer.cfg.", tr: "Mainsail'de (Machine) ya da Fluidd'de (Configuration) printer.cfg'nin yanına yükle." },
  klipperMemManual3: { en: "Add this line at the top of printer.cfg, then Save & restart:", fr: "Ajoute cette ligne en haut de printer.cfg, puis Save & restart :", de: "Füge diese Zeile oben in printer.cfg ein, dann Save & restart:", es: "Añade esta línea al principio de printer.cfg y luego Save & restart:", it: "Aggiungi questa riga in cima a printer.cfg, poi Save & restart:", zh: "在 printer.cfg 顶部加上这一行，然后点 Save & restart：", pt: "Adicione esta linha no topo do printer.cfg e depois Save & restart:", "pt-pt": "Adiciona esta linha no topo do printer.cfg e depois Save & restart:", pl: "Dodaj tę linię na górze printer.cfg, potem Save & restart:", ru: "Добавь эту строку в начало printer.cfg, затем Save & restart:", nl: "Zet deze regel bovenaan printer.cfg en daarna Save & restart:", tr: "printer.cfg dosyasının en üstüne bu satırı ekle, sonra Save & restart:" },
  klipperMemManualSeen: { en: "Studio spots it on its own once Klipper has restarted.", fr: "Studio la repère tout seul dès que Klipper a redémarré.", de: "Studio erkennt es von selbst, sobald Klipper neu gestartet ist.", es: "Studio la detecta solo en cuanto Klipper se reinicia.", it: "Studio la trova da solo appena Klipper si è riavviato.", zh: "Klipper 重启后，Studio 会自动发现它。", pt: "O Studio a encontra sozinho assim que o Klipper reiniciar.", "pt-pt": "O Studio encontra-a sozinho assim que o Klipper reiniciar.", pl: "Studio samo to wykryje, gdy Klipper się zrestartuje.", ru: "Studio сам его заметит, как только Klipper перезапустится.", nl: "Studio ziet het vanzelf zodra Klipper herstart is.", tr: "Klipper yeniden başlayınca Studio bunu kendisi fark eder." },
  klipperMemToastOk: { en: "Filament memory is on for {{name}}.", fr: "La mémoire filament est active sur {{name}}.", de: "Das Filamentgedächtnis ist an für {{name}}.", es: "La memoria de filamento está activa en {{name}}.", it: "La memoria filamento è attiva su {{name}}.", zh: "{{name}} 的耗材记忆已开启。", pt: "A memória de filamento está ativa em {{name}}.", "pt-pt": "A memória de filamento está ativa em {{name}}.", pl: "Pamięć filamentu działa na {{name}}.", ru: "Память филамента включена на {{name}}.", nl: "Het filamentgeheugen staat aan op {{name}}.", tr: "Filament hafızası açıldı: {{name}}." },
  klipperMemToastFail: { en: "Filament memory couldn't be turned on for {{name}}.", fr: "La mémoire filament n'a pas pu être activée sur {{name}}.", de: "Das Filamentgedächtnis ließ sich für {{name}} nicht einschalten.", es: "No se pudo activar la memoria de filamento en {{name}}.", it: "Non è stato possibile attivare la memoria filamento su {{name}}.", zh: "无法为 {{name}} 开启耗材记忆。", pt: "Não deu para ativar a memória de filamento em {{name}}.", "pt-pt": "Não foi possível ativar a memória de filamento em {{name}}.", pl: "Nie udało się włączyć pamięci filamentu na {{name}}.", ru: "Не удалось включить память филамента на {{name}}.", nl: "Het filamentgeheugen kon niet aan op {{name}}.", tr: "Filament hafızası açılamadı: {{name}}." },
  klipperErrCommand: {
    en: "The printer didn't take that one. Try again in a moment.",
    fr: "L'imprimante n'a pas voulu de celle-là. Réessaie dans un instant.",
    de: "Der Drucker wollte das nicht. Versuch's gleich nochmal.",
    es: "La impresora no aceptó esa. Prueba otra vez en un momento.",
    it: "La stampante non l'ha presa. Riprova tra un attimo.",
    zh: "打印机没接受这条指令，稍后再试。",
    pt: "A impressora não aceitou essa. Tente de novo daqui a pouco.",
    "pt-pt": "A impressora não aceitou essa. Tenta outra vez daqui a pouco.",
    pl: "Drukarka tego nie przyjęła. Spróbuj za chwilę.",
    ru: "Принтер это не принял. Попробуй чуть позже.",
    nl: "De printer pikte die niet. Probeer het zo nog eens.",
    tr: "Yazıcı bunu kabul etmedi. Birazdan tekrar dene.",
  },
};

registerPrinterPlugin({
  id: BRAND,
  meta, schema, helper,
  css: new URL('klipper.css', HERE).href,
  models: new URL('models.json', HERE).href,
  logo: true,
  renderLogo: renderKlipperLogo,
  i18n,
  // ARP MAC only (a Pi has no printer serial worth matching); see identity.js.
  identity: { field: "macAddress", fromDiscovery: () => null, probe: async () => null },

  // Lifecycle — called generically by the host.
  key: klipperKey,
  getConn: klipperGetConn,
  isOnline: klipperIsOnline,
  connect: p => { if (p?.ip) klipperConnect(p); },
  disconnect: p => klipperDisconnect(typeof p === "string" ? p : klipperKey(p)),
  reconnect: p => { klipperDisconnect(klipperKey(p)); if (p?.ip) klipperConnect(p); },
  ping: p => { if (p?.ip) klipperPing(p); },
  stopAll: () => { klipperDisconnectAll(); klipperCamStopAll(); },
  status: p => klipperGetConn(p)?.status ?? null,
  job,

  // UI — the host gives the live block the id `klipperLive`, the log `klipperLog`.
  renderLive: p => renderLiveInner(p),
  wireLive,
  renderLog: p => renderLogInner(p),
  logCount: p => klipperGetConn(p)?.log?.length || 0,
  renderOnlineBadge,
  renderCamBanner: (p, wall) => (wall ? renderKlipperCamWallBanner(p) : renderKlipperCamBanner(p)),
  hasCamera: klipperHasCamera,
  openAddFlow: openKlipperAddFlow,

  // Registry hooks shared with the hand-wired brands.
  controlJob: (p, a) => klipperJobControl(p, a === "stop" ? "stop" : a === "resume" ? "resume" : "pause"),
  getTempHtml: p => renderKlipperTempCard(klipperGetConn(p)),
  // What the menu bar monitor reads and may do (docs/MONITOR.md, printers/status.js).
  getTemps: p => {
    const d = klipperGetConn(p)?.data, x = d?.temps || {}, tools = x.tools || [];
    return { nozzles: tools.map(n => [n.cur, n.tgt, tools.length > 1 ? n.label : "", n.name === d?.activeTool]), bed: [x.bed, x.bedTarget], chamber: [x.chamber, x.chamberTarget] };
  },
  getLight: p => { const l = klipperGetConn(p)?.data?.lights || []; return l.length ? l.some(x => x.on) : null; },
  setLight: (p, on) => (klipperGetConn(p)?.data?.lights || []).forEach(l => { l.on = on; klipperSetLight(p, l, on); }),
  getStill: p => { const c = klipperGetConn(p)?.camera, url = c?.snapshot || c?.stream; return url ? { url } : null; },
  getSlots, getUnits,
  writeSlot: klipperWriteSlot,
  // #186 — the spool linked to a bay, written to it like the filament sheet does.
  // The record keys a bay by its slot key, or as the lone external arm.
  writeSlotFilament: (p, hw, fil) => {
    const key = hw.external ? klipperGetConn(p)?.data?.filaments?.[0]?.key : hw.slot;
    return key == null ? Promise.resolve({ ok: false, error: "no-slot" })
      : klipperWriteSlot(p, key, { material: fil.type, vendor: fil.vendor, subType: fil.snapSubType || "", color: fil.color });
  },
  renderJobCard: renderKlipperJobCard,
  renderTempCard: renderKlipperTempCard,
  renderFilamentCard: renderKlipperFilamentCard,
  renderSettingsWidget: schemaWidget(schema),
});
