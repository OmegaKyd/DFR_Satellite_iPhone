/* Writer for DFR Manager items files (.dfritems), format version 1, for the DFR Satellite iPhone web app.
 *
 * Same format and same items.json as the laptop program's dfritems.py (DFR Manager docs/dfritems-format.md):
 * a zip holding items.json and README.txt. No libraries: a small CRC-32 and a "stored" (uncompressed) zip writer.
 * Works in the browser (window.DfrItems) and in node (require) so the tests can run it.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.DfrItems = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const FORMAT = "dfr-items";
  const FORMAT_VERSION = 1;
  const ITEMS_FILE = "items.json";
  const SUFFIX = ".dfritems";
  const CUSTODY_FIELDS = ["action", "at", "from_person", "from_agency", "to_person", "to_agency", "notes", "created"];
  const ITEM_SKIP = new Set(["id", "case_id", "year", "seq", "folder", "original_path", "working_path", "updated", "exported_at"]);
  const CASE_SKIP = new Set(["id", "folder", "case_template_id", "officer_contact_id", "updated"]);
  const README = "DFR Manager items file (format dfr-items, version 1).\r\n" +
    "Import it in DFR Manager: Evidence > Export/Import > Import items.\r\n" +
    "items.json: source, exported, cases[], items[] (each with drives[] and acquisitions[]),\r\n" +
    "custody[] (one entry per transaction, listing the DFR numbers of its items) and\r\n" +
    "attachments[] (reserved; photos and files are not carried in version 1).\r\n";

  const str = (v) => (v ? String(v) : "");  // Python: str(v or "")
  const clean = (v) => str(v).trim();

  function plain(row, skip) {
    const out = {};
    for (const [k, v] of Object.entries(row || {})) {
      if (skip.has(k)) continue;
      if (v === null || typeof v === "string" || typeof v === "number") out[k] = v;
    }
    return out;
  }

  // natural order, the same as dfritems._dfr_key: runs of digits compare as numbers
  function dfrKey(number) {
    const parts = [];
    let digits = "";
    for (const ch of String(number || "").toLowerCase()) {
      if (ch >= "0" && ch <= "9") digits += ch;
      else {
        if (digits) { parts.push([0, digits, ""]); digits = ""; }
        parts.push([1, "", ch]);
      }
    }
    if (digits) parts.push([0, digits, ""]);
    return parts;
  }
  function cmpDigits(a, b) {
    a = a.replace(/^0+/, ""); b = b.replace(/^0+/, "");
    if (a.length !== b.length) return a.length - b.length;
    return a < b ? -1 : a > b ? 1 : 0;
  }
  function cmpKey(ka, kb) {
    for (let i = 0; i < Math.min(ka.length, kb.length); i++) {
      const [ta, da, ca] = ka[i], [tb, db, cb] = kb[i];
      if (ta !== tb) return ta - tb;
      if (ta === 0) { const c = cmpDigits(da, db); if (c) return c; }
      else if (ca !== cb) return ca < cb ? -1 : 1;
    }
    return ka.length - kb.length;
  }
  const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  /** items.json for the given rows. Throws for anything DFR Manager's reader would refuse. */
  function buildManifest(cases, items, custody, source, exported) {
    if (!items || !items.length) throw new Error("Select at least one evidence item to export.");
    const seen = new Set();
    const outItems = [];
    const sorted = items.map((row, i) => [row, i]).sort((a, b) => cmpKey(dfrKey(a[0].evidence_number), dfrKey(b[0].evidence_number)) || a[1] - b[1]).map((p) => p[0]);
    for (const item of sorted) {
      const number = clean(item.evidence_number);
      const caseNumber = clean(item.case_number);
      if (!number || !caseNumber) throw new Error("Every item needs a DFR number and a case number.");
      if (seen.has(number.toLowerCase())) throw new Error(`The DFR number ${number} is in the export twice.`);
      seen.add(number.toLowerCase());
      const row = plain(item, ITEM_SKIP);
      row.evidence_number = number; row.case_number = caseNumber;
      row.drives = []; row.acquisitions = [];
      outItems.push(row);
    }
    const wanted = new Set(outItems.map((r) => r.case_number.toLowerCase()));
    const outCases = [], caseSeen = new Set();
    for (const c of cases || []) {
      const number = clean(c.case_number);
      if (wanted.has(number.toLowerCase()) && !caseSeen.has(number.toLowerCase())) {
        caseSeen.add(number.toLowerCase());
        const row = plain(c, CASE_SKIP); row.case_number = number;
        outCases.push(row);
      }
    }
    for (const r of outItems) {
      if (!caseSeen.has(r.case_number.toLowerCase())) { caseSeen.add(r.case_number.toLowerCase()); outCases.push({ case_number: r.case_number }); }
    }
    const numbers = new Map(outItems.map((r) => [r.evidence_number.toLowerCase(), r.evidence_number]));
    const outCustody = [];
    for (const t of custody || []) {
      const members = (t.items || []).map((n) => clean(n).toLowerCase()).filter((n) => numbers.has(n)).map((n) => numbers.get(n));
      if (!members.length) continue;
      const entry = { txn: str(t.txn) };
      for (const k of CUSTODY_FIELDS) entry[k] = str(t[k]);
      entry.items = members;
      if (!entry.action || !entry.at) throw new Error("Every custody entry needs an action and a date.");
      outCustody.push(entry);
    }
    outCustody.sort((a, b) => cmpStr(a.at, b.at) || cmpStr(a.created, b.created) || cmpStr(a.txn, b.txn));
    return { format: FORMAT, format_version: FORMAT_VERSION, source: Object.assign({}, source), exported,
      cases: outCases, items: outItems, custody: outCustody, attachments: [] };
  }

  const manifestText = (manifest) => JSON.stringify(manifest, null, 1);

  // ---- zip writer (method 0 "stored", UTF-8 names) ----
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  const utf8 = (text) => new TextEncoder().encode(text);

  /** entries: [{name, data (string or Uint8Array)}]; when: Date (local time, as zip stores it). Returns Uint8Array. */
  function zipStore(entries, when) {
    const d = when || new Date();
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dosDate = ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const chunks = [], central = [];
    let offset = 0;
    for (const entry of entries) {
      const name = utf8(entry.name);
      const data = typeof entry.data === "string" ? utf8(entry.data) : entry.data;
      const crc = crc32(data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); local.setUint16(8, 0, true);
      local.setUint16(10, dosTime, true); local.setUint16(12, dosDate, true); local.setUint32(14, crc, true);
      local.setUint32(18, data.length, true); local.setUint32(22, data.length, true); local.setUint16(26, name.length, true); local.setUint16(28, 0, true);
      chunks.push(new Uint8Array(local.buffer), name, data);
      const cd = new DataView(new ArrayBuffer(46));
      cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true); cd.setUint16(10, 0, true);
      cd.setUint16(12, dosTime, true); cd.setUint16(14, dosDate, true); cd.setUint32(16, crc, true);
      cd.setUint32(20, data.length, true); cd.setUint32(24, data.length, true); cd.setUint16(28, name.length, true);
      cd.setUint16(30, 0, true); cd.setUint16(32, 0, true); cd.setUint16(34, 0, true); cd.setUint16(36, 0, true); cd.setUint32(38, 0, true);
      cd.setUint32(42, offset, true);
      central.push(new Uint8Array(cd.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((n, c) => n + c.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    const all = [...chunks, ...central, new Uint8Array(end.buffer)];
    const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of all) { out.set(c, at); at += c.length; }
    return out;
  }

  const zipBytes = (manifest, when) => zipStore([{ name: ITEMS_FILE, data: manifestText(manifest) }, { name: "README.txt", data: README }], when);

  /** DFR-Items-<case or N-cases>-<stamp>.dfritems, the same as dfritems.file_name. */
  function fileName(caseNumbers, stamp) {
    const cases = [...new Set((caseNumbers || []).filter(Boolean))].sort();
    const label = cases.length === 1 ? cases[0] : `${cases.length}-cases`;
    const safe = Array.from(label).map((ch) => (/[\p{L}\p{N}_-]/u.test(ch) ? ch : "-")).join("");
    return `DFR-Items-${safe}-${stamp}${SUFFIX}`;
  }

  return { FORMAT, FORMAT_VERSION, ITEMS_FILE, SUFFIX, CUSTODY_FIELDS, README, buildManifest, manifestText, crc32, zipStore, zipBytes, fileName };
});
