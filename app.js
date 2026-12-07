/* MyControlFit — app web instalable (PWA). Todos los datos quedan en el teléfono (localStorage). */
"use strict";

// ---------- Utilidades ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const r0 = (n) => Math.round(Number(n) || 0);
const r1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const pad = (n) => String(n).padStart(2, "0");
const dateKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseKey = (k) => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (k, n) => { const d = parseKey(k); d.setDate(d.getDate() + n); return dateKey(d); };
const fmtDay = (k) => {
  const t = dateKey();
  if (k === t) return "Hoy";
  if (k === addDays(t, -1)) return "Ayer";
  if (k === addDays(t, 1)) return "Mañana";
  return parseKey(k).toLocaleDateString("es-CL", { weekday: "long", day: "numeric", month: "short" });
};
const normalize = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

const MEALS = [
  ["desayuno", "Desayuno"],
  ["almuerzo", "Almuerzo"],
  ["once", "Once / Cena"],
  ["colacion", "Colaciones"],
];

const ACTIVITY = [
  [1.2, "Sedentario (trabajo de escritorio, casi sin ejercicio)"],
  [1.375, "Ligero (camino algo, ejercicio 1–3 días)"],
  [1.55, "Moderado (ejercicio 3–5 días)"],
  [1.725, "Alto (ejercicio 6–7 días)"],
  [1.9, "Muy alto (trabajo físico + entrenamiento)"],
];

// Valores MET para estimar calorías de ejercicio manual
const EXERCISES = [
  ["Caminar (ritmo normal)", 3.5],
  ["Caminar rápido", 4.3],
  ["Trotar", 7],
  ["Correr", 9.8],
  ["Bicicleta (paseo)", 5.8],
  ["Bicicleta (moderada)", 7.5],
  ["Bicicleta estática", 6.8],
  ["Natación", 6],
  ["Gimnasio / pesas", 5],
  ["Entrenamiento funcional / HIIT", 8],
  ["Elíptica", 5],
  ["Baile / zumba", 6.5],
  ["Fútbol", 7],
  ["Yoga / estiramiento", 2.5],
  ["Trabajo en el jardín / casa", 3.5],
];

const STRAVA_TYPES = {
  Run: "Carrera", TrailRun: "Trail", VirtualRun: "Carrera virtual", Walk: "Caminata", Hike: "Excursión",
  Ride: "Ciclismo", VirtualRide: "Ciclismo virtual", EBikeRide: "E-bike", MountainBikeRide: "MTB", GravelRide: "Gravel",
  Swim: "Natación", WeightTraining: "Pesas", Workout: "Entrenamiento", Yoga: "Yoga", Elliptical: "Elíptica",
  StairStepper: "Escaladora", Rowing: "Remo", Crossfit: "Crossfit", HighIntensityIntervalTraining: "HIIT",
  Pilates: "Pilates", Soccer: "Fútbol", Tennis: "Tenis",
};
const STRAVA_MET = { Run: 9.8, TrailRun: 9, Walk: 3.5, Hike: 6, Ride: 7.5, Swim: 6, WeightTraining: 5, Workout: 5, Yoga: 2.5, Elliptical: 5, Rowing: 7, HighIntensityIntervalTraining: 8 };

// ---------- Estado ----------
const STORE = "mcf_v1";
const DEFAULT_STATE = () => ({
  profile: {
    name: "", sex: "m", age: 35, height: 170, weight: 75, activity: 1.375,
    goal: "lose", rate: 0.5, goalWeight: 70, calorieOverride: 0,
    macroP: 25, macroC: 45, macroF: 30, waterGoal: 8, glassMl: 250,
    addExercise: true, setupDone: false,
  },
  days: {},
  customFoods: [],
  recent: [],
  savedMeals: [],
  weights: [],
  strava: { clientId: "", clientSecret: "", accessToken: "", refreshToken: "", expiresAt: 0, athlete: "", lastSync: 0 },
});

let S = load();
function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE));
    if (!raw) return DEFAULT_STATE();
    const d = DEFAULT_STATE();
    return { ...d, ...raw, profile: { ...d.profile, ...raw.profile }, strava: { ...d.strava, ...raw.strava } };
  } catch { return DEFAULT_STATE(); }
}
function save() { localStorage.setItem(STORE, JSON.stringify(S)); }

function day(k) {
  if (!S.days[k]) S.days[k] = { meals: { desayuno: [], almuerzo: [], once: [], colacion: [] }, water: 0, exercise: [] };
  const d = S.days[k];
  for (const [m] of MEALS) d.meals[m] ||= [];
  d.exercise ||= [];
  return d;
}
function peekDay(k) { return S.days[k] || { meals: {}, water: 0, exercise: [] }; }

// ---------- Cálculo de metas ----------
function goals() {
  const p = S.profile;
  const bmr = 10 * p.weight + 6.25 * p.height - 5 * p.age + (p.sex === "m" ? 5 : -161);
  const tdee = bmr * p.activity;
  let delta = 0;
  if (p.goal === "lose") delta = -(p.rate * 7700) / 7;
  if (p.goal === "gain") delta = (p.rate * 7700) / 7;
  const min = p.sex === "m" ? 1500 : 1200;
  let kcal = Math.max(min, tdee + delta);
  if (p.calorieOverride > 0) kcal = p.calorieOverride;
  kcal = Math.round(kcal / 10) * 10;
  return {
    bmr: r0(bmr), tdee: r0(tdee), kcal,
    p: r0((kcal * p.macroP) / 100 / 4),
    c: r0((kcal * p.macroC) / 100 / 4),
    f: r0((kcal * p.macroF) / 100 / 9),
    water: p.waterGoal,
  };
}

function totals(k) {
  const d = peekDay(k);
  const t = { kcal: 0, p: 0, c: 0, f: 0, ex: 0, water: d.water || 0 };
  for (const [m] of MEALS) for (const e of d.meals[m] || []) { t.kcal += e.kcal; t.p += e.p; t.c += e.c; t.f += e.f; }
  for (const e of d.exercise || []) t.ex += e.kcal;
  return t;
}

// ---------- Alimentos ----------
const baseFoods = BASE_FOODS.map((a, i) => ({
  key: "b:" + i, name: a[0], kcal: a[1], p: a[2], c: a[3], f: a[4], portion: a[5], portionLabel: a[6], src: "base",
}));
function customFoodsList() {
  return S.customFoods.map((f) => ({ ...f, key: "c:" + f.id, src: "custom" }));
}
function calcEntry(food, grams) {
  const k = grams / 100;
  return { kcal: r0(food.kcal * k), p: r1(food.p * k), c: r1(food.c * k), f: r1(food.f * k) };
}
function pushRecent(food) {
  S.recent = [food, ...S.recent.filter((f) => f.key !== food.key)].slice(0, 30);
}

// ---------- Interfaz general ----------
let currentDate = dateKey();
let toastTimer;
function toast(msg) {
  let t = $("#toast");
  if (!t) { t = document.createElement("div"); t.id = "toast"; t.className = "toast"; document.body.appendChild(t); }
  t.textContent = msg; t.classList.remove("hidden");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add("hidden"), 2600);
}
function openModal(html) {
  $("#modalRoot").innerHTML = `<div class="modal" onclick="if(event.target===this)A.closeModal()"><div class="sheet">${html}</div></div>`;
}
function closeModal() { stopScanner(); $("#modalRoot").innerHTML = ""; }

function route() {
  const tab = (location.hash || "#hoy").slice(1);
  $$("#tabs a").forEach((a) => a.classList.toggle("active", a.dataset.tab === tab));
  const views = { hoy: viewHoy, diario: viewDiario, ejercicio: viewEjercicio, progreso: viewProgreso, ajustes: viewAjustes };
  if (!S.profile.setupDone && tab !== "ajustes") { location.hash = "#ajustes"; return; }
  (views[tab] || viewHoy)();
  window.scrollTo(0, 0);
}
function rerender() { const y = window.scrollY; route(); window.scrollTo(0, y); }

function dateBar() {
  return `<div class="date-bar">
    <button class="icon" onclick="A.shiftDate(-1)" aria-label="Día anterior">‹</button>
    <b>${esc(fmtDay(currentDate))}</b>
    <button class="icon" onclick="A.shiftDate(1)" aria-label="Día siguiente">›</button>
  </div>`;
}

// ---------- Vista: Hoy ----------
function viewHoy() {
  currentDate = dateKey();
  const g = goals(), t = totals(currentDate);
  const ex = S.profile.addExercise ? t.ex : 0;
  const left = g.kcal - t.kcal + ex;
  const pct = Math.min(1, t.kcal / Math.max(1, g.kcal + ex));
  const C = 2 * Math.PI * 64;
  const bar = (v, max, color) => `<div class="bar"><i style="width:${Math.min(100, (v / Math.max(1, max)) * 100)}%;background:${color}"></i></div>`;
  const lastW = S.weights.at(-1);
  $("#view").innerHTML = `
  <div class="card">
    <h2>Calorías <small>${esc(new Date().toLocaleDateString("es-CL", { weekday: "long", day: "numeric", month: "long" }))}</small></h2>
    <div class="ring-wrap">
      <div class="ring ${left < 0 ? "over" : ""}">
        <svg viewBox="0 0 150 150">
          <circle cx="75" cy="75" r="64" fill="none" stroke="var(--line)" stroke-width="12"/>
          <circle cx="75" cy="75" r="64" fill="none" stroke="${left < 0 ? "var(--danger)" : "var(--brand)"}" stroke-width="12"
            stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct)}"/>
        </svg>
        <div class="label"><b>${r0(Math.abs(left))}</b><span>${left < 0 ? "pasado" : "restantes"}</span></div>
      </div>
      <div class="eq grow">
        <div><span class="muted">Meta</span><b>${g.kcal}</b></div>
        <div><span class="muted">− Comida</span><b>${r0(t.kcal)}</b></div>
        <div><span class="muted">+ Ejercicio</span><b>${r0(ex)}</b></div>
        <div style="border-top:1px solid var(--line);margin-top:4px;padding-top:6px"><span>= Restante</span><b>${r0(left)}</b></div>
      </div>
    </div>
  </div>

  <div class="card">
    <h2>Macronutrientes</h2>
    <div class="macro-line"><span>Proteínas</span><span>${r0(t.p)} / ${g.p} g</span></div>${bar(t.p, g.p, "var(--prot)")}
    <div class="macro-line"><span>Carbohidratos</span><span>${r0(t.c)} / ${g.c} g</span></div>${bar(t.c, g.c, "var(--carb)")}
    <div class="macro-line"><span>Grasas</span><span>${r0(t.f)} / ${g.f} g</span></div>${bar(t.f, g.f, "var(--fat)")}
  </div>

  <div class="card">
    <h2>Agua <small>${t.water} de ${g.water} vasos · ${r1((t.water * S.profile.glassMl) / 1000)} L</small></h2>
    <div class="glasses">
      ${Array.from({ length: Math.max(g.water, t.water) }, (_, i) =>
        `<button class="glass ${i < t.water ? "full" : ""}" onclick="A.setWater(${i < t.water ? i : i + 1})" aria-label="Vaso ${i + 1}"></button>`).join("")}
    </div>
    <div class="row"><button class="secondary" onclick="A.addWater(1)">+ 1 vaso</button><button class="ghost" onclick="A.addWater(-1)">− quitar</button></div>
  </div>

  <div class="card">
    <h2>Ejercicio de hoy <small>${r0(t.ex)} kcal</small></h2>
    ${(peekDay(currentDate).exercise || []).map((e) => `<div class="item"><div class="grow"><div class="name">${esc(e.name)}</div><div class="sub">${e.minutes} min ${e.src === "strava" ? '· <span class="badge strava">Strava</span>' : ""}</div></div><div class="kcal">${r0(e.kcal)} kcal</div></div>`).join("") || `<div class="empty">Sin ejercicio registrado todavía.</div>`}
    <div class="meal-actions">
      ${stravaConnected() ? `<button class="ghost" onclick="A.syncStrava(true)">↻ Sincronizar Strava</button>` : ""}
      <a class="ghost btn" style="background:transparent;color:var(--brand-dark)" href="#ejercicio">Ver ejercicio</a>
    </div>
  </div>

  <div class="card">
    <h2>Peso</h2>
    <div class="row between">
      <div><b style="font-size:22px">${lastW ? lastW.kg : S.profile.weight} kg</b><div class="small muted">${lastW ? "Último registro: " + esc(fmtDay(lastW.date)) : "Peso del perfil"} · Meta: ${S.profile.goalWeight} kg</div></div>
      <button class="secondary" onclick="A.weightModal()">Registrar</button>
    </div>
  </div>

  <button class="block" onclick="location.hash='#diario'">+ Agregar comida</button>`;
}

// ---------- Vista: Diario ----------
function viewDiario() {
  const d = peekDay(currentDate), g = goals(), t = totals(currentDate);
  const ex = S.profile.addExercise ? t.ex : 0;
  let html = dateBar();
  html += `<div class="card"><div class="row between small"><span>Meta ${g.kcal} − comida ${r0(t.kcal)} + ejercicio ${r0(ex)}</span><b style="font-size:16px">${r0(g.kcal - t.kcal + ex)} restantes</b></div></div>`;
  for (const [m, label] of MEALS) {
    const items = d.meals[m] || [];
    const kcal = items.reduce((s, e) => s + e.kcal, 0);
    html += `<div class="card"><h2>${label} <small>${r0(kcal)} kcal</small></h2>
      ${items.map((e) => `<div class="item" onclick="A.editEntry('${m}','${e.id}')">
          <div class="grow"><div class="name">${esc(e.name)}</div><div class="sub">${esc(e.qtyLabel || e.grams + " g")} · P ${r0(e.p)} · C ${r0(e.c)} · G ${r0(e.f)}</div></div>
          <div class="kcal">${r0(e.kcal)}</div>
          <button class="icon" onclick="event.stopPropagation();A.delEntry('${m}','${e.id}')" aria-label="Eliminar">✕</button>
        </div>`).join("")}
      <div class="meal-actions">
        <button class="ghost" onclick="A.openPicker('${m}')">+ Agregar alimento</button>
        ${items.length ? `<button class="ghost" onclick="A.saveMealModal('${m}')">Guardar como comida</button>` : `<button class="ghost" onclick="A.copyYesterday('${m}')">Copiar de ayer</button>`}
      </div>
    </div>`;
  }
  html += `<div class="card"><h2>Totales del día</h2>
    <div class="grid3 center small">
      <div><b style="font-size:18px;color:var(--prot)">${r0(t.p)} g</b><div class="muted">Proteínas</div></div>
      <div><b style="font-size:18px;color:var(--carb)">${r0(t.c)} g</b><div class="muted">Carbohidratos</div></div>
      <div><b style="font-size:18px;color:var(--fat)">${r0(t.f)} g</b><div class="muted">Grasas</div></div>
    </div></div>`;
  $("#view").innerHTML = html;
}

// ---------- Selector de alimentos ----------
let picker = null;
let onlineResults = [];

function openPicker(meal, tab = "buscar") {
  picker = { meal, tab, query: picker?.meal === meal ? picker.query : "" };
  renderPicker();
}
function renderPicker() {
  const mealLabel = MEALS.find((m) => m[0] === picker.meal)[1];
  const tabs = [["buscar", "Buscar"], ["online", "En línea"], ["mis", "Mis comidas"], ["crear", "Crear"]];
  let body = "";
  if (picker.tab === "buscar") {
    body = `<input id="q" type="search" placeholder="Ej: marraqueta, palta, pollo…" value="${esc(picker.query)}" oninput="A.localSearch(this.value)" autocomplete="off">
      <div id="results" style="margin-top:8px"></div>`;
  } else if (picker.tab === "online") {
    body = `<div class="row"><input id="oq" class="grow" type="search" placeholder="Producto o marca" value="${esc(picker.query)}" onkeydown="if(event.key==='Enter')A.onlineSearch()">
      <button onclick="A.onlineSearch()">Buscar</button></div>
      <button class="secondary block" style="margin-top:8px" onclick="A.startScanner()">📷 Escanear código de barras</button>
      <div id="scanBox"></div>
      <div class="small muted" style="margin-top:6px">Datos de Open Food Facts (base abierta y gratuita). Requiere internet.</div>
      <div id="results" style="margin-top:8px"></div>`;
  } else if (picker.tab === "mis") {
    body = S.savedMeals.length ? S.savedMeals.map((sm) => `<div class="result">
        <div class="grow" onclick="A.addSavedMeal('${sm.id}')"><div class="name">${esc(sm.name)}</div>
        <div class="small muted">${sm.items.length} alimentos · ${r0(sm.items.reduce((s, e) => s + e.kcal, 0))} kcal</div></div>
        <button class="icon" onclick="A.delSavedMeal('${sm.id}')" aria-label="Eliminar">✕</button></div>`).join("")
      : `<div class="empty">Aún no tienes comidas guardadas. En el diario usa "Guardar como comida" para guardar, por ejemplo, tu desayuno habitual y agregarlo con un toque.</div>`;
    const cf = customFoodsList();
    if (cf.length) body += `<h3 style="font-size:15px;margin:16px 0 4px">Mis alimentos</h3>` + cf.map((f) => resultRow(f)).join("");
  } else {
    body = customFoodForm();
  }
  openModal(`<div class="row between"><h3>Agregar a ${mealLabel}</h3><button class="icon" onclick="A.closeModal()">✕</button></div>
    <div class="seg">${tabs.map(([k, l]) => `<button class="${picker.tab === k ? "on" : ""}" onclick="A.pickerTab('${k}')">${l}</button>`).join("")}</div>
    ${body}`);
  if (picker.tab === "buscar") { localSearch(picker.query); $("#q").focus(); }
  if (picker.tab === "online" && onlineResults.length) showOnlineResults();
}

let foodIndex = {};
function resultRow(f) {
  foodIndex[f.key] = f;
  return `<div class="result" onclick="A.qtyModal('${esc(f.key)}')">
    <div class="grow"><div class="name">${esc(f.name)}</div>
    <div class="small muted">${f.brand ? esc(f.brand) + " · " : ""}${esc(f.portionLabel || "")} ${f.portion && f.portionLabel !== f.portion + " g" ? "(" + f.portion + " g)" : ""} · ${r0((f.kcal * (f.portion || 100)) / 100)} kcal</div></div>
    ${f.src === "custom" ? '<span class="badge">mío</span>' : ""}</div>`;
}

function localSearch(q) {
  picker.query = q;
  const box = $("#results");
  if (!box) return;
  const n = normalize(q.trim());
  let html = "";
  if (!n) {
    if (S.recent.length) html += `<div class="small muted" style="margin:6px 0">Recientes</div>` + S.recent.slice(0, 15).map(resultRow).join("");
    else html = `<div class="empty">Escribe para buscar entre ${baseFoods.length} alimentos comunes. Para productos envasados usa "En línea" o el escáner.</div>`;
  } else {
    const all = [...customFoodsList(), ...S.recent.filter((f) => f.src === "off"), ...baseFoods];
    const seen = new Set();
    const words = n.split(/\s+/);
    const hits = all.filter((f) => {
      if (seen.has(f.key)) return false;
      const name = normalize(f.name + " " + (f.brand || ""));
      if (words.every((w) => name.includes(w))) { seen.add(f.key); return true; }
      return false;
    }).slice(0, 40);
    html = hits.map(resultRow).join("") || `<div class="empty">Sin resultados locales.</div>`;
    html += `<button class="ghost block" onclick="A.searchOnlineFrom()">Buscar "${esc(q)}" en línea</button>`;
  }
  box.innerHTML = html;
}

async function onlineSearch() {
  const q = $("#oq").value.trim();
  picker.query = q;
  if (!q) return;
  const box = $("#results");
  box.innerHTML = `<div class="empty">Buscando…</div>`;
  try {
    const url = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=25&fields=code,product_name,product_name_es,brands,nutriments,serving_quantity,serving_size`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    onlineResults = (data.products || []).map(offToFood).filter(Boolean);
    showOnlineResults();
  } catch (e) {
    box.innerHTML = `<div class="empty">No se pudo buscar (¿sin internet?). Intenta de nuevo o crea el alimento a mano.</div>`;
  }
}
function showOnlineResults() {
  const box = $("#results");
  if (box) box.innerHTML = onlineResults.map(resultRow).join("") || `<div class="empty">Sin resultados. Prueba con otro nombre o escanea el código.</div>`;
}
function offToFood(p) {
  const n = p.nutriments || {};
  let kcal = n["energy-kcal_100g"];
  if (kcal == null && n["energy_100g"] != null) kcal = n["energy_100g"] / 4.184;
  const name = p.product_name_es || p.product_name;
  if (!name || kcal == null) return null;
  const serving = Number(p.serving_quantity) || 0;
  return {
    key: "o:" + p.code, name, brand: (p.brands || "").split(",")[0].trim(), barcode: p.code, src: "off",
    kcal: r1(kcal), p: r1(n.proteins_100g), c: r1(n.carbohydrates_100g), f: r1(n.fat_100g),
    portion: serving > 0 && serving < 2000 ? r0(serving) : 100,
    portionLabel: serving > 0 && serving < 2000 ? "1 porción" : "100 g",
  };
}
async function lookupBarcode(code) {
  const box = $("#results");
  if (box) box.innerHTML = `<div class="empty">Buscando código ${esc(code)}…</div>`;
  const mine = S.customFoods.find((f) => f.barcode === code);
  if (mine) { const f = { ...mine, key: "c:" + mine.id, src: "custom" }; foodIndex[f.key] = f; return qtyModal(f.key); }
  try {
    const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=code,product_name,product_name_es,brands,nutriments,serving_quantity`);
    const data = await res.json();
    const f = data.status === 1 ? offToFood({ ...data.product, code }) : null;
    if (f) { foodIndex[f.key] = f; qtyModal(f.key); return; }
    picker.tab = "crear"; picker.barcode = code; renderPicker();
    toast("Producto no encontrado: créalo con los datos de la etiqueta");
  } catch {
    if (box) box.innerHTML = `<div class="empty">No se pudo consultar el código (¿sin internet?).</div>`;
  }
}

// Escáner con la cámara (BarcodeDetector de Chrome en Android)
let scanStream = null, scanTimer = null;
async function startScanner() {
  const box = $("#scanBox");
  if (!("BarcodeDetector" in window)) {
    box.innerHTML = `<div class="notice">Este navegador no puede leer códigos con la cámara. Escribe el número que aparece bajo las barras:</div>
      <div class="row"><input id="manualCode" inputmode="numeric" placeholder="7801234567890"><button onclick="A.lookupBarcode(document.getElementById('manualCode').value.trim())">Buscar</button></div>`;
    return;
  }
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
  } catch {
    box.innerHTML = `<div class="notice">No se pudo abrir la cámara. Revisa el permiso de cámara del navegador.</div>`;
    return;
  }
  box.innerHTML = `<video class="scanner" id="scanVideo" playsinline muted style="margin-top:8px"></video>
    <div class="row" style="margin-top:6px"><span class="small muted grow">Apunta al código de barras…</span><button class="ghost" onclick="A.stopScanner()">Detener</button></div>`;
  const video = $("#scanVideo");
  video.srcObject = scanStream;
  await video.play();
  const detector = new BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128"] });
  scanTimer = setInterval(async () => {
    try {
      const codes = await detector.detect(video);
      if (codes.length) {
        const code = codes[0].rawValue;
        stopScanner();
        if (navigator.vibrate) navigator.vibrate(80);
        lookupBarcode(code);
      }
    } catch {}
  }, 350);
}
function stopScanner() {
  clearInterval(scanTimer); scanTimer = null;
  if (scanStream) { scanStream.getTracks().forEach((t) => t.stop()); scanStream = null; }
  const box = $("#scanBox"); if (box) box.innerHTML = "";
}

// Formulario de alimento propio
function customFoodForm(f = {}) {
  return `<div class="small muted">Copia los datos de la etiqueta nutricional (columna "100 g").</div>
    <label>Nombre</label><input id="cfName" value="${esc(f.name || "")}" placeholder="Ej: Yogur protein frutilla">
    <div class="grid2">
      <div><label>Calorías (kcal/100 g)</label><input id="cfKcal" type="number" inputmode="decimal" value="${f.kcal ?? ""}"></div>
      <div><label>Proteínas (g/100 g)</label><input id="cfP" type="number" inputmode="decimal" value="${f.p ?? ""}"></div>
      <div><label>Carbohidratos (g/100 g)</label><input id="cfC" type="number" inputmode="decimal" value="${f.c ?? ""}"></div>
      <div><label>Grasas (g/100 g)</label><input id="cfF" type="number" inputmode="decimal" value="${f.f ?? ""}"></div>
      <div><label>Porción (g o ml)</label><input id="cfPortion" type="number" inputmode="decimal" value="${f.portion ?? 100}"></div>
      <div><label>Nombre de la porción</label><input id="cfPortionLabel" value="${esc(f.portionLabel || "1 porción")}"></div>
    </div>
    <label>Código de barras (opcional)</label><input id="cfBarcode" inputmode="numeric" value="${esc(f.barcode || picker?.barcode || "")}">
    <button class="block" style="margin-top:14px" onclick="A.saveCustomFood()">Guardar y agregar</button>`;
}
function saveCustomFood() {
  const num = (id) => Number(String($(id).value).replace(",", ".")) || 0;
  const name = $("#cfName").value.trim();
  if (!name) return toast("Escribe un nombre");
  const food = {
    id: uid(), name, kcal: num("#cfKcal"), p: num("#cfP"), c: num("#cfC"), f: num("#cfF"),
    portion: num("#cfPortion") || 100, portionLabel: $("#cfPortionLabel").value.trim() || "1 porción",
    barcode: $("#cfBarcode").value.trim(),
  };
  S.customFoods.push(food); save();
  picker.barcode = "";
  const f = { ...food, key: "c:" + food.id, src: "custom" };
  foodIndex[f.key] = f;
  qtyModal(f.key);
}

// Cantidad
function qtyModal(key, edit = null) {
  const f = foodIndex[key] || edit?.food;
  if (!f) return;
  const startServ = edit ? edit.servings : 1;
  const startMode = edit ? edit.mode : (f.portion && f.portionLabel !== "100 g" ? "porcion" : "gramos");
  const startGrams = edit ? edit.grams : f.portion || 100;
  openModal(`<div class="row between"><h3>${esc(f.name)}</h3><button class="icon" onclick="A.closeModal()">✕</button></div>
    ${f.brand ? `<div class="small muted">${esc(f.brand)}</div>` : ""}
    <div class="big-kcal" id="qKcal">0 kcal</div>
    <div class="center small muted" id="qMacros"></div>
    <div class="seg">
      <button id="mPor" class="${startMode === "porcion" ? "on" : ""}" onclick="A.qtyMode('porcion')">Porciones</button>
      <button id="mGr" class="${startMode === "gramos" ? "on" : ""}" onclick="A.qtyMode('gramos')">Gramos / ml</button>
    </div>
    <div id="byPortion" class="${startMode === "porcion" ? "" : "hidden"}">
      <label>Cantidad de "${esc(f.portionLabel)}" (${f.portion} g)</label>
      <div class="row"><button class="secondary" onclick="A.stepServ(-0.5)">−</button>
      <input id="qServ" type="number" inputmode="decimal" step="0.5" value="${startServ}" oninput="A.qtyUpdate()" class="center">
      <button class="secondary" onclick="A.stepServ(0.5)">+</button></div>
    </div>
    <div id="byGrams" class="${startMode === "gramos" ? "" : "hidden"}">
      <label>Gramos o ml</label><input id="qGr" type="number" inputmode="decimal" value="${startGrams}" oninput="A.qtyUpdate()">
    </div>
    <div class="small muted" style="margin-top:8px">Por 100 g: ${r0(f.kcal)} kcal · P ${r1(f.p)} · C ${r1(f.c)} · G ${r1(f.f)}</div>
    <button class="block" style="margin-top:14px" onclick="A.confirmQty()">${edit ? "Guardar cambios" : "Agregar"}</button>`);
  qtyState = { food: f, mode: startMode, edit };
  qtyUpdate();
}
let qtyState = null;
function qtyGrams() {
  const f = qtyState.food;
  if (qtyState.mode === "porcion") return (Number($("#qServ").value) || 0) * (f.portion || 100);
  return Number($("#qGr").value) || 0;
}
function qtyUpdate() {
  const v = calcEntry(qtyState.food, qtyGrams());
  $("#qKcal").textContent = `${v.kcal} kcal`;
  $("#qMacros").textContent = `${r1(qtyGrams())} g · Proteínas ${v.p} g · Carbohidratos ${v.c} g · Grasas ${v.f} g`;
}
function confirmQty() {
  const { food, mode, edit } = qtyState;
  const grams = r1(qtyGrams());
  if (grams <= 0) return toast("Ingresa una cantidad");
  const servings = Number($("#qServ").value) || 1;
  const v = calcEntry(food, grams);
  const qtyLabel = mode === "porcion" ? `${servings} × ${food.portionLabel}` : `${grams} g`;
  const entry = { id: edit?.id || uid(), name: food.name, grams, mode, servings, qtyLabel, ...v, food };
  const meals = day(currentDate).meals;
  const meal = edit?.meal || picker.meal;
  if (edit) meals[meal] = meals[meal].map((e) => (e.id === edit.id ? entry : e));
  else meals[meal].push(entry);
  pushRecent(food); save(); closeModal(); rerender();
  toast(edit ? "Actualizado" : `Agregado: ${food.name}`);
}

// ---------- Vista: Ejercicio ----------
function stravaConnected() { return !!S.strava.refreshToken; }
function viewEjercicio() {
  const d = peekDay(currentDate);
  const t = totals(currentDate);
  const st = S.strava;
  $("#view").innerHTML = `${dateBar()}
  <div class="card">
    <h2>Ejercicio <small>${r0(t.ex)} kcal</small></h2>
    ${(d.exercise || []).map((e) => `<div class="item">
        <div class="grow"><div class="name">${esc(e.name)}</div>
        <div class="sub">${e.type ? esc(e.type) + " · " : ""}${e.minutes} min${e.distance ? " · " + r1(e.distance / 1000) + " km" : ""}${e.hr ? " · ♥ " + r0(e.hr) : ""} ${e.src === "strava" ? '<span class="badge strava">Strava</span>' : ""}${e.estimated ? ' <span class="badge">estimado</span>' : ""}</div></div>
        <div class="kcal">${r0(e.kcal)}</div>
        <button class="icon" onclick="A.delExercise('${e.id}')" aria-label="Eliminar">✕</button>
      </div>`).join("") || `<div class="empty">Sin ejercicio este día.</div>`}
    <div class="meal-actions"><button class="ghost" onclick="A.exerciseModal()">+ Agregar manual</button></div>
  </div>
  <div class="card">
    <h2>Strava <small>${stravaConnected() ? "conectado" : "no conectado"}</small></h2>
    ${stravaConnected()
      ? `<div class="small">Cuenta: <b>${esc(st.athlete || "Strava")}</b><br><span class="muted">Última sincronización: ${st.lastSync ? new Date(st.lastSync).toLocaleString("es-CL") : "nunca"}</span></div>
         <div class="notice">Tus entrenamientos llegan así: reloj → Huawei Health → Strava → MyControlFit. Se sincroniza solo al abrir la app.</div>
         <button class="block" onclick="A.syncStrava(true)">↻ Sincronizar ahora</button>`
      : `<div class="small muted">Conecta Strava para traer automáticamente los entrenamientos de tu reloj.</div>
         <button class="block" style="margin-top:8px" onclick="location.hash='#ajustes';setTimeout(()=>document.getElementById('stravaCard')?.scrollIntoView(),50)">Configurar Strava</button>`}
  </div>
  <div class="small muted" style="padding:0 6px">${S.profile.addExercise ? "Las calorías de ejercicio se suman a tu meta del día." : "Las calorías de ejercicio NO se suman a tu meta (puedes cambiarlo en Perfil)."}</div>`;
}

function exerciseModal() {
  openModal(`<div class="row between"><h3>Agregar ejercicio</h3><button class="icon" onclick="A.closeModal()">✕</button></div>
    <label>Actividad</label>
    <select id="exType" onchange="A.exUpdate()">
      ${EXERCISES.map(([n, met], i) => `<option value="${i}">${n}</option>`).join("")}
      <option value="-1">Otra (escribo las calorías)</option>
    </select>
    <div id="exNameBox" class="hidden"><label>Nombre</label><input id="exName" placeholder="Ej: Clase de spinning"></div>
    <div class="grid2">
      <div><label>Minutos</label><input id="exMin" type="number" inputmode="numeric" value="30" oninput="A.exUpdate()"></div>
      <div><label>Calorías</label><input id="exKcal" type="number" inputmode="numeric"></div>
    </div>
    <div class="small muted" style="margin-top:6px">Las calorías se estiman con tu peso; puedes corregirlas si tu reloj marca otro valor.</div>
    <button class="block" style="margin-top:14px" onclick="A.saveExercise()">Agregar</button>`);
  exUpdate();
}
function exUpdate() {
  const i = Number($("#exType").value);
  $("#exNameBox").classList.toggle("hidden", i !== -1);
  if (i >= 0) $("#exKcal").value = r0(EXERCISES[i][1] * currentWeight() * ((Number($("#exMin").value) || 0) / 60));
}
function saveExercise() {
  const i = Number($("#exType").value);
  const name = i >= 0 ? EXERCISES[i][0] : $("#exName").value.trim() || "Ejercicio";
  const minutes = Number($("#exMin").value) || 0;
  const kcal = Number($("#exKcal").value) || 0;
  day(currentDate).exercise.push({ id: uid(), name, minutes, kcal, src: "manual" });
  save(); closeModal(); rerender(); toast("Ejercicio agregado");
}
function currentWeight() { return S.weights.at(-1)?.kg || S.profile.weight; }

// ---------- Strava ----------
const STRAVA_SCOPE = "read,activity:read_all";
function redirectUri() { return location.origin + location.pathname; }

function stravaConnect() {
  const id = $("#stClientId").value.trim(), secret = $("#stSecret").value.trim();
  if (!id || !secret) return toast("Ingresa el Client ID y el Client Secret");
  S.strava.clientId = id; S.strava.clientSecret = secret; save();
  const state = uid(); sessionStorage.setItem("mcf_oauth", state);
  const url = `https://www.strava.com/oauth/authorize?client_id=${encodeURIComponent(id)}&response_type=code&redirect_uri=${encodeURIComponent(redirectUri())}&approval_prompt=auto&scope=${STRAVA_SCOPE}&state=${state}`;
  location.href = url;
}
async function handleOAuthReturn() {
  const q = new URLSearchParams(location.search);
  if (!q.has("code") && !q.has("error")) return;
  const code = q.get("code"), state = q.get("state"), err = q.get("error");
  history.replaceState(null, "", location.pathname + "#ejercicio");
  if (err) return toast("Conexión con Strava cancelada");
  if (state !== sessionStorage.getItem("mcf_oauth")) return toast("No se pudo validar la respuesta de Strava. Intenta de nuevo.");
  if (!(q.get("scope") || "").includes("activity:read")) toast("Debes permitir el acceso a tus actividades");
  try {
    const data = await stravaToken({ code, grant_type: "authorization_code" });
    S.strava.athlete = [data.athlete?.firstname, data.athlete?.lastname].filter(Boolean).join(" ");
    save(); toast("¡Strava conectado!");
    await syncStrava(true, 30);
  } catch (e) {
    toast("Error al conectar Strava: " + e.message);
  }
}
async function stravaToken(params) {
  const body = new URLSearchParams({ client_id: S.strava.clientId, client_secret: S.strava.clientSecret, ...params });
  const res = await fetch("https://www.strava.com/oauth/token", { method: "POST", body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "HTTP " + res.status);
  S.strava.accessToken = data.access_token;
  S.strava.refreshToken = data.refresh_token;
  S.strava.expiresAt = data.expires_at * 1000;
  save();
  return data;
}
async function stravaFetch(path) {
  if (Date.now() > S.strava.expiresAt - 120000) await stravaToken({ grant_type: "refresh_token", refresh_token: S.strava.refreshToken });
  const res = await fetch("https://www.strava.com/api/v3" + path, { headers: { Authorization: "Bearer " + S.strava.accessToken } });
  if (res.status === 401) throw new Error("Permiso de Strava vencido: vuelve a conectar");
  if (res.status === 429) throw new Error("Strava pide esperar unos minutos (límite de consultas)");
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}
let syncing = false;
async function syncStrava(manual = false, daysBack = 0) {
  if (!stravaConnected() || syncing) return;
  if (!navigator.onLine) { if (manual) toast("Sin internet"); return; }
  syncing = true; setSyncStatus("Sincronizando…");
  try {
    const since = daysBack ? Date.now() - daysBack * 864e5 : Math.max(S.strava.lastSync - 3 * 864e5, Date.now() - 30 * 864e5);
    const known = new Set();
    for (const k in S.days) {
      for (const e of S.days[k].exercise || []) if (e.stravaId) known.add(String(e.stravaId));
      for (const id of S.days[k].ignoredStrava || []) known.add(String(id)); // eliminadas a mano: no reimportar
    }
    let page = 1, added = 0;
    while (page <= 5) {
      const list = await stravaFetch(`/athlete/activities?after=${Math.floor(since / 1000)}&per_page=50&page=${page}`);
      for (const a of list) {
        if (known.has(String(a.id))) continue;
        let kcal = 0, estimated = false;
        try { const det = await stravaFetch(`/activities/${a.id}`); kcal = det.calories || 0; } catch {}
        if (!kcal && a.kilojoules) kcal = a.kilojoules; // en ciclismo, kJ de trabajo ≈ kcal gastadas
        if (!kcal) { kcal = (STRAVA_MET[a.sport_type] || STRAVA_MET[a.type] || 5) * currentWeight() * (a.moving_time / 3600); estimated = true; }
        const k = (a.start_date_local || "").slice(0, 10);
        day(k).exercise.push({
          id: uid(), stravaId: String(a.id), src: "strava", name: a.name || "Actividad",
          type: STRAVA_TYPES[a.sport_type] || STRAVA_TYPES[a.type] || a.sport_type || "",
          minutes: r0(a.moving_time / 60), distance: a.distance || 0, hr: a.average_heartrate || 0, kcal: r0(kcal), estimated,
        });
        known.add(String(a.id)); added++;
      }
      if (list.length < 50) break;
      page++;
    }
    S.strava.lastSync = Date.now(); save();
    if (manual || added) toast(added ? `Strava: ${added} actividad(es) nueva(s)` : "Strava: sin actividades nuevas");
    rerender();
  } catch (e) {
    if (manual) toast("Strava: " + e.message);
  } finally {
    syncing = false; setSyncStatus("");
  }
}
function setSyncStatus(t) { $("#syncStatus").textContent = t; }

// ---------- Vista: Progreso ----------
function viewProgreso() {
  const g = goals();
  const ws = S.weights.slice(-60);
  let weightChart = `<div class="empty">Registra tu peso al menos dos veces para ver el gráfico.</div>`;
  if (ws.length >= 2) {
    const W = 320, H = 160, P = 28;
    const vals = ws.map((w) => w.kg).concat([S.profile.goalWeight]);
    const min = Math.floor(Math.min(...vals) - 1), max = Math.ceil(Math.max(...vals) + 1);
    const t0 = parseKey(ws[0].date).getTime(), t1 = parseKey(ws.at(-1).date).getTime() || t0 + 1;
    const x = (d) => P + ((parseKey(d).getTime() - t0) / Math.max(1, t1 - t0)) * (W - P - 8);
    const y = (v) => 8 + (1 - (v - min) / (max - min)) * (H - 30);
    const pts = ws.map((w) => `${x(w.date)},${y(w.kg)}`).join(" ");
    const gy = y(S.profile.goalWeight);
    weightChart = `<div class="chart"><svg viewBox="0 0 ${W} ${H}">
      ${[min, (min + max) / 2, max].map((v) => `<text x="2" y="${y(v) + 3}">${r1(v)}</text><line x1="${P}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/>`).join("")}
      <line x1="${P}" x2="${W}" y1="${gy}" y2="${gy}" stroke="var(--accent)" stroke-dasharray="4 4"/>
      <text x="${W - 40}" y="${gy - 4}" style="fill:var(--accent)">meta</text>
      <polyline points="${pts}" fill="none" stroke="var(--brand)" stroke-width="2.5" stroke-linejoin="round"/>
      ${ws.map((w) => `<circle cx="${x(w.date)}" cy="${y(w.kg)}" r="3" fill="var(--brand)"/>`).join("")}
      <text x="${P}" y="${H - 4}">${esc(parseKey(ws[0].date).toLocaleDateString("es-CL", { day: "numeric", month: "short" }))}</text>
      <text x="${W - 50}" y="${H - 4}">${esc(parseKey(ws.at(-1).date).toLocaleDateString("es-CL", { day: "numeric", month: "short" }))}</text>
    </svg></div>`;
  }
  // Calorías últimos 7 días
  const days7 = Array.from({ length: 7 }, (_, i) => addDays(dateKey(), i - 6));
  const data7 = days7.map((k) => ({ k, ...totals(k) }));
  const maxK = Math.max(g.kcal * 1.2, ...data7.map((d) => d.kcal));
  const W = 320, H = 150, bw = 30;
  const yk = (v) => H - 20 - (v / maxK) * (H - 30);
  const calChart = `<div class="chart"><svg viewBox="0 0 ${W} ${H}">
    ${data7.map((d, i) => {
      const xx = 20 + i * ((W - 30) / 7);
      const target = g.kcal + (S.profile.addExercise ? d.ex : 0);
      return `<rect x="${xx}" y="${yk(d.kcal)}" width="${bw}" height="${H - 20 - yk(d.kcal)}" rx="5" fill="${d.kcal > target ? "var(--accent)" : "var(--brand)"}"/>
        <text x="${xx + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(parseKey(d.k).toLocaleDateString("es-CL", { weekday: "short" }).slice(0, 3))}</text>
        ${d.kcal ? `<text x="${xx + bw / 2}" y="${yk(d.kcal) - 3}" text-anchor="middle">${r0(d.kcal)}</text>` : ""}`;
    }).join("")}
    <line x1="10" x2="${W}" y1="${yk(g.kcal)}" y2="${yk(g.kcal)}" stroke="var(--muted)" stroke-dasharray="4 4"/>
  </svg></div>`;
  const logged = data7.filter((d) => d.kcal > 0);
  const avg = logged.length ? r0(logged.reduce((s, d) => s + d.kcal, 0) / logged.length) : 0;
  const first = S.weights[0], last = S.weights.at(-1);

  $("#view").innerHTML = `
  <div class="card">
    <h2>Peso <button class="secondary" onclick="A.weightModal()">+ Registrar</button></h2>
    ${first && last ? `<div class="grid3 center small" style="margin-bottom:8px">
      <div><b style="font-size:18px">${last.kg}</b><div class="muted">actual</div></div>
      <div><b style="font-size:18px">${r1(last.kg - first.kg) > 0 ? "+" : ""}${r1(last.kg - first.kg)}</b><div class="muted">cambio total</div></div>
      <div><b style="font-size:18px">${r1(last.kg - S.profile.goalWeight)}</b><div class="muted">para la meta</div></div></div>` : ""}
    ${weightChart}
  </div>
  <div class="card">
    <h2>Calorías, últimos 7 días <small>promedio ${avg} kcal</small></h2>
    ${calChart}
    <div class="small muted">Línea punteada = meta (${g.kcal} kcal). Naranjo = día pasado de la meta.</div>
  </div>
  <div class="card">
    <h2>Historial de peso</h2>
    ${S.weights.slice().reverse().slice(0, 30).map((w) => `<div class="item"><div class="grow">${esc(fmtDay(w.date))}</div><div class="kcal">${w.kg} kg</div><button class="icon" onclick="A.delWeight('${w.date}')" aria-label="Eliminar">✕</button></div>`).join("") || `<div class="empty">Sin registros.</div>`}
  </div>`;
}
function weightModal() {
  openModal(`<div class="row between"><h3>Registrar peso</h3><button class="icon" onclick="A.closeModal()">✕</button></div>
    <div class="grid2">
      <div><label>Peso (kg)</label><input id="wKg" type="number" inputmode="decimal" step="0.1" value="${currentWeight()}"></div>
      <div><label>Fecha</label><input id="wDate" type="date" value="${dateKey()}"></div>
    </div>
    <button class="block" style="margin-top:14px" onclick="A.saveWeight()">Guardar</button>`);
  $("#wKg").select();
}
function saveWeight() {
  const kg = r1(String($("#wKg").value).replace(",", "."));
  const date = $("#wDate").value || dateKey();
  if (!kg) return toast("Ingresa tu peso");
  S.weights = S.weights.filter((w) => w.date !== date).concat({ date, kg }).sort((a, b) => a.date.localeCompare(b.date));
  S.profile.weight = S.weights.at(-1).kg;
  save(); closeModal(); rerender(); toast("Peso guardado");
}

// ---------- Vista: Perfil / Ajustes ----------
function viewAjustes() {
  const p = S.profile, g = goals(), st = S.strava;
  const opt = (v, cur, label) => `<option value="${v}" ${String(v) === String(cur) ? "selected" : ""}>${label}</option>`;
  $("#view").innerHTML = `
  ${!p.setupDone ? `<div class="card"><h2>¡Bienvenido a MyControlFit!</h2><div class="small">Completa tus datos para calcular tu meta diaria de calorías. Todo se guarda solo en este teléfono.</div></div>` : ""}
  <div class="card">
    <h2>Mis datos</h2>
    <div class="grid2">
      <div><label>Sexo</label><select id="pSex">${opt("m", p.sex, "Hombre")}${opt("f", p.sex, "Mujer")}</select></div>
      <div><label>Edad</label><input id="pAge" type="number" inputmode="numeric" value="${p.age}"></div>
      <div><label>Estatura (cm)</label><input id="pHeight" type="number" inputmode="numeric" value="${p.height}"></div>
      <div><label>Peso actual (kg)</label><input id="pWeight" type="number" inputmode="decimal" step="0.1" value="${currentWeight()}"></div>
    </div>
    <label>Nivel de actividad diaria</label>
    <select id="pAct">${ACTIVITY.map(([v, l]) => opt(v, p.activity, l)).join("")}</select>
    <div class="small muted" style="margin-top:4px">Si conectas Strava y sumas el ejercicio a tu meta, elige "Sedentario" o "Ligero" para no contar dos veces el ejercicio.</div>
  </div>
  <div class="card">
    <h2>Mi objetivo</h2>
    <div class="grid2">
      <div><label>Objetivo</label><select id="pGoal">${opt("lose", p.goal, "Bajar de peso")}${opt("maintain", p.goal, "Mantener")}${opt("gain", p.goal, "Subir de peso")}</select></div>
      <div><label>Ritmo (kg por semana)</label><select id="pRate">${[0.25, 0.5, 0.75, 1].map((v) => opt(v, p.rate, v + " kg")).join("")}</select></div>
      <div><label>Peso meta (kg)</label><input id="pGoalW" type="number" inputmode="decimal" step="0.1" value="${p.goalWeight}"></div>
      <div><label>Meta manual (kcal, 0 = auto)</label><input id="pOverride" type="number" inputmode="numeric" value="${p.calorieOverride}"></div>
    </div>
    <label>Macros (% de calorías): proteínas · carbohidratos · grasas</label>
    <div class="grid3"><input id="pMP" type="number" inputmode="numeric" value="${p.macroP}"><input id="pMC" type="number" inputmode="numeric" value="${p.macroC}"><input id="pMF" type="number" inputmode="numeric" value="${p.macroF}"></div>
    <div class="grid2">
      <div><label>Meta de agua (vasos)</label><input id="pWater" type="number" inputmode="numeric" value="${p.waterGoal}"></div>
      <div><label>Tamaño del vaso (ml)</label><input id="pGlass" type="number" inputmode="numeric" value="${p.glassMl}"></div>
    </div>
    <label style="display:flex;gap:8px;align-items:center;color:var(--text)"><input id="pAddEx" type="checkbox" style="width:auto" ${p.addExercise ? "checked" : ""}> Sumar calorías de ejercicio a mi meta diaria</label>
    <div class="notice">Metabolismo basal: <b>${g.bmr}</b> kcal · Gasto diario estimado: <b>${g.tdee}</b> kcal<br>
      Meta diaria: <b>${g.kcal} kcal</b> · P ${g.p} g · C ${g.c} g · G ${g.f} g</div>
    <button class="block" onclick="A.saveProfile()">${p.setupDone ? "Guardar cambios" : "Guardar y comenzar"}</button>
  </div>

  <div class="card" id="stravaCard">
    <h2>Conexión con Strava <small>${stravaConnected() ? "✅ conectado" : ""}</small></h2>
    ${stravaConnected() ? `
      <div class="small">Conectado como <b>${esc(st.athlete || "tu cuenta")}</b>.</div>
      <div class="row" style="margin-top:8px"><button class="secondary grow" onclick="A.syncStrava(true)">↻ Sincronizar</button><button class="danger" onclick="A.stravaDisconnect()">Desconectar</button></div>
      <button class="ghost" onclick="A.syncStrava(true, 30)">Volver a revisar los últimos 30 días</button>` : `
      <div class="small">Strava no permite apps sin registrar, así que primero creas tu "llave" gratis (una sola vez, 3 minutos):</div>
      <ol class="steps">
        <li>Entra a <b>strava.com/settings/api</b> (con tu cuenta de Strava, idealmente desde el computador).</li>
        <li>Completa: Nombre de la aplicación <code>MyControlFit</code>, Categoría "Visualizer", Sitio web <code>${esc(location.origin)}</code>.</li>
        <li>En <b>Authorization Callback Domain</b> escribe exactamente: <code>${esc(location.hostname)}</code></li>
        <li>Sube cualquier imagen como ícono y guarda. Copia el <b>Client ID</b> y el <b>Client Secret</b> aquí abajo.</li>
      </ol>
      <label>Client ID</label><input id="stClientId" inputmode="numeric" value="${esc(st.clientId)}">
      <label>Client Secret</label><input id="stSecret" type="password" value="${esc(st.clientSecret)}" autocomplete="off">
      <button class="block" style="margin-top:12px;background:#F97316;color:#fff" onclick="A.stravaConnect()">Conectar con Strava</button>
      <div class="small muted" style="margin-top:6px">La llave queda guardada solo en este teléfono.</div>`}
  </div>

  <div class="card">
    <h2>Respaldo de datos</h2>
    <div class="small muted">Tus datos viven solo en este teléfono. Descarga un respaldo de vez en cuando (por ejemplo, a Google Drive).</div>
    <div class="row" style="margin-top:8px">
      <button class="secondary grow" onclick="A.exportData()">⬇ Descargar respaldo</button>
      <label class="btn secondary grow center" style="margin:0;color:var(--brand-dark);font-size:16px;cursor:pointer">⬆ Restaurar<input type="file" accept="application/json,.json" class="hidden" onchange="A.importData(this.files[0])"></label>
    </div>
    <button class="danger block" style="margin-top:10px" onclick="A.resetAll()">Borrar todos los datos</button>
  </div>
  <div class="center small muted">MyControlFit · versión 1.0</div>`;
}
function saveProfile() {
  const n = (id) => Number(String($(id).value).replace(",", ".")) || 0;
  const p = S.profile;
  p.sex = $("#pSex").value; p.age = n("#pAge"); p.height = n("#pHeight");
  const w = r1(n("#pWeight"));
  p.activity = Number($("#pAct").value); p.goal = $("#pGoal").value; p.rate = Number($("#pRate").value);
  p.goalWeight = n("#pGoalW"); p.calorieOverride = n("#pOverride");
  p.macroP = n("#pMP"); p.macroC = n("#pMC"); p.macroF = n("#pMF");
  p.waterGoal = Math.max(1, n("#pWater")); p.glassMl = n("#pGlass") || 250;
  p.addExercise = $("#pAddEx").checked;
  if (p.macroP + p.macroC + p.macroF !== 100) return toast("Los macros deben sumar 100%");
  if (!p.age || !p.height || !w) return toast("Completa edad, estatura y peso");
  if (w !== currentWeight() || !S.weights.length) {
    S.weights = S.weights.filter((x) => x.date !== dateKey()).concat({ date: dateKey(), kg: w }).sort((a, b) => a.date.localeCompare(b.date));
  }
  p.weight = w;
  const first = !p.setupDone; p.setupDone = true;
  save(); toast("Perfil guardado");
  if (first) location.hash = "#hoy"; else rerender();
}
function stravaDisconnect() {
  if (!confirm("¿Desconectar Strava? Las actividades ya importadas se mantienen.")) return;
  const token = S.strava.accessToken;
  if (token) fetch("https://www.strava.com/oauth/deauthorize", { method: "POST", headers: { Authorization: "Bearer " + token } }).catch(() => {});
  S.strava = { ...S.strava, accessToken: "", refreshToken: "", expiresAt: 0, athlete: "", lastSync: 0 };
  save(); rerender();
}
function exportData() {
  const copy = { ...S, strava: { ...S.strava, clientSecret: "", accessToken: "", refreshToken: "" } };
  const blob = new Blob([JSON.stringify(copy, null, 1)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `mycontrolfit-respaldo-${dateKey()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function importData(file) {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data.profile || !data.days) throw new Error();
    if (!confirm("Esto reemplazará los datos actuales por los del respaldo. ¿Continuar?")) return;
    const keepStrava = S.strava;
    localStorage.setItem(STORE, JSON.stringify(data));
    S = load();
    if (!S.strava.refreshToken) S.strava = { ...S.strava, ...keepStrava };
    save(); toast("Respaldo restaurado"); rerender();
  } catch { toast("El archivo no es un respaldo válido"); }
}
function resetAll() {
  if (!confirm("¿Borrar TODOS los datos de MyControlFit en este teléfono? No se puede deshacer.")) return;
  localStorage.removeItem(STORE); S = load(); location.hash = "#ajustes"; rerender();
}

// ---------- Acciones expuestas a la interfaz ----------
const A = {
  closeModal, openPicker, localSearch, onlineSearch, startScanner, stopScanner, lookupBarcode, saveCustomFood,
  qtyModal, qtyUpdate, confirmQty, exerciseModal, exUpdate, saveExercise, weightModal, saveWeight, saveProfile,
  stravaConnect, stravaDisconnect, syncStrava, exportData, importData, resetAll,
  shiftDate(n) { currentDate = addDays(currentDate, n); rerender(); },
  pickerTab(t) { stopScanner(); picker.tab = t; renderPicker(); },
  searchOnlineFrom() { picker.tab = "online"; renderPicker(); onlineSearch(); },
  qtyMode(m) {
    qtyState.mode = m;
    $("#mPor").classList.toggle("on", m === "porcion"); $("#mGr").classList.toggle("on", m === "gramos");
    $("#byPortion").classList.toggle("hidden", m !== "porcion"); $("#byGrams").classList.toggle("hidden", m !== "gramos");
    qtyUpdate();
  },
  stepServ(d) { const i = $("#qServ"); i.value = Math.max(0.5, (Number(i.value) || 0) + d); qtyUpdate(); },
  editEntry(meal, id) {
    const e = day(currentDate).meals[meal].find((x) => x.id === id);
    if (e) qtyModal(e.food.key, { ...e, meal });
  },
  delEntry(meal, id) {
    const d = day(currentDate);
    d.meals[meal] = d.meals[meal].filter((e) => e.id !== id); save(); rerender();
  },
  copyYesterday(meal) {
    const src = peekDay(addDays(currentDate, -1)).meals?.[meal] || [];
    if (!src.length) return toast("Ayer no registraste esta comida");
    day(currentDate).meals[meal].push(...src.map((e) => ({ ...e, id: uid() })));
    save(); rerender(); toast(`Copiados ${src.length} alimentos de ayer`);
  },
  saveMealModal(meal) {
    const label = MEALS.find((m) => m[0] === meal)[1];
    openModal(`<div class="row between"><h3>Guardar como comida</h3><button class="icon" onclick="A.closeModal()">✕</button></div>
      <div class="small muted">Guarda estos alimentos juntos para agregarlos de una vez otro día.</div>
      <label>Nombre</label><input id="smName" value="Mi ${label.toLowerCase()}">
      <button class="block" style="margin-top:14px" onclick="A.saveMeal('${meal}')">Guardar</button>`);
  },
  saveMeal(meal) {
    const name = $("#smName").value.trim() || "Comida";
    S.savedMeals.push({ id: uid(), name, items: day(currentDate).meals[meal].map((e) => ({ ...e })) });
    save(); closeModal(); toast("Comida guardada en \"Mis comidas\"");
  },
  addSavedMeal(id) {
    const sm = S.savedMeals.find((x) => x.id === id);
    day(currentDate).meals[picker.meal].push(...sm.items.map((e) => ({ ...e, id: uid() })));
    save(); closeModal(); rerender(); toast(`Agregado: ${sm.name}`);
  },
  delSavedMeal(id) {
    if (!confirm("¿Eliminar esta comida guardada?")) return;
    S.savedMeals = S.savedMeals.filter((x) => x.id !== id); save(); renderPicker();
  },
  delExercise(id) {
    const d = day(currentDate);
    const e = d.exercise.find((x) => x.id === id);
    if (e?.src === "strava" && !confirm("Esta actividad viene de Strava. ¿Quitarla de este día? (No se vuelve a importar)")) return;
    d.exercise = d.exercise.filter((x) => x.id !== id);
    if (e?.stravaId) { d.ignoredStrava ||= []; d.ignoredStrava.push(e.stravaId); }
    save(); rerender();
  },
  setWater(n) { day(dateKey()).water = Math.max(0, n); save(); rerender(); },
  addWater(n) { const d = day(dateKey()); d.water = Math.max(0, (d.water || 0) + n); save(); rerender(); },
  delWeight(date) { S.weights = S.weights.filter((w) => w.date !== date); save(); rerender(); },
};
window.A = A;

// ---------- Inicio ----------
window.addEventListener("hashchange", route);
window.addEventListener("DOMContentLoaded", async () => {
  route();
  await handleOAuthReturn();
  if (stravaConnected() && Date.now() - S.strava.lastSync > 20 * 60000) syncStrava(false);
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && stravaConnected() && Date.now() - S.strava.lastSync > 20 * 60000) syncStrava(false);
});
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
