"use strict";
// Scanner carte 2.0 — app installabile (PWA). Tutto gira sul telefono: foto, lettura del codice, invio al Google Drive dell'utente.
const GOOGLE_CLIENT_ID = "626007066305-ht5ijmuoslepfcr3gl24r64f659hl4rk.apps.googleusercontent.com";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const FOLDER_NAME = "Scanner carte", SHEET_NAME = "Scanner carte - elenco";
const HEADER = ["data", "lotto", "gioco", "lingua", "codice", "nome", "set", "numero", "rarità", "foto fronte", "foto retro", "id"];

const $ = id => document.getElementById(id);
const video = $("video"), guide = $("guide");
const sleep = ms => new Promise(r => setTimeout(r, ms));
let toastT;
function toast(t){ const e = $("toast"); e.textContent = t; e.style.display = "block"; clearTimeout(toastT); toastT = setTimeout(() => e.style.display = "none", 2600); }
function say(t, t2){ $("status").textContent = t || ""; if(t2 !== undefined) $("status2").textContent = t2; }

// ---------- impostazioni ----------
const S = (() => { try { return JSON.parse(localStorage.getItem("sc2") || "{}"); } catch(e) { return {}; } })();
function saveS(){ try { localStorage.setItem("sc2", JSON.stringify(S)); } catch(e) {} }

// ---------- archivio sul telefono ----------
let db = null, cards = [];
function openDb(){
  return new Promise(res => {
    try {
      const r = indexedDB.open("scanner-carte", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("cards", {keyPath:"id"});
      r.onsuccess = () => res(r.result); r.onerror = () => res(null);
    } catch(e) { res(null); }
  });
}
function store(op, arg){ if(!db) return; try { db.transaction("cards","readwrite").objectStore("cards")[op](arg); } catch(e) {} }
function save(c){ if(cards.includes(c)){ store("put", c); refresh(); } }

// ================= FOTOCAMERA E ANALISI =================
const W = 42, H = 59, TICK = 150;
const small = document.createElement("canvas"); small.width = W; small.height = H;
const sctx = small.getContext("2d", {willReadFrequently:true});
let roi = null, background = null, bgHi = null, running = false, prev = null, stable = 0, busy = false, audio = null;
let PIX = 60, STABLE_DIFF = 5;
let camTrack = null, camCaps = {};

function sample(){ sctx.drawImage(video, roi.x, roi.y, roi.w, roi.h, 0, 0, W, H); return sctx.getImageData(0,0,W,H).data; }
function diff(a,b){ let s = 0; for(let i=0;i<a.length;i+=4) s += Math.abs(a[i]-b[i]) + Math.abs(a[i+1]-b[i+1]) + Math.abs(a[i+2]-b[i+2]); return s / (W*H*3); }
// tappetino vuoto: media di più fotogrammi, e soglie misurate sul rumore della fotocamera
function calibrate(frames){
  const n = frames.length, mean = new Uint8ClampedArray(frames[0].length), d = [];
  for(let i=0;i<mean.length;i++){ let s = 0; for(const f of frames) s += f[i]; mean[i] = Math.round(s / n); }
  for(const f of frames) for(let i=0;i<f.length;i+=4) d.push(Math.abs(f[i]-mean[i]) + Math.abs(f[i+1]-mean[i+1]) + Math.abs(f[i+2]-mean[i+2]));
  d.sort((x,y) => x - y);
  PIX = Math.max(20, Math.min(60, d[Math.floor(d.length*0.995)] + 8));
  let fd = 0; for(let k=1;k<n;k++) fd = Math.max(fd, diff(frames[k], frames[k-1]));
  STABLE_DIFF = Math.max(5, Math.min(20, fd * 1.5 + 1));
  return mean;
}
function coverage(a,b){ let k = 0; for(let i=0;i<a.length;i+=4) if(Math.abs(a[i]-b[i]) + Math.abs(a[i+1]-b[i+1]) + Math.abs(a[i+2]-b[i+2]) > PIX) k++; return k * 100 / (W*H); }
const PRESENT = 25;                                       // % di cornice coperta per dire "c'è una carta"

// --- ritaglio sui bordi della carta, con qualche millimetro di margine ---
const DW = 240;
function area(sw, sh){ const e = 0.15, x = Math.max(0, roi.x - roi.w*e), y = Math.max(0, roi.y - roi.h*e); return {x, y, w: Math.min(sw - x, roi.w*(1+2*e)), h: Math.min(sh - y, roi.h*(1+2*e))}; }
function grab(src, A){ const c = document.createElement("canvas"); c.width = DW; c.height = Math.round(DW*A.h/A.w); const g = c.getContext("2d", {willReadFrequently:true}); g.drawImage(src, A.x, A.y, A.w, A.h, 0, 0, c.width, c.height); return g.getImageData(0, 0, c.width, c.height); }
function cardBox(src, sw, sh){
  if(!bgHi) return null;
  const A = area(sw, sh), cur = grab(src, A);
  if(cur.width !== bgHi.width || cur.height !== bgHi.height) return null;
  const w = cur.width, h = cur.height, a = cur.data, b = bgHi.data, rows = new Uint32Array(h), cols = new Uint32Array(w);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++){ const i = (y*w + x)*4; if(Math.abs(a[i]-b[i]) + Math.abs(a[i+1]-b[i+1]) + Math.abs(a[i+2]-b[i+2]) > PIX){ rows[y]++; cols[x]++; } }
  const edge = arr => { const max = Math.max(...arr), t = Math.max(2, max*0.04), p = arr.indexOf(max); let s = p, e = p;
    for(let i = p, gap = 0; i >= 0 && gap <= 3; i--){ if(arr[i] > t){ s = i; gap = 0; } else gap++; }
    for(let i = p, gap = 0; i < arr.length && gap <= 3; i++){ if(arr[i] > t){ e = i; gap = 0; } else gap++; } return [s, e]; };
  const [y0, y1] = edge(rows), [x0, x1] = edge(cols);
  if(x1 - x0 < w*0.2 || y1 - y0 < h*0.2) return null;
  const sx = A.w / w, sy = A.h / h;
  let bx = A.x + x0*sx, by = A.y + y0*sy, bw = (x1 - x0 + 1)*sx, bh = (y1 - y0 + 1)*sy;
  const raw = Math.max(bw, bh) / Math.min(bw, bh);
  if(raw > 1.397*1.25 || raw < 1.397/1.25 || (y1 - y0) > h*0.95 || (x1 - x0) > w*0.95) return null;
  const portrait = bh >= bw;
  if(portrait && bw < bh*63/88){ const n = bh*63/88; bx -= (n - bw)/2; bw = n; }
  if(!portrait && bh < bw*63/88){ const n = bw*63/88; by -= (n - bh)/2; bh = n; }
  return {x: bx, y: by, w: bw, h: bh};
}
function cropRect(src, sw, sh){
  const box = cardBox(src, sw, sh);
  if(!box){ const m = 0.04, x = Math.max(0, roi.x - roi.w*m), y = Math.max(0, roi.y - roi.h*m); return {x, y, w: Math.min(sw - x, roi.w*(1+2*m)), h: Math.min(sh - y, roi.h*(1+2*m))}; }
  const m = Math.max(box.w, box.h) * (+S.margin || 3) / 88, x = Math.max(0, box.x - m), y = Math.max(0, box.y - m);
  return {x, y, w: Math.min(sw - x, box.w + 2*m), h: Math.min(sh - y, box.h + 2*m)};
}
function photo(){
  const r = cropRect(video, video.videoWidth, video.videoHeight);
  const c = document.createElement("canvas"); c.width = Math.round(r.w); c.height = Math.round(r.h);
  c.getContext("2d").drawImage(video, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error("foto non riuscita")), "image/jpeg", 0.92));
}
function beep(freq, times){
  try {
    if(audio) for(let i=0;i<times;i++){ const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = freq; g.gain.value = 0.2; o.connect(g); g.connect(audio.destination); o.start(audio.currentTime + i*0.18); o.stop(audio.currentTime + i*0.18 + 0.12); }
    if(navigator.vibrate) navigator.vibrate(times > 1 ? [60,50,60] : 60);
  } catch(e) {}
}

// --- riquadri di codice e nome (frazioni della carta: x0, x1, y0, y1), larghi apposta ---
const ZONES = {
  "One Piece": {code: [0.50, 0.97, 0.83, 1.00], name: [0.08, 0.92, 0.74, 0.93]},
  "Pokemon":   {code: [0.02, 0.60, 0.83, 1.00], name: [0.04, 0.80, 0.02, 0.14]}
};
function drawZones(){
  const z = ZONES[$("game").value];
  for(const [id, [x0, x1, y0, y1]] of [["zCode", z.code], ["zName", z.name]])
    Object.assign($(id).style, {left: x0*100 + "%", width: (x1-x0)*100 + "%", top: y0*100 + "%", height: (y1-y0)*100 + "%"});
}
function layout(){
  const vw = video.videoWidth, vh = video.videoHeight; if(!vw) return;
  let h = vh*0.82, w = h*63/88; if(w > vw*0.88){ w = vw*0.88; h = w*88/63; }
  roi = {x:(vw-w)/2, y:(vh-h)/2, w, h};
  $("viewer").style.aspectRatio = vw + "/" + vh;            // il riquadro prende le proporzioni della fotocamera
  Object.assign(guide.style, {display: "block", left: roi.x/vw*100 + "%", top: roi.y/vh*100 + "%", width: w/vw*100 + "%", height: h/vh*100 + "%"});
}

// --- messa a fuoco automatica sulla zona del codice ---
async function setCam(c){ try { await camTrack.applyConstraints({advanced: [c]}); return true; } catch(e) { return false; } }
async function focusAt(x, y){
  if(!camTrack) return;
  const f = camCaps.focusMode || [], c = {};
  if(camCaps.pointsOfInterest) c.pointsOfInterest = [{x, y}];
  if(f.includes("single-shot")) c.focusMode = "single-shot"; else if(f.includes("continuous")) c.focusMode = "continuous";
  if(Object.keys(c).length) await setCam(c);
}
async function backToContinuous(){ if((camCaps.focusMode || []).includes("continuous")) await setCam({focusMode: "continuous"}); }
function codePoint(){ const z = ZONES[$("game").value].code; return [(roi.x + roi.w*(z[0]+z[1])/2) / video.videoWidth, (roi.y + roi.h*(z[2]+z[3])/2) / video.videoHeight]; }
function sharpness(){
  const z = ZONES[$("game").value].code, sx = roi.x + roi.w*z[0], sy = roi.y + roi.h*z[2], sw = roi.w*(z[1]-z[0]), sh = roi.h*(z[3]-z[2]);
  const Wd = 240, Hd = Math.max(8, Math.round(Wd*sh/sw)), c = document.createElement("canvas"); c.width = Wd; c.height = Hd;
  const g = c.getContext("2d", {willReadFrequently:true}); g.drawImage(video, sx, sy, sw, sh, 0, 0, Wd, Hd);
  const d = g.getImageData(0, 0, Wd, Hd).data, L = new Float32Array(Wd*Hd);
  for(let i=0;i<L.length;i++) L[i] = 0.3*d[i*4] + 0.59*d[i*4+1] + 0.11*d[i*4+2];
  let s = 0, s2 = 0, n = 0;
  for(let y=1;y<Hd-1;y++) for(let x=1;x<Wd-1;x++){ const i = y*Wd + x, v = 4*L[i] - L[i-1] - L[i+1] - L[i-Wd] - L[i+Wd]; s += v; s2 += v*v; n++; }
  return n ? s2/n - (s/n)*(s/n) : 0;
}
async function focusForShot(){
  await focusAt(...codePoint());
  let best = 0;
  for(let k=0;k<10;k++){ await sleep(150); const s = sharpness(); if(s > best) best = s; if(k >= 3 && s >= best*0.9) break; }
}
let focusedCard = false;
async function autoFocusCard(present, still){
  if(!present){ focusedCard = false; return; }
  if(focusedCard || !still || !camTrack) return;
  focusedCard = true; await focusAt(...codePoint()); setTimeout(backToContinuous, 1200);
}

// --- avvio fotocamera e misura del tappetino ---
async function startCamera(){
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const stream = await navigator.mediaDevices.getUserMedia({audio:false, video:{facingMode:"environment", width:{ideal:3840}, height:{ideal:2160}}});
    video.srcObject = stream; await video.play(); layout();
    camTrack = stream.getVideoTracks()[0];
    try { camCaps = camTrack.getCapabilities ? camTrack.getCapabilities() : {}; } catch(e) { camCaps = {}; }
    await backToContinuous();
    try { await navigator.wakeLock.request("screen"); } catch(e) {}
    showMatStep();
  } catch(e) {
    $("camMsg").textContent = "La fotocamera non è disponibile. Consenti l'accesso alla fotocamera per questo sito nelle impostazioni del browser, poi riprova.";
    $("camBtn").textContent = "Riprova";
  }
}
function showMatStep(){
  running = false; background = null; bgHi = null; $("shutter").disabled = true;
  $("camOverlay").style.display = "flex";
  $("camMsg").textContent = "Lascia il tappetino vuoto, senza carte né mani, e tieni il telefono fermo.";
  $("camBtn").textContent = "Misura il tappetino";
  $("camBtn").onclick = measureMat;
  say("", "");
}
async function measureMat(){
  $("camBtn").disabled = true; $("camMsg").textContent = "Misuro il tappetino…";
  const frames = [];
  for(let k=0;k<6;k++){ frames.push(new Uint8ClampedArray(sample())); await sleep(120); }
  background = calibrate(frames); bgHi = grab(video, area(video.videoWidth, video.videoHeight));
  $("camBtn").disabled = false; $("camOverlay").style.display = "none";
  $("shutter").disabled = false; running = true; prev = null; stable = 0; updateShutter(); tick();
}
video.addEventListener("resize", () => { const wasRunning = running; layout(); if(wasRunning && background) showMatStep(); });

async function tick(){
  if(!running) return;
  if(!busy && currentTab === "scan"){
    try {
      const img = sample();
      const present = coverage(img, background) > PRESENT;
      stable = prev && diff(img, prev) < STABLE_DIFF ? stable + 1 : 0;
      prev = new Uint8ClampedArray(img);
      autoFocusCard(present, stable >= 2);
      guide.classList.toggle("ok", present && stable >= 2);
      if(!busy) say(present ? (stable >= 2 ? "Carta ferma: scatta il " + (waitingBack ? "retro" : "fronte") : "Tieni ferma la carta") : (waitingBack ? "Gira la carta e appoggiala" : "Appoggia il fronte della carta"));
    } catch(e) {}
  }
  setTimeout(tick, TICK);
}

// --- scatto: fronte, poi retro ---
let waitingBack = false, pendingFront = null;
function updateShutter(){
  $("shutter").classList.toggle("back", waitingBack);
  $("sideLbl").innerHTML = waitingBack ? "RETRO<br>2 di 2" : "FRONTE<br>1 di 2";
  $("cancelSide").style.visibility = waitingBack ? "visible" : "hidden";
}
$("shutter").onclick = async () => {
  if(busy || !running) return;
  busy = true; $("shutter").disabled = true;
  try {
    say("Metto a fuoco…");
    await focusForShot();
    if(coverage(sample(), background) <= PRESENT){ say("Non vedo la carta nella cornice"); beep(300, 1); await backToContinuous(); return; }
    const blob = await photo();
    await backToContinuous();
    if(!waitingBack){
      pendingFront = blob; waitingBack = true; beep(800, 1);
    } else {
      const card = {id: Date.now(), created: new Date().toISOString(), code:"", state:"lettura", sent:false,
        game: $("game").value, lang: $("lang").value, lotto: S.lotto || "", fronte: pendingFront, retro: blob};
      pendingFront = null; waitingBack = false;
      cards.push(card); store("put", card); enqueue(card); beep(1200, 2);
      setLastThumb(card); refresh();
    }
    updateShutter();
  } catch(e) { say("Errore: " + e.message); }
  finally { busy = false; $("shutter").disabled = false; }
};
$("cancelSide").onclick = () => { pendingFront = null; waitingBack = false; updateShutter(); toast("Fronte annullato"); };
let thumbUrl = null;
function setLastThumb(c){ if(thumbUrl) URL.revokeObjectURL(thumbUrl); thumbUrl = URL.createObjectURL(c.fronte); $("lastThumb").src = thumbUrl; $("lastThumb").onclick = () => openCard(c); }

// ================= LETTURA DI CODICE, NOME E LINGUA =================
let worker = null, queue = Promise.resolve();
const CODE_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-/ ", ALL_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-/. ";
function getWorker(){
  if(!worker) worker = (async () => { const w = await Tesseract.createWorker("eng"); await w.setParameters({tessedit_pageseg_mode:"11", tessedit_char_whitelist: ALL_CHARS}); return w; })().catch(e => { worker = null; throw e; });
  return worker;
}
function parseCode(text, game){
  const t = text.replace(/[–—_]/g, "-");
  const dig = s => s.toUpperCase().replace(/[OQD]/g,"0").replace(/[IL]/g,"1").replace(/S/g,"5").replace(/B/g,"8").replace(/Z/g,"2");
  if(game === "One Piece"){
    const u = t.toUpperCase();
    let m = u.match(/(PRB|[O0]P|ST|EB) ?([0-9OQDILSBZ]{2}) ?-? ?([0-9OQDILSBZ]{3})/);
    if(m) return {code: m[1].replace("0P","OP") + dig(m[2]) + "-" + dig(m[3]), full:true};
    m = u.match(/(?:^|[^A-Z])P ?- ?(\d{3})(?!\d)/);
    return m ? {code:"P-" + m[1], full:true} : null;
  }
  const n = t.match(/([0-9OIl]{3}) ?\/ ?([0-9OIl]{3})/);
  if(!n) return null;
  const west = t.match(/\b([A-Z]{3}) ?(EN|IT|FR|DE|ES)\b/);
  const asia = t.match(/\b(CSV?\d{1,2}(?:\.\d)?[A-Z]?|SV\d{1,2}[A-Z]?|SM\d{1,2}[A-Z]?|S\d{1,2}[A-Z]?|M\d[A-Z]?)\b/i);
  const lang = west ? west[2] : asia ? (/^CS/i.test(asia[1]) ? "CN" : "JP") : "";
  const set = west ? west[1] : asia ? asia[1].toUpperCase() : "";
  return {code: (set ? set + " " : "") + dig(n[1]) + "/" + dig(n[2]), full: !!set, lang};
}
const EN_WORDS = ["the","your","this","you","may","card","cards","opponent","opponent's","turn","character","characters","add","hand","deck","play","rest","gains","during","from","when","then","other","and","give","power","cost","base","attack","attacking","leader","life","trash","draw","reveal","place","bottom","top","instead"];
async function readLangOP(w, bmp, card){
  const c = document.createElement("canvas"), sx = card.x + card.w*0.05, sw = card.w*0.9, sy = card.y + card.h*0.45, sh = card.h*0.42;
  c.width = 1600; c.height = Math.round(1600*sh/sw);
  const g = c.getContext("2d"); g.filter = "grayscale(1) contrast(1.4)"; g.drawImage(bmp, sx, sy, sw, sh, 0, 0, c.width, c.height);
  const words = (await w.recognize(c)).data.text.toLowerCase().match(/[a-z']+/g) || [];
  return new Set(words.filter(x => EN_WORDS.includes(x))).size >= 2 ? "EN" : "JP";
}
function band(bmp, x0, x1, invert){
  const sx = bmp.width*x0, sw = bmp.width*(x1-x0), sy = bmp.height*0.80, sh = bmp.height*0.19;
  const c = document.createElement("canvas"); c.width = 1600; c.height = Math.round(1600*sh/sw);
  const g = c.getContext("2d"); g.filter = "grayscale(1) contrast(1.5)" + (invert ? " invert(1)" : ""); g.drawImage(bmp, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c;
}
// trova la carta dentro la foto: più criteri, vince il rettangolo con le proporzioni di una carta
function locateCard(bmp){
  const S2 = 300, h = Math.round(S2*bmp.height/bmp.width), cv = document.createElement("canvas"); cv.width = S2; cv.height = h;
  const g = cv.getContext("2d", {willReadFrequently:true}); g.drawImage(bmp, 0, 0, S2, h);
  const d = g.getImageData(0, 0, S2, h).data, N = S2*h, lum = new Float32Array(N), sat = new Float32Array(N);
  for(let i=0;i<N;i++){ const r = d[i*4], gg = d[i*4+1], b = d[i*4+2]; lum[i] = 0.3*r + 0.59*gg + 0.11*b; sat[i] = Math.max(r,gg,b) - Math.min(r,gg,b); }
  const otsu = arr => { const hist = new Array(256).fill(0); for(const v of arr) hist[Math.max(0, Math.min(255, v|0))]++; let sum = 0; for(let i=0;i<256;i++) sum += i*hist[i];
    let sB = 0, wB = 0, best = 0, t = 128; for(let i=0;i<256;i++){ wB += hist[i]; if(!wB) continue; const wF = N - wB; if(!wF) break; sB += i*hist[i]; const mB = sB/wB, mF = (sum - sB)/wF, v = wB*wF*(mB - mF)*(mB - mF); if(v > best){ best = v; t = i; } } return t; };
  const border = []; for(let x=0;x<S2;x+=3) border.push(S2 + x, (h-2)*S2 + x); for(let y=0;y<h;y+=3) border.push(y*S2 + 1, y*S2 + S2 - 2);
  const med = [0,1,2].map(k => border.map(i => d[i*4+k]).sort((a,b) => a-b)[border.length >> 1]);
  const tl = otsu(lum), ts = otsu(sat);
  const tests = [i => Math.abs(d[i*4]-med[0]) + Math.abs(d[i*4+1]-med[1]) + Math.abs(d[i*4+2]-med[2]) > 70, i => lum[i] > tl, i => lum[i] <= tl, i => sat[i] > Math.max(40, ts)];
  const run = arr => { const t = Math.max(...arr)*0.35; let bs = -1, be = -1, s = -1;
    for(let i=0;i<=arr.length;i++){ if(i < arr.length && arr[i] > t){ if(s < 0) s = i; } else if(s >= 0){ if(i - 1 - s > be - bs){ bs = s; be = i - 1; } s = -1; } } return [bs, be]; };
  let best = null;
  for(const test of tests){
    const rows = new Uint32Array(h), cols = new Uint32Array(S2);
    for(let y=0;y<h;y++) for(let x=0;x<S2;x++) if(test(y*S2 + x)){ rows[y]++; cols[x]++; }
    const [y0, y1] = run(rows), [x0, x1] = run(cols); if(x0 < 0 || y0 < 0) continue;
    const w = x1 - x0 + 1, hh = y1 - y0 + 1, ar = w*hh/N, err = Math.abs(Math.log((hh/w)/(88/63)));
    if(ar < 0.08 || ar > 0.97) continue;
    if(!best || err < best.err) best = {x0, y0, w, hh, err};
  }
  if(!best || best.err > 0.15) return {x:0, y:0, w:bmp.width, h:bmp.height};
  const k = bmp.width / S2; return {x: best.x0*k, y: best.y0*k, w: best.w*k, h: best.hh*k};
}
function stripCrop(bmp, card, rx0, rx1, ry0, ry1, invert){
  const sx = card.x + card.w*rx0, sy = card.y + card.h*ry0, sw = card.w*(rx1-rx0), sh = card.h*(ry1-ry0);
  const Hh = 90, Wd = Math.max(1, Math.round(Hh*sw/sh)), c = document.createElement("canvas"); c.width = Wd; c.height = Hh;
  const g = c.getContext("2d", {willReadFrequently:true}); g.filter = "grayscale(1)"; g.drawImage(bmp, sx, sy, sw, sh, 0, 0, Wd, Hh);
  const im = g.getImageData(0, 0, Wd, Hh), a = im.data, hist = new Array(256).fill(0);
  for(let i=0;i<a.length;i+=4) hist[a[i]]++;
  const tot = Wd*Hh; let sum = 0; for(let i=0;i<256;i++) sum += i*hist[i];
  let sB = 0, wB = 0, best = 0, thr = 128;
  for(let i=0;i<256;i++){ wB += hist[i]; if(!wB) continue; const wF = tot - wB; if(!wF) break; sB += i*hist[i]; const mB = sB/wB, mF = (sum - sB)/wF, v = wB*wF*(mB - mF)*(mB - mF); if(v > best){ best = v; thr = i; } }
  for(let i=0;i<a.length;i+=4){ let v = a[i] > thr ? 255 : 0; if(invert) v = 255 - v; a[i] = a[i+1] = a[i+2] = v; }
  g.putImageData(im, 0, 0);
  const o = document.createElement("canvas"); o.width = Wd + 40; o.height = Hh + 40;
  const og = o.getContext("2d"); og.fillStyle = "#fff"; og.fillRect(0, 0, o.width, o.height); og.drawImage(c, 20, 20);
  return o;
}
async function readName(w, bmp, card, game){
  const [x0, x1, y0, y1] = ZONES[game].name, sx = card.x + card.w*x0, sw = card.w*(x1-x0), sy = card.y + card.h*y0, sh = card.h*(y1-y0);
  let text = "";
  for(const inv of [false, true]){
    const cv = document.createElement("canvas"); cv.width = 1400; cv.height = Math.round(1400*sh/sw);
    const g = cv.getContext("2d"); g.filter = "grayscale(1) contrast(1.6)" + (inv ? " invert(1)" : ""); g.drawImage(bmp, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
    text += " " + (await w.recognize(cv)).data.text;
  }
  return text;
}
function nameMatches(dbName, text){
  const norm = s => String(s || "").toUpperCase().normalize("NFD").replace(/[^A-Z0-9 ]+/g, " ");
  const T = norm(text).replace(/ /g, ""), words = norm(dbName).split(" ").filter(x => x.length >= 3);
  if(!words.length || !T) return false;
  const near = word => { if(T.includes(word)) return true; if(word.length < 5) return false;
    for(let i = 0; i + word.length <= T.length; i++){ let diff = 0; for(let k = 0; k < word.length && diff <= 1; k++) if(T[i+k] !== word[k]) diff++; if(diff <= 1) return true; } return false; };
  return words.filter(near).length >= Math.ceil(words.length / 2);
}
async function readCode(c){
  const w = await getWorker(), bmp = await createImageBitmap(c.fronte), card = locateCard(bmp);
  const found = new Map(), langVotes = {};
  const add = r => { if(!r) return false; if(r.lang) langVotes[r.lang] = (langVotes[r.lang] || 0) + 1; const f = found.get(r.code) || {...r, n:0}; f.n++; found.set(r.code, f); return f.n >= 2 && f.full; };
  const [x0, x1, cy0, cy1] = ZONES[c.game].code;
  await w.setParameters({tessedit_char_whitelist: CODE_CHARS});
  let done = false;
  for(let y = cy0; y + 0.035 <= cy1 + 0.005 && !done; y += 0.015)
    for(const inv of [true, false]) if(add(parseCode((await w.recognize(stripCrop(bmp, card, x0, x1, y, y + 0.035, inv))).data.text, c.game))){ done = true; break; }
  await w.setParameters({tessedit_char_whitelist: ALL_CHARS});
  const nameText = await readName(w, bmp, card, c.game);
  if(!done) done = add(parseCode(nameText, c.game));
  if(!done){ const side = c.game === "One Piece" ? [0.45, 1] : [0, 0.6];
    for(const p of [[...side,false], [...side,true], [0,1,false], [0,1,true]]) if(add(parseCode((await w.recognize(band(bmp, ...p))).data.text, c.game))) break; }
  let lang = Object.keys(langVotes).sort((a,b) => langVotes[b] - langVotes[a])[0] || "";
  if(c.lang === "AUTO" && c.game === "One Piece") lang = await readLangOP(w, bmp, card);
  const list = [...found.values()].sort((a,b) => (b.full - a.full) || (b.n - a.n)), best = list[0];
  if(!best) return {code:"", sure:false, lang, nameText};
  return {code: best.code, sure: best.full && best.n >= 2 && !list.some(o => o !== best && o.full && o.n >= best.n), lang, nameText, single: best.full && list.filter(o => o.full).length === 1};
}
function enqueue(c){
  queue = queue.then(async () => {
    if(!cards.includes(c) || c.edited) return;
    try {
      const r = await readCode(c);
      if(c.edited) return;
      c.code = r.code; c.state = r.sure ? "ok" : "controllare"; c.error = "";
      const auto = c.lang === "AUTO";
      if(auto){ c.lang = r.lang || (c.game === "One Piece" ? "EN" : "IT"); if(!r.lang){ c.state = "controllare"; c.error = "lingua da controllare"; } }
      if(!c.code){ c.state = "controllare"; c.error = "codice non letto"; }
      else {
        const found = await identify(c);
        if(c.edited) return;
        if(!found){ c.state = "controllare"; c.error = c.error || "nome non trovato: controlla il codice"; }
        else if(auto && !r.lang && c.game !== "One Piece"){ c.state = "controllare"; c.error = "lingua da controllare"; }
        else {
          c.nameOk = nameMatches(c.name, r.nameText);
          if(r.sure || c.nameOk || (r.single && c.lang === "JP")) c.state = "ok";
          else { c.state = "controllare"; c.error = "nome non confermato"; }
        }
      }
    } catch(e) { if(c.edited) return; c.state = "controllare"; c.error = "lettura non riuscita: controlla la connessione"; }
    save(c); autoSend();
  });
}

// --- nome della carta dai database pubblici ---
const TCGDEX = "https://api.tcgdex.net/v2/", cache = new Map();
async function getJSON(u){ if(!cache.has(u)) cache.set(u, fetch(u).then(r => r.ok ? r.json() : null).catch(() => null)); const v = await cache.get(u); if(v === null) cache.delete(u); return v; }
async function identify(c){
  c.name = ""; c.setName = ""; c.number = ""; c.rarity = ""; c.error = "";
  const code = c.code.trim().toUpperCase(); if(!code) return false;
  if(c.game === "One Piece"){
    const kind = code.startsWith("P-") ? "promos" : code.startsWith("ST") ? "decks" : "sets";
    const list = await getJSON("https://optcgapi.com/api/" + kind + "/card/" + encodeURIComponent(code) + "/");
    if(!Array.isArray(list) || !list.length) return false;
    const base = list.find(x => !/\(/.test(x.card_name || "")) || list[0];
    c.name = String(base.card_name || "").replace(/\s*-\s*[A-Z0-9]+-\d+\s*$/, "").replace(/\s*\([^)]*\)\s*$/, "").trim();
    c.setName = base.set_name || ""; c.number = code; c.rarity = base.rarity || "";
    return !!c.name;
  }
  const m = code.match(/^(?:(\S+)\s+)?(\d+)\/(\d+)$/); if(!m) return false;
  const setCode = m[1], num = m[2], total = m[3];
  const lang = {IT:"it", FR:"fr", DE:"de", ES:"es", JP:"ja", KR:"ko", CN:"zh-cn"}[c.lang] || "en";
  c.number = num + "/" + total;
  let ids = [];
  if(setCode && lang !== "it" && lang !== "en") ids = [setCode];
  else if(setCode){ const s = await getJSON(TCGDEX + "en/sets?abbreviation.official=" + encodeURIComponent(setCode)); if(Array.isArray(s)) ids = s.map(x => x.id); }
  else { const s = await getJSON(TCGDEX + lang + "/sets?cardCount.official=" + Number(total)); if(Array.isArray(s)) ids = s.map(x => x.id); }
  let found = [];
  for(const id of ids.slice(0, 6)){
    let card = null, inLang = false;
    for(const l of [lang, "en"]){
      for(const n of [num, String(Number(num))]){ card = await getJSON(TCGDEX + l + "/sets/" + encodeURIComponent(id) + "/" + n); if(card && card.name) break; }
      if(card && card.name){ inLang = l === lang; break; }
    }
    if(card && card.name) found.push({...card, inLang});
  }
  if(found.length > 1 && found.filter(f => f.inLang).length === 1) found = found.filter(f => f.inLang);
  if(found.length > 1){ c.error = "più set possibili: scrivi anche la sigla del set"; return false; }
  if(!found.length) return false;
  c.name = found[0].name; c.setName = (found[0].set && found[0].set.name) || ""; c.rarity = found[0].rarity || "";
  return true;
}

// ================= GOOGLE DRIVE =================
let token = null, tokenExp = 0, tokenClient = null, tokenWait = null;
try { const t = JSON.parse(localStorage.getItem("sc2tok") || "null"); if(t && t.exp > Date.now() + 60000){ token = t.token; tokenExp = t.exp; } } catch(e) {}
function gisReady(){ return !!(window.google && google.accounts && google.accounts.oauth2); }
function getTokenClient(){
  if(!tokenClient && gisReady()) tokenClient = google.accounts.oauth2.initTokenClient({client_id: GOOGLE_CLIENT_ID, scope: DRIVE_SCOPE,
    callback: r => { const w = tokenWait; tokenWait = null; if(r && r.access_token){ token = r.access_token; tokenExp = Date.now() + (r.expires_in - 60)*1000;
      try { localStorage.setItem("sc2tok", JSON.stringify({token, exp: tokenExp})); } catch(e) {} w && w.res(token); } else w && w.rej(new Error(r && r.error || "accesso negato")); },
    error_callback: e => { const w = tokenWait; tokenWait = null; w && w.rej(new Error(e && e.type === "popup_closed" ? "finestra chiusa" : "accesso non riuscito")); }});
  return tokenClient;
}
// chiede il permesso a Google (con interactive=true si può aprire la finestra di Google)
function ensureToken(interactive){
  if(token && Date.now() < tokenExp) return Promise.resolve(token);
  if(!interactive) return Promise.reject(new Error("serve ricollegare Google Drive"));
  const tc = getTokenClient(); if(!tc) return Promise.reject(new Error("Google non è ancora pronto, riprova tra un attimo"));
  return new Promise((res, rej) => { tokenWait = {res, rej}; tc.requestAccessToken({prompt: S.gConnected ? "" : "consent"}); });
}
async function gfetch(url, opt = {}){
  const t = await ensureToken(false);
  const r = await fetch(url, {...opt, headers: {...(opt.headers || {}), Authorization: "Bearer " + t}});
  if(r.status === 401){ token = null; throw new Error("serve ricollegare Google Drive"); }
  if(!r.ok) throw new Error("Google ha risposto " + r.status);
  return r.status === 204 ? null : r.json();
}
const DRIVE = "https://www.googleapis.com/drive/v3/files", SHEETS = "https://sheets.googleapis.com/v4/spreadsheets/";
async function findOrCreate(name, mime, parent){
  const q = "name='" + name.replace(/'/g, "\\'") + "' and mimeType='" + mime + "' and trashed=false" + (parent ? " and '" + parent + "' in parents" : "");
  const r = await gfetch(DRIVE + "?q=" + encodeURIComponent(q) + "&fields=files(id)&spaces=drive");
  if(r.files && r.files.length) return {id: r.files[0].id, isNew: false};
  const f = await gfetch(DRIVE + "?fields=id", {method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({name, mimeType: mime, parents: parent ? [parent] : undefined})});
  return {id: f.id, isNew: true};
}
// cartella e foglio nel Drive dell'utente (li ritrova se esistono già, anche da un altro telefono)
async function ensureDriveFiles(){
  if(S.folderId && S.sheetId) return;
  const folder = await findOrCreate(FOLDER_NAME, "application/vnd.google-apps.folder");
  const sheet = await findOrCreate(SHEET_NAME, "application/vnd.google-apps.spreadsheet", folder.id);
  if(sheet.isNew){
    await gfetch(SHEETS + sheet.id + "/values/A1:L1?valueInputOption=RAW", {method:"PUT", headers:{"Content-Type":"application/json"}, body: JSON.stringify({values: [HEADER]})});
    const info = await gfetch(SHEETS + sheet.id + "?fields=sheets.properties.sheetId"), gid = info.sheets[0].properties.sheetId;
    await gfetch(SHEETS + sheet.id + ":batchUpdate", {method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({requests: [
      {updateSheetProperties: {properties: {sheetId: gid, gridProperties: {frozenRowCount: 1}}, fields: "gridProperties.frozenRowCount"}},
      {repeatCell: {range: {sheetId: gid, startRowIndex: 0, endRowIndex: 1}, cell: {userEnteredFormat: {textFormat: {bold: true}}}, fields: "userEnteredFormat.textFormat.bold"}},
      {repeatCell: {range: {sheetId: gid, startColumnIndex: 9, endColumnIndex: 11}, cell: {userEnteredFormat: {wrapStrategy: "CLIP"}}, fields: "userEnteredFormat.wrapStrategy"}},
      {updateDimensionProperties: {range: {sheetId: gid, dimension: "COLUMNS", startIndex: 9, endIndex: 11}, properties: {pixelSize: 110}, fields: "pixelSize"}}
    ]})});
  }
  S.folderId = folder.id; S.sheetId = sheet.id; saveS();
}
async function uploadPhoto(blob, name){
  const meta = {name, parents: [S.folderId], mimeType: "image/jpeg"}, boundary = "sc" + Math.random().toString(36).slice(2);
  const body = new Blob(["--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + JSON.stringify(meta) + "\r\n--" + boundary + "\r\nContent-Type: image/jpeg\r\n\r\n", blob, "\r\n--" + boundary + "--"]);
  const f = await gfetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id", {method:"POST", headers:{"Content-Type": "multipart/related; boundary=" + boundary}, body});
  // link diretto all'immagine, apribile da chi ha il link: serve per importare il foglio nei negozi online
  await gfetch(DRIVE + "/" + f.id + "/permissions", {method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({type:"anyone", role:"reader"})});
  return "https://drive.google.com/uc?export=view&id=" + f.id;
}
const pad = n => String(n).padStart(2, "0");
function day(t){ const d = new Date(t); return "" + d.getFullYear() + pad(d.getMonth()+1) + pad(d.getDate()); }
let sending = false;
async function sendReady(interactive){
  if(sending) return;
  const todo = cards.filter(c => c.state === "ok" && !c.sent); if(!todo.length) return;
  sending = true; refresh();
  let done = 0;
  try {
    await ensureToken(interactive);
    await ensureDriveFiles();
    for(const c of todo){
      const base = (c.code.replace(/[^A-Za-z0-9-]+/g, "-") || "SENZA-CODICE") + "_" + c.lang + "_" + day(c.id) + "_" + (c.id % 1000000);
      if(!c.urlFronte){ c.urlFronte = await uploadPhoto(c.fronte, base + "_fronte.jpg"); store("put", c); }
      if(!c.urlRetro){ c.urlRetro = await uploadPhoto(c.retro, base + "_retro.jpg"); store("put", c); }
      const txt = v => { const s = String(v || ""); return /^[=+\-@]/.test(s) ? "'" + s : s; };
      const d = new Date(c.created || c.id);
      const row = [d.toLocaleDateString("it-IT") + " " + d.toLocaleTimeString("it-IT", {hour:"2-digit", minute:"2-digit"}), c.lotto || "", c.game, c.lang, c.code, c.name || "", c.setName || "", c.number || "", c.rarity || "", c.urlFronte, c.urlRetro, String(c.id)].map(txt);
      await gfetch(SHEETS + S.sheetId + "/values/A:L:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS", {method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({values: [row]})});
      c.sent = true; c.error = ""; store("put", c); done++; refresh();
    }
  } catch(e) {
    if(/Google ha risposto 404/.test(e.message)){ S.folderId = S.sheetId = ""; saveS(); }       // cartella o foglio cancellati: si ricreano al prossimo invio
    toast("Invio non riuscito: " + e.message);
  } finally { sending = false; refresh(); }
  if(done) toast(done === 1 ? "1 carta inviata a Drive" : done + " carte inviate a Drive");
}
function autoSend(){ if(S.autoSend && S.gConnected && token && Date.now() < tokenExp) sendReady(false); }
async function connectDrive(){
  try {
    await ensureToken(true);
    S.gConnected = true; saveS();
    try { const a = await gfetch("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)"); S.gEmail = a.user.emailAddress; saveS(); } catch(e) {}
    await ensureDriveFiles();
    toast("Google Drive collegato"); refresh(); autoSend(); return true;
  } catch(e) { toast("Collegamento non riuscito: " + e.message); refresh(); return false; }
}
function disconnectDrive(){
  if(token && gisReady()) try { google.accounts.oauth2.revoke(token, () => {}); } catch(e) {}
  token = null; tokenExp = 0; try { localStorage.removeItem("sc2tok"); } catch(e) {}
  S.gConnected = false; S.gEmail = ""; S.folderId = ""; S.sheetId = ""; saveS(); refresh(); toast("Google Drive scollegato");
}

// ================= SCHERMATE =================
let currentTab = "scan";
function showTab(t){
  currentTab = t;
  document.querySelectorAll(".screen").forEach(s => s.classList.toggle("on", s.id === "s-" + t));
  document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === t));
  document.body.classList.toggle("dark", t === "scan");
  window.scrollTo(0, 0); refresh();
}
document.querySelectorAll("#tabs button").forEach(b => b.onclick = () => showTab(b.dataset.tab));

const urls = new Map();
function imgUrl(c, side){ const k = c.id + side; if(!urls.has(k)) urls.set(k, URL.createObjectURL(c[side])); return urls.get(k); }
function esc(s){ return String(s || "").replace(/[&<>"]/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[ch])); }
function cardRow(c){
  const status = c.sent ? "Inviata" : c.state === "lettura" ? "Lettura in corso…" : c.state === "ok" ? "Pronta" : (c.error || "Da controllare");
  const dot = c.sent ? "sent" : c.state === "ok" ? "ok" : c.state === "lettura" ? "" : "warn";
  const title = c.name ? (c.nameOk ? "✔ " : "") + c.name : (c.code || "Carta senza codice");
  const sub = [c.code && c.name ? c.code : "", c.game + " " + (c.lang === "AUTO" ? "" : c.lang), status].filter(Boolean).join(" · ");
  const b = document.createElement("button"); b.className = "row";
  b.innerHTML = '<img class="thumb" src="' + imgUrl(c, "fronte") + '" alt=""><span class="grow"><div class="t1">' + esc(title) + '</div><div class="t2' + (dot === "warn" ? " warn" : "") + '">' + esc(sub) + '</div></span><span class="dot ' + dot + '"></span>';
  b.onclick = () => openCard(c);
  return b;
}
let archFilter = "all";
function refresh(){
  const toCheck = cards.filter(c => !c.sent && c.state !== "ok"), ready = cards.filter(c => !c.sent && c.state === "ok"), sent = cards.filter(c => c.sent);
  const nCheck = toCheck.filter(c => c.state !== "lettura").length;
  $("badge").textContent = nCheck; $("badge").style.display = nCheck ? "block" : "none";
  // Da controllare
  if(currentTab === "check"){
    const L = $("checkList"); L.innerHTML = "";
    $("checkSub").textContent = toCheck.length ? toCheck.length + (toCheck.length === 1 ? " carta" : " carte") + " · tocca per correggere" : "";
    if(toCheck.length){ const g = document.createElement("div"); g.className = "group"; toCheck.slice().reverse().forEach(c => g.append(cardRow(c))); L.append(g); }
    else L.innerHTML = '<div class="empty"><b>Tutto a posto</b>Nessuna carta da controllare.</div>';
    const sb = $("sendBtn");
    if(!S.gConnected){ sb.textContent = "Collega Google Drive per inviare"; sb.disabled = false; sb.onclick = connectDrive; }
    else { sb.textContent = sending ? "Invio in corso…" : ready.length ? "Invia " + ready.length + (ready.length === 1 ? " carta pronta" : " carte pronte") : "Nessuna carta pronta da inviare"; sb.disabled = sending || !ready.length; sb.onclick = () => sendReady(true); }
  }
  // Archivio
  if(currentTab === "arch"){
    const q = $("search").value.trim().toUpperCase();
    let list = cards.slice().reverse();
    if(archFilter === "todo") list = list.filter(c => !c.sent); if(archFilter === "sent") list = list.filter(c => c.sent);
    if(q) list = list.filter(c => (c.name + " " + c.code + " " + (c.setName || "")).toUpperCase().includes(q));
    $("archSub").textContent = cards.length + (cards.length === 1 ? " carta" : " carte") + " sul telefono · " + sent.length + " inviate";
    const L = $("archList"); L.innerHTML = "";
    if(list.length){ const g = document.createElement("div"); g.className = "group"; list.slice(0, 300).forEach(c => g.append(cardRow(c))); L.append(g); }
    else L.innerHTML = '<div class="empty"><b>' + (cards.length ? "Nessun risultato" : "Ancora nessuna carta") + '</b>' + (cards.length ? "Prova con un altro nome o codice." : "Le carte che scansioni compaiono qui.") + '</div>';
  }
  // Impostazioni
  if(currentTab === "set"){
    $("gState").textContent = S.gConnected ? "Collegato" : "Non collegato";
    $("gWho").textContent = S.gConnected ? (S.gEmail || "") : "Collega il tuo Drive per salvare foto ed elenco";
    $("gBtn").firstElementChild.textContent = S.gConnected ? "Scollega Google Drive" : "Collega Google Drive";
    $("gBtn").firstElementChild.style.color = S.gConnected ? "var(--bad)" : "#007aff";
    $("openSheet").style.display = $("openFolder").style.display = S.gConnected && S.sheetId ? "" : "none";
  }
}
$("search").oninput = refresh;
document.querySelectorAll("#archSeg button").forEach(b => b.onclick = () => { archFilter = b.dataset.f; document.querySelectorAll("#archSeg button").forEach(x => x.classList.toggle("on", x === b)); refresh(); });

// --- scheda della carta ---
let openC = null;
const LANGS = {"One Piece":["EN","JP"], "Pokemon":["IT","EN","FR","DE","ES","JP","KR","CN"]};
function openCard(c){
  openC = c;
  $("csF").src = imgUrl(c, "fronte"); $("csR").src = imgUrl(c, "retro");
  $("csCode").value = c.code || ""; $("csCode").disabled = c.sent;
  const L = $("csLang"); L.innerHTML = ""; for(const l of LANGS[c.game]) L.add(new Option(l, l)); L.value = c.lang === "AUTO" ? LANGS[c.game][0] : c.lang; L.disabled = c.sent;
  $("csName").textContent = c.name ? (c.nameOk ? "✔ " : "") + c.name : "–"; $("csSet").textContent = c.setName || "–"; $("csNum").textContent = c.number || "–"; $("csRar").textContent = c.rarity || "–";
  $("csMsg").textContent = c.sent ? "Carta già inviata a Drive" : c.state === "ok" ? "" : (c.error || (c.state === "lettura" ? "Lettura in corso…" : ""));
  $("csMsg").style.color = c.sent ? "var(--sub)" : "var(--warn)";
  $("csOk").style.display = $("csSave").style.display = $("csSwap").style.display = c.sent ? "none" : "";
  $("cardSheet").classList.add("on");
}
function closeCard(){ $("cardSheet").classList.remove("on"); openC = null; refresh(); }
$("csClose").onclick = closeCard;
$("cardSheet").onclick = e => { if(e.target.id === "cardSheet") closeCard(); };
async function confirmCard(){
  const c = openC; if(!c || c.sent) return;
  const code = $("csCode").value.trim().toUpperCase();
  if(!code){ $("csMsg").textContent = "Scrivi il codice stampato sulla carta"; return; }
  const changed = code !== c.code || $("csLang").value !== c.lang;
  c.code = code; c.lang = $("csLang").value; c.edited = true;
  if(changed || !c.name){ $("csMsg").textContent = "Cerco il nome…"; const ok = await identify(c).catch(() => false); if(!ok && !c.error) c.error = ""; c.nameOk = false; }
  c.state = "ok"; c.error = ""; save(c); closeCard(); toast(c.name ? c.name + " pronta" : "Carta pronta"); autoSend();
}
$("csOk").onclick = $("csSave").onclick = confirmCard;
$("csSwap").onclick = () => {
  const c = openC; if(!c || c.sent) return;
  [c.fronte, c.retro] = [c.retro, c.fronte]; urls.delete(c.id + "fronte"); urls.delete(c.id + "retro");
  Object.assign(c, {edited: false, state: "lettura", code: "", name: "", nameOk: false, error: ""});
  store("put", c); closeCard(); enqueue(c); toast("Scambiate: rileggo il codice");
};
$("csDel").onclick = () => {
  const c = openC; if(!c) return;
  if($("csDel").dataset.sure !== "1"){ $("csDel").dataset.sure = "1"; $("csDel").textContent = "Tocca ancora per eliminare"; setTimeout(() => { $("csDel").dataset.sure = ""; $("csDel").textContent = "Elimina carta"; }, 3000); return; }
  $("csDel").dataset.sure = ""; $("csDel").textContent = "Elimina carta";
  cards.splice(cards.indexOf(c), 1); store("delete", c.id); closeCard(); toast("Carta eliminata");
};

// --- impostazioni ---
$("gBtn").onclick = () => S.gConnected ? disconnectDrive() : connectDrive();
$("openSheet").onclick = () => S.sheetId && window.open("https://docs.google.com/spreadsheets/d/" + S.sheetId, "_blank");
$("openFolder").onclick = () => S.folderId && window.open("https://drive.google.com/drive/folders/" + S.folderId, "_blank");
$("autoSend").checked = !!S.autoSend; $("autoSend").onchange = () => { S.autoSend = $("autoSend").checked; saveS(); autoSend(); };
$("lotto").value = S.lotto || ""; $("lotto").onchange = () => { S.lotto = $("lotto").value.trim(); saveS(); };
$("margin").value = String(S.margin || 3); $("margin").onchange = () => { S.margin = +$("margin").value; saveS(); };
$("remat").onclick = () => { showTab("scan"); if(camTrack) showMatStep(); };
$("clearSent").onclick = () => {
  const n = cards.filter(c => c.sent).length; if(!n){ toast("Nessuna carta inviata da togliere"); return; }
  const b = $("clearSent"); if(b.dataset.sure !== "1"){ b.dataset.sure = "1"; b.textContent = "Tocca ancora: tolgo " + n + " carte (restano su Drive)"; setTimeout(() => { b.dataset.sure = ""; b.textContent = "Togli dal telefono le carte inviate"; }, 3500); return; }
  b.dataset.sure = ""; b.textContent = "Togli dal telefono le carte inviate";
  cards.filter(c => c.sent).forEach(c => store("delete", c.id)); cards = cards.filter(c => !c.sent); refresh(); toast(n + " carte tolte dal telefono");
};

// --- gioco e lingua ---
function fillLangs(sel){
  const L = $("lang"); L.innerHTML = ""; L.add(new Option("Lingua automatica", "AUTO"));
  for(const l of LANGS[$("game").value]) L.add(new Option(l, l));
  L.value = sel && [...L.options].some(o => o.value === sel) ? sel : "AUTO";
}
if(S.game) $("game").value = S.game;
fillLangs(S.lang); drawZones();
$("game").onchange = () => { S.game = $("game").value; fillLangs(); S.lang = "AUTO"; saveS(); drawZones(); };
$("lang").onchange = () => { S.lang = $("lang").value; saveS(); };

// --- aiuto ---
function openHelp(section){
  document.querySelectorAll("#help details").forEach(d => d.open = section !== "all" && d.dataset.h === section);
  $("help").classList.add("on"); $("help").scrollTop = 0;
}
document.querySelectorAll("[data-help]").forEach(b => b.onclick = () => openHelp(b.dataset.help));
$("helpBack").onclick = () => $("help").classList.remove("on");

// --- guida della prima volta ---
function obStep(n){ document.querySelectorAll("#onboard .step").forEach(s => s.classList.toggle("on", s.dataset.s === String(n))); }
document.querySelectorAll("#onboard [data-next]").forEach(b => b.onclick = () => obStep(b.dataset.next));
$("obConnect").onclick = async () => { if(await connectDrive()) obStep(3); };
$("obDone").onclick = () => { S.onboarded = true; saveS(); $("onboard").classList.remove("on"); startCamera(); };
if(!S.onboarded) $("onboard").classList.add("on");

// --- esportazione ZIP (foto + CSV), senza internet ---
const CRC = new Uint32Array(256).map((_, n) => { for(let k=0;k<8;k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function crc32(d){ let c = ~0; for(let i=0;i<d.length;i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8); return (~c) >>> 0; }
function makeZip(files){
  const enc = new TextEncoder(), parts = [], central = [], now = new Date();
  const time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1, date = (now.getFullYear() - 1980) << 9 | (now.getMonth() + 1) << 5 | now.getDate();
  let offset = 0;
  const head = (size, fields) => { const v = new DataView(new ArrayBuffer(size)); let p = 0; for(const [n, val] of fields){ n === 2 ? v.setUint16(p, val, true) : v.setUint32(p, val, true); p += n; } return new Uint8Array(v.buffer); };
  for(const f of files){
    const name = enc.encode(f.name), crc = crc32(f.data), n = f.data.length;
    const common = [[2,20],[2,0x800],[2,0],[2,time],[2,date],[4,crc],[4,n],[4,n],[2,name.length],[2,0]];
    parts.push(head(30, [[4,0x04034b50], ...common]), name, f.data);
    central.push(head(46, [[4,0x02014b50],[2,20], ...common, [2,0],[2,0],[2,0],[4,0],[4,offset]]), name);
    offset += 30 + name.length + n;
  }
  const csize = central.reduce((s, a) => s + a.length, 0);
  return new Blob([...parts, ...central, head(22, [[4,0x06054b50],[2,0],[2,0],[2,files.length],[2,files.length],[4,csize],[4,offset],[2,0]])], {type:"application/zip"});
}
$("zipBtn").onclick = async () => {
  if(!cards.length){ toast("Nessuna carta da esportare"); return; }
  toast("Preparo l'archivio…");
  const files = [], q = v => '"' + (/^[=+\-@]/.test(String(v)) ? "'" : "") + String(v || "").replace(/"/g, '""') + '"';
  const lines = ["numero;data;lotto;gioco;lingua;codice;nome;set;numero_carta;rarita;stato;file_fronte;file_retro;link_fronte;link_retro"];
  for(let i=0;i<cards.length;i++){
    const c = cards[i], base = ((c.code || "").toUpperCase().replace(/[^A-Z0-9-]+/g, "-") || "SENZA-CODICE") + "_" + day(c.id) + "_" + String(i+1).padStart(3, "0");
    for(const s of ["fronte","retro"]) files.push({name: base + "_" + s + ".jpg", data: new Uint8Array(await c[s].arrayBuffer())});
    lines.push([i+1, q(new Date(c.created || c.id).toLocaleString("it-IT")), q(c.lotto), c.game, c.lang, q(c.code), q(c.name), q(c.setName), q(c.number), q(c.rarity), c.sent ? "inviata" : c.state === "ok" ? "pronta" : "da controllare", base + "_fronte.jpg", base + "_retro.jpg", c.urlFronte || "", c.urlRetro || ""].join(";"));
  }
  files.push({name: "elenco-carte-" + day(Date.now()) + ".csv", data: new TextEncoder().encode("\uFEFF" + lines.join("\r\n"))});
  const a = document.createElement("a"); a.href = URL.createObjectURL(makeZip(files)); a.download = "carte-" + day(Date.now()) + ".zip"; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
};

// --- avvio ---
$("camBtn").onclick = startCamera;
openDb().then(d => {
  db = d; if(!db){ refresh(); return; }
  const r = db.transaction("cards").objectStore("cards").getAll();
  r.onsuccess = () => {
    cards = r.result.concat(cards);
    cards.filter(c => c.state === "lettura").forEach(enqueue);
    const last = cards[cards.length - 1]; if(last) setLastThumb(last);
    refresh();
  };
});
if(S.onboarded) setTimeout(() => { if(!camTrack && currentTab === "scan") startCamera(); }, 300);
if("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
