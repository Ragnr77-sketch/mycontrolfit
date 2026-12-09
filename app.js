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
  strava: { lastImport: 0, lastAdded: 0, total: 0 },
  ai: { key: "", model: "" },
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
        <button class="ghost" onclick="A.openPicker('${m}');A.startScanner()" aria-label="Escanear código de barras">📷 Escanear</button>
        <button class="ghost" onclick="A.openPicker('${m}','foto')" aria-label="Calcular calorías con una foto">📸 Foto</button>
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
  const tabs = [["buscar", "Buscar"], ["foto", "Foto"], ["online", "En línea"], ["mis", "Mías"], ["crear", "Crear"]];
  let body = "";
  if (picker.tab === "buscar") {
    body = `<input id="q" type="search" placeholder="Ej: marraqueta, palta, pollo…" value="${esc(picker.query)}" oninput="A.localSearch(this.value)" autocomplete="off">
      <button class="secondary block" style="margin-top:8px" onclick="A.startScanner()">📷 Escanear código de barras</button>
      <div id="results" style="margin-top:8px"></div>`;
  } else if (picker.tab === "online") {
    body = `<div class="row"><input id="oq" class="grow" type="search" placeholder="Producto o marca" value="${esc(picker.query)}" onkeydown="if(event.key==='Enter')A.onlineSearch()">
      <button onclick="A.onlineSearch()">Buscar</button></div>
      <button class="secondary block" style="margin-top:8px" onclick="A.startScanner()">📷 Escanear código de barras</button>
      <div class="row" style="margin-top:8px"><input id="manualCode" class="grow" inputmode="numeric" placeholder="…o escribe el número del código de barras" onkeydown="if(event.key==='Enter')A.manualCode()"><button class="secondary" onclick="A.manualCode()">Ir</button></div>
      <div class="small muted" style="margin-top:6px">Datos de Open Food Facts (base abierta y gratuita). Requiere internet.</div>
      <div id="results" style="margin-top:8px"></div>`;
  } else if (picker.tab === "foto") {
    body = renderPhotoTab();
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
    const scored = [];
    for (const f of all) {
      if (seen.has(f.key)) continue;
      const name = normalize(f.name + " " + (f.brand || ""));
      const score = words.filter((w) => w.length > 1 && name.includes(w)).length;
      if (score) { seen.add(f.key); scored.push([score + (name.startsWith(words[0]) ? 0.5 : 0), f]); }
    }
    const hits = scored.sort((a, b) => b[0] - a[0]).map((x) => x[1]).slice(0, 40);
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
  if (!navigator.onLine) { box.innerHTML = `<div class="empty">Sin conexión a internet.</div>`; return; }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const fields = "code,product_name,product_name_es,brands,nutriments,serving_quantity,countries_tags";
    const url = `https://search.openfoodfacts.org/search?q=${encodeURIComponent(q)}&page_size=40&langs=es,en&fields=${fields}`;
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    const words = normalize(q).split(/\s+/).filter((w) => w.length > 1);
    const items = (data.hits || data.products || []).map((p) => {
      const f = offToFood(p);
      if (!f) return null;
      const name = normalize(f.name + " " + (f.brand || ""));
      const chile = (p.countries_tags || []).includes("en:chile") ? 2 : 0;
      return [chile + words.filter((w) => name.includes(w)).length, f];
    }).filter(Boolean);
    onlineResults = items.sort((x, y) => y[0] - x[0]).map((x) => x[1]).slice(0, 25);
    showOnlineResults();
  } catch (e) {
    box.innerHTML = `<div class="empty">${e.name === "AbortError" ? "La búsqueda tardó demasiado." : "No se pudo buscar en línea."} Intenta de nuevo, escanea el código o crea el alimento en "Crear".</div>`;
  } finally {
    clearTimeout(timer);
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
    key: "o:" + p.code, name, brand: (Array.isArray(p.brands) ? p.brands[0] || "" : String(p.brands || "").split(",")[0]).replace(/^xx:/, "").trim(), barcode: p.code, src: "off",
    kcal: r1(kcal), p: r1(n.proteins_100g), c: r1(n.carbohydrates_100g), f: r1(n.fat_100g),
    portion: serving > 0 && serving < 2000 ? r0(serving) : 100,
    portionLabel: serving > 0 && serving < 2000 ? "1 porción" : "100 g",
  };
}
async function lookupBarcode(code) {
  const box = $("#results");
  if (box) box.innerHTML = `<div class="empty">Buscando código ${esc(code)}…</div>`;
  code = String(code || "").replace(/\D/g, "");
  if (!code) return toast("Escribe el número del código de barras");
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

// Escáner con la cámara (BarcodeDetector de Chrome en Android), en pantalla completa
let scanStream = null, scanTimer = null;
function scanOverlay(html) {
  let o = $("#scanOverlay");
  if (!o) { o = document.createElement("div"); o.id = "scanOverlay"; o.className = "scan-overlay"; document.body.appendChild(o); }
  o.innerHTML = html;
  return o;
}
function scanFail(msg) {
  stopScanner();
  scanOverlay(`<div class="scan-msg"><p>${msg}</p>
    <label style="color:#fff">Número del código de barras</label>
    <input id="scanManual" inputmode="numeric" placeholder="7801234567890">
    <div class="row" style="margin-top:12px"><button class="grow" onclick="A.manualCode('scanManual')">Buscar</button><button class="secondary" onclick="A.stopScanner()">Cerrar</button></div></div>`);
}
async function startScanner() {
  let detector = null;
  if ("BarcodeDetector" in window) {
    try {
      const supported = await BarcodeDetector.getSupportedFormats();
      const formats = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128"].filter((f) => supported.includes(f));
      if (formats.length) detector = new BarcodeDetector({ formats });
    } catch {}
  }
  if (!detector) return scanFail("Este teléfono no permite leer códigos con la cámara desde la app. Escribe el número que aparece bajo las barras:");
  if (!navigator.mediaDevices?.getUserMedia) return scanFail("No hay acceso a la cámara en este navegador. Escribe el número del código:");
  scanOverlay(`<div class="scan-msg"><p>Abriendo la cámara…</p><button class="secondary" onclick="A.stopScanner()">Cancelar</button></div>`);
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } }, audio: false });
  } catch (e) {
    const why = e.name === "NotAllowedError" ? "No hay permiso para usar la cámara. Actívalo en Ajustes → Apps → ControlFit (o Chrome) → Permisos → Cámara."
      : e.name === "NotFoundError" ? "No se encontró una cámara." : "No se pudo abrir la cámara (" + esc(e.name || e.message) + ").";
    return scanFail(why + "<br><br>Mientras tanto, escribe el número del código:");
  }
  if (!scanStream) return;
  scanOverlay(`<video id="scanVideo" playsinline muted autoplay></video>
    <div class="scan-frame"></div>
    <div class="scan-bar"><span id="scanHint">Apunta al código de barras</span><button class="secondary" onclick="A.stopScanner()">Cancelar</button></div>`);
  const video = $("#scanVideo");
  video.srcObject = scanStream;
  try { await video.play(); } catch {}
  let busy = false;
  scanTimer = setInterval(async () => {
    if (busy || video.readyState < 2) return;
    busy = true;
    try {
      const codes = await detector.detect(video);
      if (codes.length) {
        const code = codes[0].rawValue;
        stopScanner();
        if (navigator.vibrate) navigator.vibrate(80);
        lookupBarcode(code);
      }
    } catch {}
    busy = false;
  }, 250);
}
function stopScanner() {
  clearInterval(scanTimer); scanTimer = null;
  if (scanStream) { scanStream.getTracks().forEach((t) => t.stop()); scanStream = null; }
  $("#scanOverlay")?.remove();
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
  <div class="card" id="stravaCard">
    <h2>Importar de Strava <small>${st.lastImport ? "último: " + esc(new Date(st.lastImport).toLocaleDateString("es-CL")) : ""}</small></h2>
    <div class="small">Trae tus entrenamientos del reloj (Huawei Health → Strava) usando el archivo gratuito de Strava.</div>
    <label>¿Qué actividades importar?</label>
    <select id="impRange" onchange="S.strava.range=Number(this.value);save()">${[[30, "Últimos 30 días"], [90, "Últimos 90 días"], [0, "Todo el historial"]].map(([v, l]) => `<option value="${v}" ${v === (st.range ?? 90) ? "selected" : ""}>${l}</option>`).join("")}</select>
    <label class="btn block center" style="margin-top:10px;color:var(--on-brand);font-size:16px;cursor:pointer">⬆ Elegir archivo de Strava (.zip o .csv)<input type="file" accept=".zip,.csv,application/zip,text/csv" class="hidden" onchange="A.importStrava(this.files[0]);this.value=''"></label>
    <div class="small muted" style="margin-top:6px">Las actividades ya importadas no se duplican. El archivo se lee en el teléfono, no se sube a ningún lado.</div>
    <details style="margin-top:8px"><summary class="small" style="cursor:pointer;color:var(--brand-dark);font-weight:600">¿Cómo descargo el archivo?</summary>
      <ol class="steps">
        <li>Entra a <b>strava.com</b> → foto de perfil → <b>Ajustes</b> → <b>Mi cuenta</b>.</li>
        <li>En "Descargar o eliminar tu cuenta" toca <b>Empezar</b> y luego <b>Solicitar tu archivo</b> (paso 2, no el de eliminar).</li>
        <li>Strava te envía un correo con el enlace (puede tardar unas horas). Descarga el ZIP.</li>
        <li>Vuelve aquí y elige ese ZIP. No hace falta descomprimirlo.</li>
      </ol>
    </details>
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

// ---------- Importar actividades desde el archivo de Strava ----------
// Strava permite descargar gratis un archivo (ZIP) con todas tus actividades.
// Dentro viene "activities.csv"; aquí lo leemos sin subir nada a internet.

// Lee un archivo dentro de un ZIP leyendo solo las partes necesarias (el ZIP puede pesar cientos de MB).
async function readZipEntry(file, match) {
  const tailSize = Math.min(file.size, 70000);
  const tailStart = file.size - tailSize;
  const tail = new DataView(await file.slice(tailStart).arrayBuffer());
  let e = -1;
  for (let i = tailSize - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error("El archivo no es un ZIP válido");
  let cdSize = tail.getUint32(e + 12, true), cdOff = tail.getUint32(e + 16, true);
  if (cdOff === 0xffffffff || cdSize === 0xffffffff) { // ZIP64
    const loc = e - 20;
    if (loc < 0 || tail.getUint32(loc, true) !== 0x07064b50) throw new Error("ZIP no compatible");
    const z64off = Number(tail.getBigUint64(loc + 8, true));
    const z64 = new DataView(await file.slice(z64off, z64off + 56).arrayBuffer());
    cdSize = Number(z64.getBigUint64(40, true)); cdOff = Number(z64.getBigUint64(48, true));
  }
  const cd = new DataView(await file.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const dec = new TextDecoder();
  let p = 0;
  while (p + 46 <= cd.byteLength && cd.getUint32(p, true) === 0x02014b50) {
    const method = cd.getUint16(p + 10, true);
    let comp = cd.getUint32(p + 20, true), uncomp = cd.getUint32(p + 24, true);
    const nLen = cd.getUint16(p + 28, true), xLen = cd.getUint16(p + 30, true), cLen = cd.getUint16(p + 32, true);
    let local = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, p + 46, nLen));
    if (comp === 0xffffffff || uncomp === 0xffffffff || local === 0xffffffff) { // campos ZIP64 en "extra"
      let x = p + 46 + nLen;
      const xEnd = x + xLen;
      while (x + 4 <= xEnd) {
        const id = cd.getUint16(x, true), sz = cd.getUint16(x + 2, true);
        if (id === 1) {
          let q = x + 4;
          if (uncomp === 0xffffffff) { uncomp = Number(cd.getBigUint64(q, true)); q += 8; }
          if (comp === 0xffffffff) { comp = Number(cd.getBigUint64(q, true)); q += 8; }
          if (local === 0xffffffff) { local = Number(cd.getBigUint64(q, true)); }
        }
        x += 4 + sz;
      }
    }
    if (match(name)) {
      const lh = new DataView(await file.slice(local, local + 30).arrayBuffer());
      const start = local + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
      const blob = file.slice(start, start + comp);
      if (method === 0) return blob.arrayBuffer();
      if (method === 8) return new Response(blob.stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer();
      throw new Error("Compresión no compatible");
    }
    p += 46 + nLen + xLen + cLen;
  }
  return null;
}

// Texto en UTF-8 o UTF-16 (algunos programas guardan el CSV así)
function decodeBytes(buf) {
  const b = new Uint8Array(buf);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b);
  let zeros = 0;
  for (let i = 1; i < Math.min(b.length, 400); i += 2) if (b[i] === 0) zeros++;
  if (zeros > 50) return new TextDecoder("utf-16le").decode(b);
  return new TextDecoder("utf-8").decode(b);
}

// CSV con comillas, separadores y saltos de línea dentro de los campos
function parseCSV(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const first = text.split("\n")[0];
  const count = (ch) => first.split(ch).length - 1;
  const sep = [",", ";", "\t"].sort((a, b) => count(b) - count(a))[0];
  const rows = []; let row = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = ""; rows.push(row); row = [];
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim() !== ""));
}

const MONTHS = { jan: 0, ene: 0, feb: 1, mar: 2, apr: 3, abr: 3, may: 4, jun: 5, jul: 6, aug: 7, ago: 7, sep: 8, set: 8, oct: 9, nov: 10, dec: 11, dic: 11 };
// Strava entrega la fecha en hora UTC; la pasamos al día local del teléfono
function parseStravaDate(s) {
  s = normalize(String(s).trim()).replace(/\s+/g, " ");
  let y, mo, d, h = 0, mi = 0, se = 0, ap = "";
  let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})[ t](\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) { [y, mo, d, h, mi, se] = [m[1], m[2] - 1, m[3], m[4], m[5], m[6] || 0]; }
  else if ((m = s.match(/([a-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4}),? (\d{1,2}):(\d{2})(?::(\d{2}))? ?([ap])?/))) {
    [mo, d, y, h, mi, se, ap] = [MONTHS[m[1]], m[2], m[3], m[4], m[5], m[6] || 0, m[7] || ""];
  } else if ((m = s.match(/(\d{1,2}) (?:de )?([a-z]{3})[a-z]*\.? (?:de )?(\d{4}),? (\d{1,2}):(\d{2})(?::(\d{2}))? ?([ap])?/))) {
    [d, mo, y, h, mi, se, ap] = [m[1], MONTHS[m[2]], m[3], m[4], m[5], m[6] || 0, m[7] || ""];
  } else return null;
  if (mo === undefined) return null;
  h = Number(h);
  if (ap === "p" && h < 12) h += 12;
  if (ap === "a" && h === 12) h = 0;
  const dt = new Date(Date.UTC(Number(y), Number(mo), Number(d), h, Number(mi), Number(se)));
  return isNaN(dt) ? null : dt;
}
const num = (v) => {
  let s = String(v ?? "").trim();
  if (!s) return 0;
  if (s.includes(",") && !s.includes(".")) s = s.replace(",", ".");
  else s = s.replace(/,/g, "");
  return Number(s) || 0;
};
function metForType(t) {
  const n = normalize(t);
  const table = [[/run|carrera|correr|trote/, 9.8], [/walk|caminat|caminar/, 3.5], [/hike|excurs|sender/, 6], [/swim|natac/, 6],
    [/row|remo/, 7], [/weight|pesas|fuerza|strength/, 5], [/yoga|pilates|estir/, 2.5], [/hiit|interval|crossfit/, 8],
    [/ellip|eliptic/, 5], [/ride|bici|cicl|bike/, 7.5]];
  for (const [re, met] of table) if (re.test(n)) return met;
  return 5;
}

function stravaActivitiesFromCSV(text) {
  const rows = parseCSV(text);
  if (rows.length < 2) throw new Error("El archivo no tiene actividades");
  const norm = (h) => normalize(h).replace(/[^a-z0-9]+/g, " ").trim();
  const has = (h, ...words) => words.some((w) => h.includes(w));
  // Busca la fila de títulos entre las primeras filas
  let hi = 0;
  for (let i = 0; i < Math.min(5, rows.length); i++) if (rows[i].some((h) => has(norm(h), "date", "fecha"))) { hi = i; break; }
  const head = rows[hi].map(norm);
  const pick = (test) => head.findIndex(test);
  const col = {
    id: pick((h) => /\bid\b/.test(h) && (has(h, "activ") || h === "id")),
    date: pick((h) => has(h, "date", "fecha") && !has(h, "upload", "carga", "subida")),
    name: pick((h) => has(h, "name", "nombre") && !has(h, "file", "archivo")),
    type: pick((h) => has(h, "type", "tipo", "deporte", "sport") && !has(h, "workout", "entren")),
    elapsed: pick((h) => has(h, "elapsed", "transcurrido", "tiempo total")),
    moving: pick((h) => has(h, "moving", "movimiento")),
    hr: pick((h) => has(h, "heart", "cardiac", "pulso") && has(h, "average", "avg", "media", "medio", "promedio", "prom")),
    kcal: pick((h) => has(h, "calor")),
  };
  const distCols = head.map((h, i) => (/^(distance|distancia)( .*)?$/.test(h) ? i : -1)).filter((i) => i >= 0);
  if (col.date < 0) {
    const shown = rows[hi].slice(0, 6).map((h) => h.trim()).filter(Boolean).join(" | ");
    throw new Error(`No reconozco este archivo. Sus primeras columnas son: ${shown || "(vacío)"}`);
  }
  return rows.slice(hi + 1).map((r) => {
    const date = parseStravaDate(r[col.date]);
    if (!date) return null;
    const secs = num(r[col.moving]) || num(r[col.elapsed]);
    // Strava trae "Distance" dos veces: la primera en km y la segunda en metros
    let meters = 0;
    if (distCols.length > 1) meters = num(r[distCols.at(-1)]);
    else if (distCols.length === 1) meters = num(r[distCols[0]]) * 1000;
    return {
      id: col.id >= 0 && String(r[col.id] || "").trim() ? String(r[col.id]).trim() : "f:" + date.toISOString() + ":" + (r[col.name] || "").trim(),
      date, name: (r[col.name] || "").trim(), type: (r[col.type] || "").trim(),
      minutes: r0(secs / 60), seconds: secs, meters, hr: num(r[col.hr]), kcal: num(r[col.kcal]),
    };
  }).filter(Boolean);
}

async function importStrava(file) {
  if (!file) return;
  const range = Number($("#impRange")?.value || 90);
  setSyncStatus("Leyendo archivo…");
  try {
    let buf;
    const sig = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    if (sig[0] === 0x50 && sig[1] === 0x4b) { // "PK" = es un ZIP, aunque el nombre no lo diga
      buf = await readZipEntry(file, (n) => /(^|\/)activities\.csv$/i.test(n));
      if (buf == null) throw new Error('El ZIP no contiene "activities.csv"');
    } else buf = await file.arrayBuffer();
    const acts = stravaActivitiesFromCSV(decodeBytes(buf));
    if (!acts.length) throw new Error("No encontré actividades con fecha válida en el archivo");
    const known = new Set();
    for (const k in S.days) {
      for (const e of S.days[k].exercise || []) if (e.stravaId) known.add(String(e.stravaId));
      for (const id of S.days[k].ignoredStrava || []) known.add(String(id)); // eliminadas a mano: no reimportar
    }
    const since = range ? Date.now() - range * 864e5 : 0;
    let added = 0, estimatedCount = 0;
    for (const a of acts) {
      if (known.has(a.id) || a.date.getTime() < since) continue;
      let kcal = a.kcal, estimated = false;
      if (!kcal) { kcal = metForType(a.type) * currentWeight() * (a.seconds / 3600); estimated = true; estimatedCount++; }
      day(dateKey(a.date)).exercise.push({
        id: uid(), stravaId: a.id, src: "strava", name: a.name || a.type || "Actividad", type: a.type,
        minutes: a.minutes, distance: a.meters, hr: a.hr, kcal: r0(kcal), estimated,
      });
      known.add(a.id); added++;
    }
    S.strava = { ...S.strava, lastImport: Date.now(), lastAdded: added, total: acts.length };
    save(); rerender();
    toast(added ? `Importadas ${added} actividades nuevas${estimatedCount ? ` (${estimatedCount} con calorías estimadas)` : ""}` : "No había actividades nuevas para importar");
  } catch (e) {
    toast("No se pudo importar: " + e.message);
  } finally {
    setSyncStatus("");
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
  const p = S.profile, g = goals();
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
    <div class="small muted" style="margin-top:4px">Si importas tus entrenamientos y sumas el ejercicio a tu meta, elige "Sedentario" o "Ligero" para no contar dos veces el ejercicio.</div>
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

  ${aiSettingsCard()}

  <div class="card">
    <h2>Respaldo de datos</h2>
    <div class="small muted">Tus datos viven solo en este teléfono. Descarga un respaldo de vez en cuando (por ejemplo, a Google Drive).</div>
    <div class="row" style="margin-top:8px">
      <button class="secondary grow" onclick="A.exportData()">⬇ Descargar respaldo</button>
      <label class="btn secondary grow center" style="margin:0;color:var(--brand-dark);font-size:16px;cursor:pointer">⬆ Restaurar<input type="file" accept="application/json,.json" class="hidden" onchange="A.importData(this.files[0])"></label>
    </div>
    <button class="danger block" style="margin-top:10px" onclick="A.resetAll()">Borrar todos los datos</button>
  </div>
  <div class="center small muted">MyControlFit · versión 1.4</div>`;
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
function exportData() {
  const copy = { ...S, ai: { key: "", model: "" } }; // la clave de Gemini no va en el respaldo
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
    const keepAi = S.ai;
    localStorage.setItem(STORE, JSON.stringify(data));
    S = load();
    if (!S.ai?.key) S.ai = keepAi;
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
  importStrava, exportData, importData, resetAll,
  shiftDate(n) { currentDate = addDays(currentDate, n); rerender(); },
  pickerTab(t) { stopScanner(); picker.tab = t; renderPicker(); },
  manualCode(id = "manualCode") { const v = $("#" + id)?.value || ""; stopScanner(); lookupBarcode(v); },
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
window.addEventListener("DOMContentLoaded", () => {
  // Limpia datos de la antigua conexión directa con Strava (ya no se usa)
  if (S.strava && ("clientSecret" in S.strava || "refreshToken" in S.strava)) { S.strava = { lastImport: 0, lastAdded: 0, total: 0 }; save(); }
  route();
});
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
