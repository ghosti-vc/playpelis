const BASE = "https://pelismart.mov";
const UA = "Mozilla/5.0 (Linux; Android 13; SM-A125M)";
const KEYH = "1d54a1d53c1d56e1d6811d53c1d6831d";
const SALT = "1f5101f5dd1f5111f6aa1f6e126a1";
const ROWREF = { "Películas recientes": "b:peliculas", "Series recientes": "b:series", "Animes recientes": "b:animes", "Doramas": "b:generos/dorama", "Episodios nuevos": "b:series" };
const PATHS = { m: "pelicula", s: "serie", a: "anime" };
const KINDS = { m: "movie", s: "series", a: "series" };
const cache = new Map();
let seq = 0;

async function get(url, ref) {
  const headers = { "User-Agent": UA };
  if (ref) headers.Referer = ref;
  return kino.fetch(url, { headers, timeoutMs: 20000 });
}

function abs(u) {
  try { return new URL(u, BASE + "/").toString(); } catch (e) { return ""; }
}

function refOf(url) {
  let p;
  try { p = new URL(url).pathname.split("/").filter(Boolean); } catch (e) { return null; }
  const k = p[0] === "pelicula" ? "m" : p[0] === "serie" ? "s" : p[0] === "anime" ? "a" : "";
  return k && p[1] ? k + ":" + p[1] : null;
}

function urlOf(ref) {
  const i = ref.indexOf(":");
  const k = ref.slice(0, i);
  return BASE + "/" + (PATHS[k] || "pelicula") + "/" + ref.slice(i + 1);
}

function toHex(s) {
  let o = "";
  for (let i = 0; i < s.length; i++) o += s.charCodeAt(i).toString(16).padStart(2, "0");
  return o;
}

function b64(u8) {
  let s = "";
  for (let i = 0; i < u8.length; i += 4096) s += String.fromCharCode.apply(null, u8.subarray(i, i + 4096));
  return btoa(s);
}

function mk(ref, title, img, year) {
  const k = ref[0];
  const it = {
    id: k + "-" + ref.slice(2).replace(/[^A-Za-z0-9._~-]/g, "-"),
    ref: ref,
    title: (title || "").trim(),
    kind: KINDS[k]
  };
  const p = img ? abs(img) : "";
  if (p) it.poster = p;
  if (year) it.year = String(year).slice(0, 4);
  return it;
}

function parseCards(html) {
  const out = [];
  for (const c of kino.html.select(html, ".card")) {
    const a = kino.html.select(c.html, "a")[0];
    const t = kino.html.select(c.html, ".card__title")[0];
    const im = kino.html.select(c.html, "img")[0];
    if (!a || !t || !t.text) continue;
    const r = refOf(abs(a.attrs.href || ""));
    if (r) out.push(mk(r, t.text, im ? im.attrs.src : ""));
  }
  return out;
}

function ldRows(html) {
  const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  if (!m) return [];
  let j;
  try { j = JSON.parse(m[1]); } catch (e) { return []; }
  const rows = [];
  for (const n of j["@graph"] || []) {
    if (n["@type"] !== "ItemList" || !n.name || !Array.isArray(n.itemListElement)) continue;
    const items = [];
    for (const e of n.itemListElement) {
      const it = e.item;
      if (!it || !it.url) continue;
      if (it["@type"] === "TVEpisode") {
        const s = it.partOfSeries && it.partOfSeries.url ? refOf(abs(it.partOfSeries.url)) : null;
        if (!s) continue;
        const slug = s.slice(2);
        items.push({
          id: ("e-" + slug + "-" + it.seasonNumber + "-" + it.episodeNumber).replace(/[^A-Za-z0-9._~-]/g, "-"),
          ref: "e:" + s + ":" + it.seasonNumber + ":" + it.episodeNumber,
          title: it.name,
          kind: "movie",
          poster: it.image
        });
      } else {
        const r = refOf(abs(it.url));
        if (r) items.push(mk(r, it.name, it.image, it.datePublished));
      }
    }
    if (items.length) rows.push({ id: "r" + rows.length, title: n.name, ref: ROWREF[n.name], items: items, genre: /pel[ií]cula/i.test(n.name) ? "peliculas" : "series" });
  }
  return rows;
}

export async function home() {
  const r = await get(BASE + "/");
  const html = r.text();
  const rows = ldRows(html);
  if (!rows.length) {
    const items = parseCards(html);
    if (items.length) rows.push({ id: "r0", title: "Novedades", items: items, genre: "peliculas" });
  }
  return rows;
}

export async function browse(ref, cursor) {
  const path = ref.slice(2);
  const page = cursor ? parseInt(cursor, 10) || 1 : 1;
  const r = await get(BASE + "/" + path + (page > 1 ? "?page=" + page : ""));
  const items = parseCards(r.text());
  return { items: items, next: items.length ? String(page + 1) : undefined };
}

export async function search(q) {
  const term = (q && q.q ? q.q : "").trim();
  if (!term) return [];
  const r = await get(BASE + "/search?s=" + encodeURIComponent(term));
  return parseCards(r.text());
}

function txt(html, sel) {
  const m = kino.html.select(html, sel)[0];
  return m && m.text ? m.text.trim() : "";
}

export async function details(ref) {
  if (ref[0] === "e") return null;
  const r = await get(urlOf(ref));
  const html = r.text();
  const out = { title: txt(html, ".details__title h1") };
  const p = kino.html.select(html, ".details__cover img")[0];
  if (p && p.attrs.src) out.poster = abs(p.attrs.src);
  const o = txt(html, ".details__text");
  if (o) out.overview = o;
  const y = txt(html, ".year");
  if (y) out.year = y.slice(0, 4);
  const g = [];
  for (const c of kino.html.select(html, ".genre-tag")) if (c.text) g.push(c.text.trim());
  if (g.length) out.genres = g.slice(0, 5);
  const ra = txt(html, ".rating-badge");
  const rn = parseFloat(ra);
  if (!isNaN(rn)) out.rating = rn > 10 ? rn / 10 : rn;
  return out;
}

export async function episodes(ref) {
  if (ref[0] === "e") return { episodes: [] };
  const r = await get(urlOf(ref));
  const html = r.text();
  const series = { title: txt(html, ".details__title h1") };
  const p = kino.html.select(html, ".details__cover img")[0];
  if (p && p.attrs.src) series.poster = abs(p.attrs.src);
  const eps = [];
  for (const li of kino.html.select(html, ".episodios_list li")) {
    const a = kino.html.select(li.html, "a.episode-link")[0];
    if (!a) continue;
    const s = parseInt(a.attrs["data-season"] || "1", 10) || 1;
    const e = parseInt(a.attrs["data-episode"] || "0", 10);
    if (!e) continue;
    const name = txt(li.html, ".epi_desc div");
    eps.push({
      season: s,
      number: e,
      ref: "e:" + ref + ":" + s + ":" + e,
      title: name || "Episodio " + e
    });
  }
  eps.sort(function (x, y) { return x.season - y.season || x.number - y.number; });
  return { series: series, episodes: eps };
}

function ivFor(host) {
  let hx = "";
  const b = new TextEncoder().encode(host);
  for (let i = 0; i < b.length; i++) hx += b[i].toString(16).padStart(2, "0");
  return (SALT + hx).slice(0, 32);
}

function decryptLinks(html) {
  const ch = (html.match(/LINK_CHALLENGE = '([0-9a-f]+)'/) || [])[1];
  const sa = (html.match(/LINK_SALT = '([0-9a-f]+)'/) || [])[1];
  if (!ch || !sa) return [];
  const key = kino.crypto.hash("sha256", ch + sa, { outputEncoding: "hex" });
  const out = [];
  const re = /"link":"([^"]+)"/g;
  let m;
  while ((m = re.exec(html))) {
    const raw = m[1].replace(/\\\//g, "/");
    try {
      const bin = atob(raw);
      const plain = kino.crypto.decrypt("aes-256-cbc", {
        key: key, keyEncoding: "hex",
        iv: toHex(bin.slice(0, 16)), ivEncoding: "hex",
        data: toHex(bin.slice(16)), inputEncoding: "hex",
        outputEncoding: "utf8"
      });
      const t = plain.replace(/`/g, "").trim();
      if (/^https:\/\//.test(t)) out.push(t);
    } catch (e) {}
  }
  return out;
}

async function vidUrl(ref) {
  const p = ref.split(":");
  if (p[0] === "e") {
    const type = p[1] === "a" ? "anime" : p[1] === "m" ? "pelicula" : "serie";
    const r = await get(BASE + "/api/episodio/" + type + "/" + p[2] + "/" + p[3] + "/" + p[4], BASE + "/");
    const m = String(JSON.parse(r.text()).html || "").match(/src="(https:\/\/[^"]*\/vidurl\/[^"]*)"/);
    return m ? m[1] : null;
  }
  const r = await get(urlOf(ref));
  const b = kino.html.select(r.text(), ".player-servers button[data-url]")[0];
  return b && b.attrs["data-url"] ? b.attrs["data-url"] : null;
}

function rewrite(text, base) {
  return text.split(/\r?\n/).map(function (line) {
    if (!line) return line;
    if (line.charAt(0) === "#") {
      return line.replace(/URI="([^"]+)"/g, function (_, u) {
        try { return 'URI="' + new URL(u, base).toString() + '"'; } catch (e) { return _; }
      });
    }
    try { return new URL(line, base).toString(); } catch (e) { return line; }
  }).join("\n");
}

function hostOf(u) {
  try { const x = new URL(u); return x.host + "/" + (x.pathname.split("/").filter(Boolean)[0] || ""); } catch (e) { return "?"; }
}

async function viaVidhigh(target) {
  const u = new URL(target);
  const host = u.host;
  const slug = u.pathname.split("/").filter(Boolean).pop();
  const iv = ivFor(host);
  const c = kino.crypto.encrypt("aes-128-cbc", {
    key: KEYH, keyEncoding: "hex",
    iv: iv, ivEncoding: "hex",
    data: slug, inputEncoding: "utf8",
    outputEncoding: "hex"
  });
  const tr = await get("https://" + host + "/api/stream/tracking?c=" + c + "&transport=body", target);
  let xt = tr.headers["x-tracking"] || tr.headers["X-Tracking"];
  const cuerpo = String(tr.text() || "");
  if (!xt && /^[0-9a-f]{32,}$/i.test(cuerpo.trim())) xt = cuerpo.trim();
  if (!xt) {
    kino.log("sin pista: " + host + " status=" + tr.status + " cabeceras=" + Object.keys(tr.headers || {}).join(",") + " cuerpo=" + cuerpo.replace(/\s+/g, " ").slice(0, 160));
    return null;
  }
  const j = JSON.parse(kino.crypto.decrypt("aes-128-cbc", {
    key: KEYH, keyEncoding: "hex",
    iv: iv, ivEncoding: "hex",
    data: xt, inputEncoding: "hex",
    outputEncoding: "utf8"
  }));
  const hls = j && j.stream && j.stream.hls;
  if (!hls) {
    kino.log("sin hls: " + host + " claves=" + Object.keys(j || {}).join(",") + " stream=" + JSON.stringify((j && j.stream) || {}).slice(0, 200));
    return null;
  }
  const origin = "https://" + host;
  const variantes = [
    { Referer: target },
    { Referer: target, Origin: origin },
    { Referer: origin + "/", Origin: origin },
    { Origin: origin }
  ];
  let bueno = null;
  let ultimo = 0;
  for (const v of variantes) {
    let rr;
    try {
      rr = await kino.fetch(hls, { headers: Object.assign({ "User-Agent": UA }, v), timeoutMs: 20000 });
    } catch (e) {
      kino.log("manifiesto " + Object.keys(v).join("+") + " error " + String((e && e.message) || e));
      continue;
    }
    const t = rr.text();
    ultimo = rr.status;
    kino.log("manifiesto " + Object.keys(v).join("+") + " status=" + rr.status + " ini=" + String(t).replace(/\s+/g, " ").slice(0, 70));
    if (rr.status === 200 && String(t).indexOf("#EXTM3U") >= 0) { bueno = v; break; }
  }
  if (!bueno) { kino.log("manifiesto rechazado " + ultimo); return null; }
  return {
    url: hls,
    mime: "application/vnd.apple.mpegurl",
    label: "VidHigh",
    headers: { "User-Agent": UA },
    signing: "request",
    signContext: JSON.stringify(bueno)
  };
}

// Otros servidores: busca un .m3u8 o .mp4 directo en la página del enlace.
async function viaGenerico(link, hop) {
  hop = hop || 0;
  const r = await get(link, BASE + "/");
  const h = String(r.text() || "").replace(/\\\//g, "/");
  const m = h.match(/https?:\/\/[^"'\s<>\\)]+\.(?:m3u8|mp4)(?:\?[^"'\s<>\\)]*)?/i);
  kino.log("genérico " + hostOf(link) + " status=" + r.status + " bytes=" + h.length + " medio=" + (m ? m[0].slice(0, 100) : "-"));
  if (m) {
    const mp4 = /\.mp4/i.test(m[0]);
    return { url: m[0], mime: mp4 ? "video/mp4" : "application/vnd.apple.mpegurl", headers: { "User-Agent": UA, Referer: link }, label: "Servidor" };
  }
  if (h.length < 3000) kino.log("pagina corta: " + h.replace(/\s+/g, " ").slice(0, 700));
  if (hop < 2) {
    const rd = h.match(/(?:location(?:\.href)?\s*=\s*|location\.replace\(\s*|url=)["']?(https?:\/\/[^"'\s<>)]+)/i);
    if (rd && rd[1] !== link) {
      kino.log("redirección -> " + rd[1].slice(0, 120));
      return viaGenerico(rd[1], hop + 1);
    }
  }
  return null;
}

export async function resolve(ref) {
  const page = await vidUrl(ref);
  if (!page) throw kino.error("not_found", "sin servidor");
  const html = (await get(page, BASE + "/")).text();
  const links = decryptLinks(html);
  kino.log("enlaces=" + links.length + ": " + links.map(hostOf).join(", ").slice(0, 400));
  if (!links.length) kino.log("sin enlaces: reto=" + /LINK_CHALLENGE/.test(html) + " bytes=" + html.length + " pagina=" + page.slice(0, 100));
  const vh = links.filter(function (u) { return /vidhigh/i.test(u) && u.indexOf("/download/") < 0; });
  for (const t of vh) {
    try {
      const r = await viaVidhigh(t);
      if (r) return r;
    } catch (e) {
      kino.log("vidhigh falló: " + String((e && (e.message || e.code)) || e));
    }
  }
  for (const t of links) {
    if (vh.indexOf(t) >= 0 || t.indexOf("/download/") >= 0) continue;
    try {
      const r = await viaGenerico(t);
      if (r) return r;
    } catch (e) {
      kino.log("genérico falló " + hostOf(t) + ": " + String((e && (e.message || e.code)) || e));
    }
  }
  throw kino.error("unavailable", "Este título no tiene un servidor que Kino pueda abrir");
}

export async function read(arg) {
  const buf = cache.get(arg.handle);
  if (!buf) throw kino.error("not_found", "handle");
  const off = Math.max(0, arg.offset | 0);
  const end = Math.min(buf.length, off + Math.max(0, arg.length | 0));
  return { bytes: b64(buf.subarray(off, end)) };
}

export async function sign(request) {
  let h = {};
  try { h = JSON.parse(request.context || "{}"); } catch (e) { h = {}; }
  return { headers: Object.assign({ "User-Agent": UA }, h) };
}

export async function categories() {
  const out = [
    { id: "c-peliculas", title: "Películas", ref: "b:peliculas" },
    { id: "c-series", title: "Series", ref: "b:series" },
    { id: "c-animes", title: "Animes", ref: "b:animes" },
    { id: "c-doramas", title: "Doramas", ref: "b:generos/dorama" }
  ];
  for (const g of ["accion", "comedia", "terror", "drama", "suspense", "romance", "animacion", "ciencia-ficcion"]) {
    out.push({ id: "g-" + g, title: g.charAt(0).toUpperCase() + g.slice(1).replace("-", " "), ref: "b:generos/" + g });
  }
  return out;
}