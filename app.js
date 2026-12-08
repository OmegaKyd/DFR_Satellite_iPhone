/* DFR Satellite for iPhone: cases, evidence intake and custody, stored on the phone (IndexedDB).
 * Nothing is sent anywhere. Export builds a .dfritems file (DFR Manager's format version 1) on the phone and hands it
 * to the iOS share sheet (Mail, Save to Files, a cloud app) or downloads it. */
"use strict";
const APP_VERSION = "1.0.2";  // keep equal to VERSION in sw.js
const LISTS = {
  types: ["Etech", "CPU", "Storage Device", "SW Data", "Other"],
  storage: ["Loose Hard Drive", "External Hard Drive", "USB Flash Drive", "Memory Card", "Other"],
  cpu: ["Laptop", "Desktop", "Loose OS Hard Drive"],
  conditions: ["Good", "Scratched / Cracked", "Severely Cracked", "Not Working"],
  legal: ["Consent", "SW", "Implied Consent", "Parole", "Preserved GK"],
  priorities: ["Low", "Normal", "High", "Critical"],
  statuses: ["Open", "Closed"],
  roles: ["Investigator", "Assisting"],
  actions: ["Intake", "Transfer", "Release", "Return"],
  scales: ["GB", "TB", "MB"],
};
// The case Crime list: exactly DFR Manager 1.0.34's CRIMES (the DFR Tracker list), same order. Not user-editable there
// either. DFR Manager's .dfritems import creates a new case through its save_case, which refuses any other crime, so
// DFR Satellite offers only these (plus blank). The laptop app's tests/test_crime.py checks both lists against DFR Manager affd806.
const CRIMES = [
    "Aggravated Assault / Battery",
    "Aiding & Abetting / Accessory",
    "Arson",
    "Assault / Battery",
    "Assault w/ deadly weapon",
    "Attempted Murder",
    "Auto theft",
    "Bank Robbery",
    "Bomb Threats",
    "Bribery",
    "Burglary",
    "Check Larceny",
    "Child Abandonment",
    "Child Abuse",
    "Child Exploitation",
    "Child Pornography",
    "Commitment",
    "Computer Crime",
    "Conspiracy",
    "Credit / Debit Card Fraud",
    "Criminal Contempt",
    "CSAM (Child Sexual Abuse Materials)",
    "Cyber Bullying",
    "Cyber Fraud Task Force",
    "Cyber Stalking",
    "Cyber Threats",
    "Distracted / Reckless Driver",
    "Disorderly Conduct",
    "Disturbing the Peace",
    "Domestic Violence",
    "Drugs",
    "DUI / DWI",
    "Elder abuse",
    "Embezzlement",
    "Extortion",
    "False ID",
    "False Imprisonment",
    "Financial Schemes",
    "Firearms Violation",
    "Fraud Cyber",
    "Fraud General",
    "Fugitive",
    "Harassment",
    "Hate Crimes",
    "Homicide",
    "Human Trafficking",
    "Identity Theft",
    "Illegal gambling",
    "Indecent Exposure",
    "Insurance Fraud",
    "Kidnapping",
    "Lewd & Lascivious Acts",
    "Manslaughter: Involuntary",
    "Manslaughter: Voluntary",
    "Money Laundering",
    "Murder",
    "Network Intrusion",
    "Non Check Forgery",
    "Perjury",
    "Police Involved Shooting",
    "Probation Violation",
    "Prostitution",
    "Public Corruption",
    "Public Intoxication",
    "Racketeering / RICO",
    "Rape",
    "Robbery",
    "Securities Fraud",
    "Sexual Assault",
    "Shoplifting",
    "Skimming",
    "Smuggling",
    "Solicitation",
    "Solicitation of a Minor",
    "Stalking",
    "Suicide",
    "Suspicious Death",
    "Suspicious Circumstances - Criminal Act to be Determined",
    "Tax Evasion / Fraud",
    "Theft / Larceny",
    "Vehicle Forensics",
    "Vandalism",
    "Voyeurism",
    "White Collar Crimes",
    "Wire Fraud",
];

const CASE_FIELDS = ["case_number", "status", "priority", "examiner_role", "request_agency", "request_city", "request_officer_title",
  "request_officer_name", "request_date", "crime", "icac", "suspect_name", "exam_notes"];
const ITEM_FIELDS = ["evidence_number", "evidence_type", "other_type", "agency_number", "priority", "owner", "legal", "make", "model",
  "color", "phone_number", "serial", "imei", "volume", "scale", "display_name", "account_identifier", "carrier", "os_version",
  "airplane_mode", "password", "brute_force", "device_type", "device_condition", "memory_card", "card_make", "card_capacity",
  "card_scale", "sim_card", "iccid", "provider", "notes"];

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const pad = (n) => String(n).padStart(2, "0");
const nowStamp = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const today = () => nowStamp().slice(0, 10);
const showDate = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ""); return m ? `${Number(m[2])}/${Number(m[3])}/${m[1]}` : ""; };
const randomHex = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => pad(b.toString(16))).join("").slice(0, n);

// ---------- storage (IndexedDB) ----------
let db;
function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("dfr-satellite", 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore("cases", { keyPath: "id", autoIncrement: true });
      d.createObjectStore("items", { keyPath: "id", autoIncrement: true }).createIndex("case_id", "case_id");
      d.createObjectStore("custody", { keyPath: "id", autoIncrement: true }).createIndex("item_id", "item_id");
      d.createObjectStore("settings", { keyPath: "key" });
      d.createObjectStore("exports", { keyPath: "id", autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function tx(stores, mode, work) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let result;
    Promise.resolve(work(t)).then((r) => { result = r; }, (e) => { try { t.abort(); } catch (_) { /* already done */ } reject(e); });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error("Not saved."));
  });
}
const req = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const getAll = (store) => tx([store], "readonly", (t) => req(t.objectStore(store).getAll()));

const data = { cases: [], items: [], custody: [], settings: {}, exports: [] };
async function load() {
  const [cases, items, custody, settings, exports] = await Promise.all(["cases", "items", "custody", "settings", "exports"].map(getAll));
  Object.assign(data, { cases, items, custody, exports, settings: Object.fromEntries(settings.map((s) => [s.key, s.value])) });
}
async function setSetting(key, value) { await tx(["settings"], "readwrite", (t) => req(t.objectStore("settings").put({ key, value }))); data.settings[key] = value; }

// ---------- model ----------
const caseById = (id) => data.cases.find((c) => c.id === id);
const itemById = (id) => data.items.find((i) => i.id === id);
const caseItems = (caseId) => data.items.filter((i) => i.case_id === caseId).sort((a, b) => a.evidence_number.localeCompare(b.evidence_number, undefined, { numeric: true }));
const itemCustody = (itemId) => data.custody.filter((c) => c.item_id === itemId).sort((a, b) => (a.at + a.created).localeCompare(b.at + b.created));
function itemState(it) {
  if (!it.exported_at) return "Not Exported";
  if ((it.updated || "") > it.exported_at) return "Changed Since Export";
  return "Exported " + showDate(it.exported_at);
}
function caseState(caseId) {
  const items = caseItems(caseId);
  if (!items.length) return "No Items";
  const states = items.map(itemState);
  if (states.every((s) => s.startsWith("Exported"))) return "Exported " + showDate(items.map((i) => i.exported_at).sort().pop());
  if (states.includes("Changed Since Export")) return "Changed Since Export";
  if (states.some((s) => s.startsWith("Exported"))) return "Partly Exported";
  return "Not Exported";
}
const unexported = () => data.items.filter((i) => !itemState(i).startsWith("Exported"));
const itemLabel = (it) => (it.evidence_type === "SW Data" ? [it.provider, it.account_identifier] : [it.make, it.model]).filter(Boolean).join(" ") || it.other_type || it.device_type || "";
function pill(text, cls = "") { return text ? `<span class="pill ${cls}">${esc(text)}</span>` : ""; }
const exportPill = (s) => pill(s, s.startsWith("Exported") ? "done" : s === "No Items" ? "" : "warn");

async function saveCase(values, id) {
  const number = (values.case_number || "").trim();
  if (!number) throw new Error("Enter the case number.");
  if (data.cases.some((c) => c.case_number.toLowerCase() === number.toLowerCase() && c.id !== id)) throw new Error(`The case number ${number} is already here.`);
  if (values.crime && !CRIMES.includes(values.crime)) throw new Error("Crime must come from the DFR Tracker list.");
  const stamp = nowStamp();
  const existing = id ? caseById(id) : null;
  const row = { ...(existing || { status: "Open", priority: "Normal", icac: "No", examiner: data.settings.examiner_name || "", created: stamp }), ...values, case_number: number, updated: stamp };
  return tx(["cases", "items"], "readwrite", async (t) => {
    const newId = await req(t.objectStore("cases").put(row));
    if (existing && existing.icac !== row.icac) {  // the items follow the case's ICAC flag, as in DFR Manager
      for (const it of data.items.filter((i) => i.case_id === id)) t.objectStore("items").put({ ...it, icac: row.icac, updated: stamp });
    }
    return newId;
  });
}
async function saveItem(values, caseId, id) {
  const number = (values.evidence_number || "").trim();
  if (!number) throw new Error("Type the DFR number (one you know is open on the desk).");
  if (/[\\/:*?"<>|]/.test(number)) throw new Error('A DFR number cannot contain \\ / : * ? " < > |');
  if (data.items.some((i) => i.evidence_number.toLowerCase() === number.toLowerCase() && i.id !== id)) throw new Error(`The DFR number ${number} is already used here.`);
  const c = caseById(caseId);
  const stamp = nowStamp();
  const existing = id ? itemById(id) : null;
  const row = { ...(existing || { created: stamp, status: "Open", exported_at: "" }), ...values, evidence_number: number, case_id: caseId, icac: c.icac || "No", updated: stamp };
  return tx(["items"], "readwrite", (t) => req(t.objectStore("items").put(row)));
}
async function recordCustody(itemIds, values) {
  if (!itemIds.length) throw new Error("Pick at least one item.");
  if (!LISTS.actions.includes(values.action)) throw new Error("Choose the action.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.at || "")) throw new Error("Choose the date.");
  const stamp = nowStamp();
  const txn = "p" + randomHex(10);
  await tx(["custody", "items"], "readwrite", (t) => {
    for (const id of itemIds) {
      t.objectStore("custody").add({ item_id: id, txn_id: txn, ...values, created: stamp });
      t.objectStore("items").put({ ...itemById(id), updated: stamp });
    }
  });
}
async function removeRows(store, ids) {
  await tx(["cases", "items", "custody"], "readwrite", (t) => {
    for (const id of ids) {
      if (store === "cases") {
        for (const it of data.items.filter((i) => i.case_id === id)) {
          t.objectStore("items").delete(it.id);
          data.custody.filter((c) => c.item_id === it.id).forEach((c) => t.objectStore("custody").delete(c.id));
        }
      }
      if (store === "items") data.custody.filter((c) => c.item_id === id).forEach((c) => t.objectStore("custody").delete(c.id));
      t.objectStore(store).delete(id);
    }
  });
}

// ---------- export ----------
function exportRows(itemIds) {
  const items = itemIds.map(itemById).filter(Boolean);
  const cases = [...new Set(items.map((i) => i.case_id))].map(caseById);
  const txns = new Map();
  for (const it of items) {
    for (const c of itemCustody(it.id)) {
      if (!txns.has(c.txn_id)) txns.set(c.txn_id, { txn: c.txn_id, action: c.action, at: c.at, from_person: c.from_person, from_agency: c.from_agency, to_person: c.to_person, to_agency: c.to_agency, notes: c.notes, created: c.created, items: [] });
      txns.get(c.txn_id).items.push(it.evidence_number);
    }
  }
  const caseNumber = new Map(cases.map((c) => [c.id, c.case_number]));
  return { cases, items: items.map((i) => ({ ...i, case_number: caseNumber.get(i.case_id) })), custody: [...txns.values()] };
}
function buildExport(itemIds, when = new Date()) {
  const rows = exportRows(itemIds);
  const source = { app: "DFR Satellite iPhone", version: APP_VERSION, id: data.settings.device_id || "", examiner: data.settings.examiner_name || "", agency: data.settings.agency || "" };
  const stamp = nowStamp(when);
  const manifest = DfrItems.buildManifest(rows.cases, rows.items, rows.custody, source, stamp);
  const bytes = DfrItems.zipBytes(manifest, when);
  const name = DfrItems.fileName(manifest.cases.map((c) => c.case_number), stamp.replace(/[-:]/g, "").replace(" ", "-"));
  return { manifest, bytes, name, stamp };
}
async function markExported(itemIds, built, how) {
  await tx(["items", "exports"], "readwrite", (t) => {
    for (const id of itemIds) t.objectStore("items").put({ ...itemById(id), exported_at: built.stamp });
    t.objectStore("exports").add({ at: built.stamp, file_name: built.name, items: built.manifest.items.length, custody: built.manifest.custody.length, how });
  });
  await pruneExportLog();
}

// ---------- export log (1.0.2: only the newest EXPORT_LOG_KEEP entries are kept) ----------
const EXPORT_LOG_KEEP = 10;
// Deletes export-log entries beyond the newest EXPORT_LOG_KEEP. The log is only a history list: the exported status of
// items and cases lives in items.exported_at, which this never touches. Returns how many entries were deleted.
async function pruneExportLog(keep = EXPORT_LOG_KEEP) {
  return tx(["exports"], "readwrite", async (t) => {
    const store = t.objectStore("exports");
    // request chaining only: awaiting a promise would let the transaction close before the deletes
    const keys = (await req(store.getAllKeys())).sort((a, b) => b - a);
    const old = keys.slice(keep);
    for (const k of old) store.delete(k);
    return old.length;
  });
}
async function clearExportLog() {
  return tx(["exports"], "readwrite", async (t) => {
    const store = t.objectStore("exports");
    const n = await req(store.count());
    store.clear();
    return n;
  });
}

// ---------- fully exported cases (1.0.2: "Delete Exported Cases") ----------
// A case counts as fully exported when it has at least one item and every item is "Exported ..." (exported, nothing
// changed since). Custody entries are written with their item, and adding one updates the item, so an item's state
// covers its custody. "No Items", "Not Exported", "Partly Exported" and "Changed Since Export" cases are kept.
const fullyExportedCases = () => data.cases.filter((c) => caseState(c.id).startsWith("Exported "))
  .sort((a, b) => a.case_number.localeCompare(b.case_number, undefined, { numeric: true }));

// ---------- confirm dialog (in the app's style; resolves true when the confirm button is pressed) ----------
function askConfirm({ title, body, confirmLabel, danger = false }) {
  return new Promise((resolve) => {
    const back = document.createElement("div");
    back.className = "dialog-back";
    back.innerHTML = `<div class="dialog" role="dialog" aria-modal="true" aria-labelledby="dlgTitle">
        <h3 id="dlgTitle">${esc(title)}</h3><div class="dialog-body">${body}</div>
        <div class="big"><button type="button" class="btn" data-dlg="no">Cancel</button>
        <button type="button" class="btn ${danger ? "danger-solid" : "solid"}" data-dlg="yes">${esc(confirmLabel)}</button></div></div>`;
    const done = (answer) => { back.remove(); resolve(answer); };
    back.addEventListener("click", (e) => {
      const b = e.target.closest("[data-dlg]");
      if (b) done(b.dataset.dlg === "yes");
      else if (e.target === back) done(false);
    });
    document.body.appendChild(back);
    back.querySelector('[data-dlg="no"]').focus();
  });
}

// ---------- Clear Cache (1.0.2) ----------
async function clearCache() {
  const online = navigator.onLine;
  const ok = await askConfirm({
    title: "Clear Cache",
    body: `<p>This clears the app files saved on this phone for offline use and the export log (Recent Exports).</p>
      <p>Kept: your settings, all cases, items and custody, and each item's exported status.</p>
      ${online ? "" : `<p class="warn-text"><b>You are offline.</b> The app needs internet to download its files again, so it may not open until you are online.</p>`}`,
    confirmLabel: "Clear Cache",
  });
  if (!ok) return;
  let cachesCleared = 0;
  if (window.caches) {
    const keys = await caches.keys();
    for (const k of keys) if (await caches.delete(k)) cachesCleared++;
  }
  const logCleared = await clearExportLog();
  await load();
  let again = "";
  if (online) {
    try {
      // ask the service worker to download the app files again into a fresh cache (no page reload)
      let reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : null;
      if (!reg && "serviceWorker" in navigator) reg = await navigator.serviceWorker.register("sw.js");
      const worker = reg && (reg.active || (await navigator.serviceWorker.ready).active);
      if (!worker) throw new Error("no service worker");
      const saved = await new Promise((resolve) => {
        const ch = new MessageChannel();
        const timer = setTimeout(() => resolve(false), 20000);
        ch.port1.onmessage = (e) => { clearTimeout(timer); resolve(!!(e.data && e.data.ok)); };
        worker.postMessage("recache", [ch.port2]);
      });
      if (!saved) throw new Error("recache failed");
      again = " App files downloaded again for offline use.";
    } catch (_) {
      again = " The app files could not be downloaded again; open the app online later.";
    }
  } else {
    again = " Connect to the internet and open the app again to download its files for offline use.";
  }
  toast(`Cache cleared: ${cachesCleared} saved file set${cachesCleared === 1 ? "" : "s"} and ${logCleared} export log entr${logCleared === 1 ? "y" : "ies"}.${again}`);
  render();
}

// ---------- Delete Exported Cases (1.0.2) ----------
async function deleteExportedCases() {
  const cases = fullyExportedCases();
  if (!cases.length) { toast("No fully exported cases to delete."); return; }
  const ids = new Set(cases.map((c) => c.id));
  const items = data.items.filter((i) => ids.has(i.case_id));
  const itemIds = new Set(items.map((i) => i.id));
  const custody = data.custody.filter((c) => itemIds.has(c.item_id));
  const ok = await askConfirm({
    title: "Delete Exported Cases",
    body: `<p>Delete ${cases.length} fully exported case${cases.length === 1 ? "" : "s"} from this phone, with ${items.length} item${items.length === 1 ? "" : "s"} and ${custody.length} custody entr${custody.length === 1 ? "y" : "ies"}?</p>
      <ul class="dialog-list">${cases.map((c) => `<li>${esc(c.case_number)} <span class="sub">${caseItems(c.id).length} item${caseItems(c.id).length === 1 ? "" : "s"}</span></li>`).join("")}</ul>
      <p>Cases that are not exported, partly exported or changed since export are kept. Your settings are kept.</p>
      <p class="warn-text"><b>This can't be undone.</b> Make sure DFR Manager has imported these cases.</p>`,
    confirmLabel: "Delete Exported Cases", danger: true,
  });
  if (!ok) return;
  await removeRows("cases", [...ids]);
  await load();
  toast(`Deleted ${cases.length} exported case${cases.length === 1 ? "" : "s"} (${items.length} item${items.length === 1 ? "" : "s"}) from this phone.`);
  render();
}
function download(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url; a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
// Called straight from the button tap (no awaits before navigator.share, which Safari needs).
function shareExport(itemIds) {
  let built;
  try { built = buildExport(itemIds); } catch (e) { toast(e.message, true); return; }
  const file = new File([built.bytes], built.name, { type: "application/octet-stream" });
  const done = async (how) => { await markExported(itemIds, built, how); await load(); toast(`Exported ${built.manifest.items.length} item${built.manifest.items.length === 1 ? "" : "s"} (${built.name}). Keep the file until the desk has imported it.`); render(); };
  if (navigator.canShare && navigator.share && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: built.name }).then(() => done("share"), (err) => {
      if (err && err.name === "AbortError") toast("Export cancelled. Nothing was marked exported.", true);
      else { download(file); done("download"); }
    });
  } else {
    download(file);
    done("download");
  }
}

// ---------- screens ----------
let route = [];
const go = (hash) => { location.hash = hash; };
function setNav(title, back, tab) {
  $("title").textContent = title;
  $("back").classList.toggle("invisible", !back);
  document.body.classList.toggle("has-back", !!back);
  if (back) { $("backLabel").textContent = back.label; $("back").onclick = () => go(back.hash); }
  document.querySelectorAll("#tabbar button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
}
function toast(text, bad = false) { const t = $("toast"); t.textContent = text; t.className = "toast" + (bad ? " bad" : ""); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add("hidden"), 5000); }
const opts = (list, chosen, blank = false) => (blank ? [""] : []).concat(list).map((v) => `<option value="${esc(v)}" ${v === (chosen ?? "") ? "selected" : ""}>${esc(v)}</option>`).join("");
const field = (id, label, value, extra = "") => `<div class="f"><label for="${id}">${label}</label><input id="${id}" value="${esc(value)}" ${extra}></div>`;
const select = (id, label, list, value, blank = true) => `<div class="f"><label for="${id}">${label}</label><select id="${id}">${opts(list, value, blank)}</select></div>`;
// Crime: DFR Manager's single-choice dropdown (blank + the DFR Tracker list, same order). A value saved before this
// version that is not on the list stays selectable (marked) so editing the case does not silently clear it; saving it
// is refused, as DFR Manager refuses it.
function crimeOptions(chosen) {
  const extra = chosen && !CRIMES.includes(chosen) ? `<option value="${esc(chosen)}" selected>${esc(chosen)} (Not On The DFR Tracker List)</option>` : "";
  return `<option value=""></option>${extra}${opts(CRIMES, chosen, false)}`;
}
const val = (id) => ($(id) ? $(id).value.trim() : "");
function reminderHtml() {
  const n = unexported().length;
  return n ? `<div class="reminder"><b>${n} item${n === 1 ? "" : "s"} not exported yet.</b> Your phone can clear website data. Export after each intake and keep the file until DFR Manager has imported it.
    <button type="button" class="btn solid" data-go="#/export">Export Items (.dfritems)</button></div>` : "";
}

function screenCases(view) {
  setNav("DFR Satellite", null, "cases");
  const filter = sessionStorage.getItem("caseFilter") || "Open";
  const cases = data.cases.filter((c) => filter === "All" || c.status === filter).sort((a, b) => (b.created || "").localeCompare(a.created || ""));
  view.innerHTML = `${reminderHtml()}
    ${data.settings.examiner_name ? "" : `<div class="reminder">Set your name in <b>Settings</b> first; it goes into each export.</div>`}
    <div class="seg">${["Open", "Closed", "All"].map((f) => `<button type="button" data-filter="${f}" class="${f === filter ? "on" : ""}">${f}</button>`).join("")}</div>
    ${cases.map((c) => {
      const items = caseItems(c.id);
      return `<button type="button" class="item ${c.icac === "Yes" ? "icac" : ""}" data-go="#/case/${c.id}"><div><div class="dfr">${esc(c.case_number)}</div>
        <div class="desc">${esc([c.crime, c.suspect_name, c.request_agency].filter(Boolean).join(" · ") || "No details yet")}</div>
        <div class="meta">${items.length} item${items.length === 1 ? "" : "s"} · ${exportPill(caseState(c.id))}</div></div><span class="chev">›</span></button>`;
    }).join("") || `<p class="empty">No ${filter === "All" ? "" : filter.toLowerCase() + " "}cases on this phone.</p>`}
    <div class="big"><button type="button" class="btn solid" data-go="#/case/new">＋ New Case</button></div>`;
  view.querySelectorAll("[data-filter]").forEach((b) => b.onclick = () => { sessionStorage.setItem("caseFilter", b.dataset.filter); render(); });
}

function screenCase(view, id) {
  const c = caseById(id);
  if (!c) return go("#/cases");
  const items = caseItems(id);
  const custodyCount = new Set(items.flatMap((i) => itemCustody(i.id).map((x) => x.txn_id))).size;
  setNav(c.case_number, { label: "Cases", hash: "#/cases" }, "cases");
  view.innerHTML = `<div class="card case-card ${c.icac === "Yes" ? "icac" : ""}">
      <div class="num">${esc(c.case_number)}</div>
      <div class="sub">${esc([c.crime, c.suspect_name, c.request_agency].filter(Boolean).join(" · "))}</div>
      <div class="pills">${pill(c.status, c.status === "Closed" ? "closed" : "open")}${c.icac === "Yes" ? pill("ICAC", "icac") : pill("Non-ICAC", "nonicac")}${exportPill(caseState(id))}</div>
    </div>
    <div class="sec"><span>Evidence Items (${items.length})</span><span>${custodyCount} custody entr${custodyCount === 1 ? "y" : "ies"}</span></div>
    ${items.map((it) => {
      const cust = itemCustody(it.id);
      const last = cust[cust.length - 1];
      return `<button type="button" class="item ${c.icac === "Yes" ? "icac" : ""}" data-go="#/item/${it.id}"><div><div class="dfr">${esc(it.evidence_number)}</div>
        <div class="desc">${esc([itemLabel(it), it.evidence_type].filter(Boolean).join(" · "))}</div>
        <div class="meta">${esc([it.owner ? "Owner: " + it.owner : "", last ? `${last.action} ${showDate(last.at)}` : "No custody yet"].filter(Boolean).join(" · "))} · ${exportPill(itemState(it))}</div></div><span class="chev">›</span></button>`;
    }).join("") || `<p class="empty">No evidence yet.</p>`}
    <div class="big"><button type="button" class="btn solid" data-go="#/case/${id}/item/new">＋ Add Evidence</button><button type="button" class="btn outline" data-go="#/case/${id}/custody">Record Custody</button></div>
    <div class="big"><button type="button" class="btn" data-go="#/case/${id}/export">Export Items (.dfritems)</button></div>
    <div class="big"><button type="button" class="btn" data-go="#/case/${id}/edit">View/Edit Case Info</button></div>`;
}

function screenCaseForm(view, id) {
  const c = id ? caseById(id) : {};
  if (id && !c) return go("#/cases");
  setNav(id ? "Edit Case" : "New Case", { label: id ? c.case_number : "Cases", hash: id ? `#/case/${id}` : "#/cases" }, "cases");
  view.innerHTML = `<form id="form">
    ${field("fCase", "Case Number", c.case_number, 'autocomplete="off" autocapitalize="characters"')}
    <div class="fgrid mt">${field("fDate", "Request Date", c.request_date || (id ? "" : today()), 'type="date"')}${select("fIcac", "ICAC", ["No", "Yes"], c.icac || "No", false)}</div>
    ${field("fAgency", "Request Agency", c.request_agency)}
    <div class="fgrid mt">${field("fOfficerTitle", "Officer Title", c.request_officer_title)}${field("fOfficer", "Officer Name", c.request_officer_name)}</div>
    <div class="fgrid mt"><div class="f"><label for="fCrime">Crime</label><select id="fCrime">${crimeOptions(c.crime)}</select></div>${field("fSuspect", "Suspect", c.suspect_name)}</div>
    <div class="fgrid mt">${field("fCity", "Request City", c.request_city)}${select("fRole", "Examiner Role", LISTS.roles, c.examiner_role)}</div>
    <div class="fgrid mt">${select("fStatus", "Status", LISTS.statuses, c.status || "Open", false)}${select("fPriority", "Priority", LISTS.priorities, c.priority || "Normal", false)}</div>
    <div class="f"><label for="fNotes">Notes</label><textarea id="fNotes">${esc(c.exam_notes)}</textarea></div>
    <p class="error hidden" id="err"></p>
    <div class="big"><button class="btn solid" type="submit">Save Case</button></div>
    ${id ? `<div class="big"><button class="btn danger" type="button" id="del">Remove Case From This Phone</button></div>` : ""}
  </form>`;
  $("form").onsubmit = async (e) => {
    e.preventDefault();
    const values = { case_number: val("fCase"), request_date: val("fDate"), icac: val("fIcac"), request_agency: val("fAgency"), request_officer_title: val("fOfficerTitle"),
      request_officer_name: val("fOfficer"), crime: val("fCrime"), suspect_name: val("fSuspect"), request_city: val("fCity"), examiner_role: val("fRole"),
      status: val("fStatus"), priority: val("fPriority"), exam_notes: val("fNotes") };
    try { const newId = await saveCase(values, id); await load(); go(`#/case/${newId}`); } catch (err) { $("err").textContent = err.message; $("err").classList.remove("hidden"); }
  };
  if (id) $("del").onclick = async () => {
    const left = caseItems(id).filter((i) => !itemState(i).startsWith("Exported")).length;
    if (!confirm(`Remove case ${c.case_number} and its items from this phone?${left ? `\n\n${left} item(s) are not exported yet.` : ""}`)) return;
    await removeRows("cases", [id]); await load(); go("#/cases");
  };
}

function typeFields(kind, it) {
  const f = (id, label, key, extra) => field(id, label, it[key], extra);
  const s = (id, label, key, list) => select(id, label, list, it[key]);
  const g = (...cells) => `<div class="fgrid mt">${cells.join("")}</div>`;
  if (kind === "Etech") return g(f("fMake", "Make", "make"), f("fModel", "Model", "model")) + g(f("fColor", "Color", "color"), f("fPhone", "Phone Number", "phone_number", 'inputmode="tel"'))
    + g(f("fSerial", "Serial Number", "serial", 'autocapitalize="characters"'), f("fImei", "IMEI", "imei", 'inputmode="numeric"'))
    + g(f("fVolume", "Device Capacity", "volume", 'inputmode="decimal"'), s("fScale", "Scale", "scale", LISTS.scales)) + g(f("fCarrier", "Carrier", "carrier"), f("fOs", "OS Version", "os_version"))
    + g(f("fDisplay", "Display Name", "display_name"), f("fAccount", "Account Identifier", "account_identifier"))
    + g(s("fAirplane", "Airplane Mode", "airplane_mode", ["Yes", "No"]), s("fCondition", "Condition", "device_condition", LISTS.conditions))
    + g(f("fPassword", "Password", "password", 'autocomplete="off" autocapitalize="off"'), s("fBrute", "Brute Force", "brute_force", ["Yes", "No"]))
    + g(s("fSim", "SIM Card", "sim_card", ["Yes", "No"]), f("fIccid", "ICCID", "iccid", 'inputmode="numeric"'))
    + g(s("fMemory", "Memory Card", "memory_card", ["Yes", "No"]), f("fCardMake", "Card Make", "card_make"))
    + g(f("fCardCapacity", "Card Volume", "card_capacity", 'inputmode="decimal"'), s("fCardScale", "Card Scale", "card_scale", LISTS.scales));
  if (kind === "CPU") return g(select("fDeviceType", "Device Type", LISTS.cpu, it.device_type || "Laptop", false), f("fMake", "Make", "make"))
    + g(f("fModel", "Model", "model"), f("fColor", "Color", "color")) + g(f("fSerial", "Serial Number", "serial", 'autocapitalize="characters"'), f("fOs", "OS Version", "os_version"))
    + f("fPassword", "Password", "password", 'autocomplete="off" autocapitalize="off"');
  if (kind === "Storage Device") return g(select("fDeviceType", "Device Type", LISTS.storage, it.device_type || "Loose Hard Drive", false), f("fMake", "Make", "make"))
    + g(f("fModel", "Model", "model"), f("fColor", "Color", "color")) + g(f("fVolume", "Capacity", "volume", 'inputmode="decimal"'), s("fScale", "Scale", "scale", LISTS.scales))
    + f("fSerial", "Serial Number", "serial", 'autocapitalize="characters"');
  if (kind === "SW Data") return f("fProvider", "Provider", "provider") + f("fAccount", "Account Identifier", "account_identifier", 'autocapitalize="off"') + f("fDisplay", "Display Name", "display_name");
  return f("fOtherType", "Other Type", "other_type") + g(f("fMake", "Make", "make"), f("fModel", "Model", "model")) + f("fSerial", "Serial Number", "serial", 'autocapitalize="characters"');
}
const FIELD_IDS = { make: "fMake", model: "fModel", color: "fColor", phone_number: "fPhone", serial: "fSerial", imei: "fImei", volume: "fVolume", scale: "fScale",
  carrier: "fCarrier", os_version: "fOs", display_name: "fDisplay", account_identifier: "fAccount", airplane_mode: "fAirplane", device_condition: "fCondition",
  password: "fPassword", brute_force: "fBrute", sim_card: "fSim", iccid: "fIccid", memory_card: "fMemory", card_make: "fCardMake", card_capacity: "fCardCapacity",
  card_scale: "fCardScale", device_type: "fDeviceType", provider: "fProvider", other_type: "fOtherType" };

function screenItemForm(view, caseId, id) {
  const it = id ? itemById(id) : {};
  if (id && !it) return go("#/cases");
  caseId = id ? it.case_id : caseId;
  const c = caseById(caseId);
  if (!c) return go("#/cases");
  const kind = it.evidence_type || sessionStorage.getItem("lastType") || "Etech";
  setNav(id ? it.evidence_number : "Add Evidence", { label: c.case_number, hash: `#/case/${caseId}` }, "cases");
  const cust = id ? itemCustody(id) : [];
  view.innerHTML = `<form id="form">
    <h2>${id ? "Edit Evidence" : "Add Evidence"}</h2>
    <div class="fgrid">${field("fDfr", "DFR", it.evidence_number, 'autocomplete="off" autocapitalize="characters" placeholder="DFR2026-001AB"')}${select("fType", "Type", LISTS.types, kind, false)}</div>
    <p class="hint">Type a DFR number you know is open on the desk. DFR Satellite does not hand out numbers.</p>
    <div class="fgrid mt">${field("fAgencyNumber", "Evidence Number", it.agency_number)}${select("fPriority", "Priority", LISTS.priorities, it.priority || "Normal", false)}</div>
    <div class="fgrid mt">${field("fOwner", "Owner", it.owner)}${select("fLegal", "Legal", LISTS.legal, it.legal)}</div>
    <div id="typeFields">${typeFields(kind, it)}</div>
    <div class="f"><label for="fNotes">Notes</label><textarea id="fNotes">${esc(it.notes)}</textarea></div>
    ${id ? "" : `<label class="pick"><input type="checkbox" id="fIntake" checked><div><div class="d">Log Intake Now</div><div class="m">Adds an Intake custody entry to you, dated today</div></div></label>`}
    <p class="error hidden" id="err"></p>
    <div class="big"><button class="btn solid" type="submit" data-next="case">Save Item</button>${id ? "" : `<button class="btn outline" type="submit" data-next="new">Save And New</button>`}</div>
  </form>
  ${id ? `<div class="sec"><span>Custody (${cust.length})</span><span>${exportPill(itemState(it))}</span></div>
    <div class="card">${cust.map((e) => `<div class="entry"><div class="when">${esc(showDate(e.at))} · ${esc(e.action)}</div>
      <div class="who">${esc([e.from_person, e.from_agency].filter(Boolean).join(", ") || "—")} → ${esc([e.to_person, e.to_agency].filter(Boolean).join(", ") || "—")}</div>${e.notes ? `<div class="who">${esc(e.notes)}</div>` : ""}</div>`).join("") || `<p class="empty">No custody yet.</p>`}</div>
    <div class="big"><button type="button" class="btn outline" data-go="#/case/${caseId}/custody?item=${id}">Record Custody</button></div>
    <div class="big"><button type="button" class="btn danger" id="del">Remove Item From This Phone</button></div>` : ""}`;
  $("fType").onchange = () => { $("typeFields").innerHTML = typeFields($("fType").value, it); };
  let next = "case";
  view.querySelectorAll("[data-next]").forEach((b) => b.onclick = () => { next = b.dataset.next; });
  $("form").onsubmit = async (e) => {
    e.preventDefault();
    const values = { evidence_type: val("fType"), evidence_number: val("fDfr"), agency_number: val("fAgencyNumber"), priority: val("fPriority"), owner: val("fOwner"), legal: val("fLegal"), notes: val("fNotes") };
    for (const [key, fid] of Object.entries(FIELD_IDS)) values[key] = val(fid);
    try {
      const newId = await saveItem(values, caseId, id);
      if (!id && $("fIntake") && $("fIntake").checked) {
        await load();
        await recordCustody([newId], { action: "Intake", at: today(), from_person: c.request_officer_name || "", from_agency: c.request_agency || "", to_person: data.settings.examiner_name || "", to_agency: data.settings.agency || "", notes: "" });
      }
      sessionStorage.setItem("lastType", values.evidence_type);
      await load();
      toast(`Saved ${values.evidence_number}`);
      if (next === "new") { render(); window.scrollTo(0, 0); } else go(`#/case/${caseId}`);
    } catch (err) { $("err").textContent = err.message; $("err").classList.remove("hidden"); }
  };
  if (id) $("del").onclick = async () => {
    if (!confirm(`Remove ${it.evidence_number} and its custody from this phone?`)) return;
    await removeRows("items", [id]); await load(); go(`#/case/${caseId}`);
  };
}

function screenCustodyForm(view, caseId, preselect) {
  const c = caseById(caseId);
  if (!c) return go("#/cases");
  const items = caseItems(caseId);
  setNav("Record Custody", { label: c.case_number, hash: `#/case/${caseId}` }, "cases");
  if (!items.length) { view.innerHTML = `<p class="empty">Add an evidence item first.</p>`; return; }
  view.innerHTML = `<form id="form"><div class="card"><h3>Items · Case ${esc(c.case_number)}</h3>
      ${items.map((it) => `<label class="pick"><input type="checkbox" data-pick="${it.id}" ${!preselect || preselect === it.id ? "checked" : ""}><div><div class="d">${esc(it.evidence_number)}</div><div class="m">${esc([itemLabel(it), it.evidence_type].filter(Boolean).join(" · "))}</div></div></label>`).join("")}</div>
    <div class="fgrid">${select("fAction", "Action", LISTS.actions, "Transfer", false)}${field("fAt", "Date", today(), 'type="date"')}</div>
    <div class="fgrid mt">${field("fFrom", "From Name", data.settings.examiner_name)}${field("fTo", "To Name", "")}</div>
    <div class="fgrid mt">${field("fFromAgency", "From Agency", data.settings.agency)}${field("fToAgency", "To Agency", "")}</div>
    <div class="f"><label for="fNotes">Notes</label><textarea id="fNotes"></textarea></div>
    <p class="error hidden" id="err"></p>
    <div class="big"><button class="btn solid" type="submit">Record Custody</button></div></form>`;
  $("form").onsubmit = async (e) => {
    e.preventDefault();
    const ids = [...view.querySelectorAll("[data-pick]:checked")].map((b) => Number(b.dataset.pick));
    try {
      await recordCustody(ids, { action: val("fAction"), at: val("fAt"), from_person: val("fFrom"), from_agency: val("fFromAgency"), to_person: val("fTo"), to_agency: val("fToAgency"), notes: val("fNotes") });
      await load(); toast(`Custody recorded for ${ids.length} item${ids.length === 1 ? "" : "s"}`); go(`#/case/${caseId}`);
    } catch (err) { $("err").textContent = err.message; $("err").classList.remove("hidden"); }
  };
}

function screenExport(view, caseId) {
  const c = caseId ? caseById(caseId) : null;
  const items = c ? caseItems(caseId) : data.items.slice().sort((a, b) => a.evidence_number.localeCompare(b.evidence_number, undefined, { numeric: true }));
  setNav("Export Items", c ? { label: c.case_number, hash: `#/case/${caseId}` } : { label: "Cases", hash: "#/cases" }, "cases");
  if (!items.length) { view.innerHTML = `<p class="empty">There are no evidence items to export.</p>`; return; }
  const wanted = c ? items : items.filter((i) => !itemState(i).startsWith("Exported"));
  const picked = new Set((wanted.length ? wanted : items).map((i) => i.id));
  view.innerHTML = `<div class="card"><h3>Pick Items${c ? " · Case " + esc(c.case_number) : ""}</h3>
      ${items.map((it) => {
        const n = itemCustody(it.id).length;
        return `<label class="pick"><input type="checkbox" data-pick="${it.id}" ${picked.has(it.id) ? "checked" : ""}><div><div class="d">${esc(it.evidence_number)}</div>
          <div class="m">${esc([c ? "" : caseById(it.case_id)?.case_number, itemLabel(it) || it.evidence_type, `${n} custody entr${n === 1 ? "y" : "ies"}`].filter(Boolean).join(" · "))} · ${exportPill(itemState(it))}</div></div></label>`;
      }).join("")}</div>
    <div class="sum" id="sum"></div>
    <div class="big"><button type="button" class="btn solid" id="go">Export Items (.dfritems)</button></div>
    <p class="hint">The file goes to the share sheet: Mail, Save to Files, OneDrive, Google Drive and so on. On the desk: DFR Manager &gt; Evidence &gt; Export/Import &gt; Import Items. Photos are not part of the file.</p>`;
  const chosen = () => [...view.querySelectorAll("[data-pick]:checked")].map((b) => Number(b.dataset.pick));
  const paint = () => {
    const ids = chosen();
    const rows = exportRows(ids);
    $("sum").innerHTML = `<div><span>Case${rows.cases.length === 1 ? "" : "s"}</span><span>${esc(rows.cases.map((x) => x.case_number).join(", ") || "—")}</span></div>
      <div><span>Items</span><span>${ids.length}</span></div><div><span>Custody</span><span>${rows.custody.length} entr${rows.custody.length === 1 ? "y" : "ies"}</span></div>
      <div><span>Photos</span><span>Not included</span></div>`;
    $("go").disabled = !ids.length;
  };
  view.querySelectorAll("[data-pick]").forEach((b) => b.onchange = paint);
  $("go").onclick = () => shareExport(chosen());
  paint();
}

function screenEvidence(view) {
  setNav("Evidence", null, "evidence");
  const items = data.items.slice().sort((a, b) => (b.created || "").localeCompare(a.created || ""));
  view.innerHTML = reminderHtml() + (items.map((it) => {
    const c = caseById(it.case_id);
    return `<button type="button" class="item ${it.icac === "Yes" ? "icac" : ""}" data-go="#/item/${it.id}"><div><div class="dfr">${esc(it.evidence_number)}</div>
      <div class="desc">${esc([itemLabel(it), it.evidence_type].filter(Boolean).join(" · "))}</div><div class="meta">${esc(c ? c.case_number : "")} · ${exportPill(itemState(it))}</div></div><span class="chev">›</span></button>`;
  }).join("") || `<p class="empty">No evidence yet. Open a case and use Add Evidence.</p>`);
}

function screenCustody(view) {
  setNav("Custody", null, "custody");
  const groups = new Map();
  for (const e of data.custody) {
    if (!groups.has(e.txn_id)) groups.set(e.txn_id, { ...e, numbers: [] });
    const it = itemById(e.item_id);
    if (it) groups.get(e.txn_id).numbers.push(it.evidence_number);
  }
  const rows = [...groups.values()].sort((a, b) => (b.at + b.created).localeCompare(a.at + a.created));
  view.innerHTML = rows.length ? `<div class="card">${rows.map((e) => `<div class="entry"><div class="when">${esc(showDate(e.at))} · ${esc(e.action)}</div>
      <div>${esc(e.numbers.join(", "))}</div>
      <div class="who">${esc([e.from_person, e.from_agency].filter(Boolean).join(", ") || "—")} → ${esc([e.to_person, e.to_agency].filter(Boolean).join(", ") || "—")}</div>${e.notes ? `<div class="who">${esc(e.notes)}</div>` : ""}</div>`).join("")}</div>`
    : `<p class="empty">No custody recorded yet. Open a case and use Record Custody.</p>`;
}

async function screenSettings(view) {
  setNav("Settings", null, "settings");
  const s = data.settings;
  let persisted = null, estimate = null;
  try { persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : null; } catch (_) { /* not offered */ }
  try { estimate = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null; } catch (_) { /* not offered */ }
  const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const recent = data.exports.slice().sort((a, b) => b.id - a.id).slice(0, 10);
  view.innerHTML = `<p class="version-line">DFR Satellite ${esc(APP_VERSION)} Mobile</p>
    <form id="form" class="card"><h3>Examiner</h3>
      ${field("sName", "Examiner Name", s.examiner_name, 'autocomplete="name"')}${field("sAgency", "Agency", s.agency)}
      <p class="hint">Written into each export and used as the default name on custody entries.</p>
      <div class="big"><button class="btn solid" type="submit">Save Settings</button></div></form>
    <div class="card"><h3>Storage On This Phone</h3><dl class="kv">
      <dt>Kept By This Phone</dt><dd>${persisted === null ? "Not reported" : persisted ? "Yes (persistent storage granted)" : "Not guaranteed"}</dd>
      <dt>Home Screen App</dt><dd>${standalone ? "Yes" : "No (open from the Home Screen icon)"}</dd>
      <dt>Used</dt><dd>${estimate && estimate.usage !== undefined ? (estimate.usage / 1024).toFixed(0) + " KB" : "Not reported"}</dd>
      <dt>Cases / Items</dt><dd>${data.cases.length} / ${data.items.length} (${unexported().length} not exported)</dd></dl>
      <p class="hint">Your phone can clear website data. Export after each intake and keep the file until DFR Manager has imported it.</p>
      <div class="big"><button type="button" class="btn" id="persist">Ask This Phone To Keep Data</button></div>
      <div class="big"><button type="button" class="btn" id="clearCache">Clear Cache</button></div>
      <div class="big"><button type="button" class="btn danger" id="deleteExported">Delete Exported Cases</button></div>
      <p class="hint">Clear Cache removes the app files saved for offline use and the export log. Delete Exported Cases removes only cases that are fully exported and unchanged since.</p></div>
    <div class="card"><h3>Recent Exports</h3>${recent.map((x) => `<div class="entry"><div class="when">${esc(x.file_name)}</div><div class="who">${esc(x.at)} · ${x.items} item${x.items === 1 ? "" : "s"} · ${x.custody} custody · ${x.how === "share" ? "Shared" : "Downloaded"}</div></div>`).join("") || `<p class="hint">Nothing exported yet.</p>`}</div>
    <div class="card"><h3>About</h3><p class="hint">DFR Satellite ${APP_VERSION} Mobile. Case data stays on this phone; the app sends nothing anywhere. Device ID ${esc(s.device_id || "")}.</p>
      <div class="big"><button type="button" class="btn danger" id="erase">Erase All Data On This Phone</button></div></div>`;
  $("form").onsubmit = async (e) => {
    e.preventDefault();
    await setSetting("examiner_name", val("sName")); await setSetting("agency", val("sAgency"));
    toast("Settings saved");
  };
  $("persist").onclick = async () => {
    const ok = navigator.storage && navigator.storage.persist ? await navigator.storage.persist().catch(() => false) : false;
    toast(ok ? "This phone will keep this app's data." : "This phone did not promise to keep the data. Keep exporting after each intake.", !ok);
    render();
  };
  $("clearCache").onclick = clearCache;
  $("deleteExported").onclick = deleteExportedCases;
  $("erase").onclick = async () => {
    const left = unexported().length;
    if (prompt(`Erase every case, item and custody entry on this phone?${left ? ` ${left} item(s) are not exported.` : ""}\nType ERASE to confirm.`) !== "ERASE") return;
    await tx(["cases", "items", "custody", "exports"], "readwrite", (t) => ["cases", "items", "custody", "exports"].forEach((n) => t.objectStore(n).clear()));
    await load(); toast("All case data erased from this phone."); go("#/cases");
  };
}

let pendingReload = false;
const onForm = () => /\/(new|edit|custody)\b|^#\/item\/|^#\/settings/.test(location.hash);
async function render() {
  if (pendingReload && !onForm()) { location.reload(); return; }
  const view = $("view");
  const [path, query] = (location.hash.replace(/^#/, "") || "/cases").split("?");
  route = path.split("/").filter(Boolean);
  const params = new URLSearchParams(query || "");
  const n = unexported().length;
  $("badge").textContent = n; $("badge").classList.toggle("hidden", !n);
  try {
    const [a, b, c, d] = route;
    if (a === "case" && b === "new") screenCaseForm(view, null);
    else if (a === "case" && c === "edit") screenCaseForm(view, Number(b));
    else if (a === "case" && c === "item" && d === "new") screenItemForm(view, Number(b), null);
    else if (a === "case" && c === "custody") screenCustodyForm(view, Number(b), params.get("item") ? Number(params.get("item")) : null);
    else if (a === "case" && c === "export") screenExport(view, Number(b));
    else if (a === "case" && b) screenCase(view, Number(b));
    else if (a === "item" && b) screenItemForm(view, null, Number(b));
    else if (a === "export") screenExport(view, null);
    else if (a === "evidence") screenEvidence(view);
    else if (a === "custody") screenCustody(view);
    else if (a === "settings") await screenSettings(view);
    else screenCases(view);
  } catch (err) {
    view.innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
}

document.addEventListener("click", (e) => {
  const target = e.target.closest("[data-go]");
  if (target) { e.preventDefault(); go(target.dataset.go); }
});
document.querySelectorAll("#tabbar button").forEach((b) => b.onclick = () => go("#/" + b.dataset.tab));
window.addEventListener("hashchange", () => { render(); window.scrollTo(0, 0); });
function paintNet() { $("net").textContent = navigator.onLine ? "Online" : "Offline"; $("net").classList.toggle("online", navigator.onLine); }
window.addEventListener("online", paintNet);
window.addEventListener("offline", paintNet);

(async () => {
  paintNet();
  try {
    db = await openDb();
    await load();
    try { await pruneExportLog(); await load(); } catch (_) { /* the log is trimmed after the next export */ }
    if (!data.settings.device_id) await setSetting("device_id", "pwa-" + randomHex(12));
    if (navigator.storage && navigator.storage.persist) navigator.storage.persisted().then((p) => p || navigator.storage.persist()).catch(() => {});
    if (!data.settings.examiner_name && !location.hash) location.hash = "#/settings";
    render();
  } catch (err) {
    $("view").innerHTML = `<p class="error">This browser could not open the app's storage (${esc(err.message)}). Private Browsing blocks it; open the app from the Home Screen.</p>`;
  }
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").then((reg) => {
      reg.addEventListener("updatefound", () => {
        const fresh = reg.installing;
        fresh && fresh.addEventListener("statechange", () => {
          if (fresh.state === "installed" && navigator.serviceWorker.controller) fresh.postMessage("skipWaiting");
        });
      });
    }).catch(() => {});
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      // a new version took over: reload now unless a form is open (then on the next screen change)
      pendingReload = true;
      if (!onForm()) location.reload();
      else toast("DFR Satellite was updated. It reloads after you save or leave this screen.");
    });
  }
})();
