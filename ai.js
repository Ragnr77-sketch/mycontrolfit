/* MyControlFit — calorías desde una foto usando Google Gemini.
   La clave de Gemini la crea la persona y queda guardada solo en su teléfono. */
"use strict";

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";
let photoState = null; // { dataUrl, items: [...], note }

function aiConf() { S.ai ||= { key: "", model: "" }; return S.ai; }
function aiReady() { return !!aiConf().key; }

// Elige automáticamente el mejor modelo "Flash" disponible para la clave (los nombres cambian seguido)
async function geminiPickModel(force = false) {
  const conf = aiConf();
  if (conf.model && !force) return conf.model;
  const res = await fetch(`${GEMINI_BASE}/models?pageSize=200`, { headers: { "x-goog-api-key": conf.key } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw geminiError(res.status, data);
  const usable = (data.models || []).filter((m) =>
    (m.supportedGenerationMethods || []).includes("generateContent") && /gemini/i.test(m.name) &&
    !/image|tts|audio|live|embedding|robotics|computer|veo|imagen/i.test(m.name));
  const version = (n) => Number((n.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
  const score = (m) => {
    const n = m.name;
    let s = version(n) * 10;
    if (/flash/.test(n)) s += 5;
    if (/lite/.test(n)) s -= 3;
    if (/pro/.test(n)) s -= 6; // Pro suele no estar en el nivel gratuito
    if (/preview|exp/.test(n)) s -= 2;
    return s;
  };
  usable.sort((a, b) => score(b) - score(a));
  if (!usable.length) throw new Error("Tu clave no tiene modelos de Gemini disponibles");
  // Guarda varios modelos ordenados: si el primero está saturado, se prueba el siguiente
  conf.models = usable.filter((m) => !/pro/.test(m.name)).slice(0, 5).map((m) => m.name.replace(/^models\//, ""));
  if (!conf.models.length) conf.models = [usable[0].name.replace(/^models\//, "")];
  conf.model = conf.models[0];
  save();
  return conf.model;
}

function geminiError(status, data) {
  const msg = data?.error?.message || "";
  const err = (text, code) => Object.assign(new Error(text), { code });
  if (status === 400 && /api key/i.test(msg)) return err("La clave de Gemini no es válida. Revísala en Perfil.", "KEY");
  if (status === 403) return err("La clave no tiene permiso para usar Gemini. Revisa que la creaste en Google AI Studio.", "KEY");
  if (status === 429) return err("Llegaste al límite gratuito de Gemini por ahora. Intenta en unos minutos.", "QUOTA");
  if (status === 404) return err("El modelo de Gemini ya no está disponible.", "NOT_FOUND");
  if (status >= 500 || /overload|high demand|unavailable|try again/i.test(msg)) {
    return err("Gemini está saturado en este momento (le pasa seguido al nivel gratuito). Intenta de nuevo en unos minutos.", "BUSY");
  }
  return err(msg || "Error de Gemini (" + status + ")", "OTHER");
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Achica la foto (máx. 1024 px) para que el envío sea rápido y gaste menos cuota
function shrinkImage(file, max = 1024) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("No se pudo leer la foto")); };
    img.src = url;
  });
}

const PHOTO_PROMPT = `Eres un nutricionista experto en comida chilena y latinoamericana.
Analiza la foto de un plato o comida. Identifica cada alimento visible por separado (por ejemplo: arroz, pollo, ensalada, pan, bebida).
Para cada uno estima la cantidad en gramos (o ml para líquidos) usando como referencia el tamaño del plato, cubiertos y manos,
y calcula las calorías, proteínas, carbohidratos y grasas de ESA cantidad (no por 100 g).
Considera aceite o aderezos visibles. Si un alimento es ambiguo, elige la opción más común en Chile.
Escribe los nombres en español de Chile, cortos (ej: "Arroz blanco", "Pechuga de pollo a la plancha").
Si la imagen no contiene comida, devuelve la lista vacía y explícalo en "nota".`;

const PHOTO_SCHEMA = {
  type: "OBJECT",
  properties: {
    alimentos: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          nombre: { type: "STRING" },
          gramos: { type: "NUMBER" },
          kcal: { type: "NUMBER" },
          proteinas: { type: "NUMBER" },
          carbohidratos: { type: "NUMBER" },
          grasas: { type: "NUMBER" },
        },
        required: ["nombre", "gramos", "kcal", "proteinas", "carbohidratos", "grasas"],
      },
    },
    confianza: { type: "STRING", enum: ["alta", "media", "baja"] },
    nota: { type: "STRING" },
  },
  required: ["alimentos", "confianza"],
};

async function geminiAnalyze(dataUrl, note) {
  const conf = aiConf();
  const call = async (model) => {
    const body = {
      contents: [{ parts: [
        { text: PHOTO_PROMPT + (note ? `\nComentario de la persona sobre la comida: ${note}` : "") },
        { inline_data: { mime_type: "image/jpeg", data: dataUrl.split(",")[1] } },
      ] }],
      generationConfig: { temperature: 0.2, responseMimeType: "application/json", responseSchema: PHOTO_SCHEMA },
    };
    const res = await fetch(`${GEMINI_BASE}/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": conf.key },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw geminiError(res.status, data);
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
    if (!text) throw new Error("Gemini no devolvió resultado (puede que la foto haya sido bloqueada). Prueba con otra foto.");
    return JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ""));
  };
  await geminiPickModel();
  if (!conf.models?.length) await geminiPickModel(true); // versiones antiguas guardaban un solo modelo
  let refreshed = false, lastErr;
  for (let round = 0; round < 2; round++) {
    for (const model of conf.models) {
      try {
        const r = await call(model);
        if (conf.model !== model) { conf.model = model; save(); }
        return r;
      } catch (e) {
        lastErr = e;
        if (e.code === "KEY") throw e;
        if (e.code === "NOT_FOUND" && !refreshed) { refreshed = true; await geminiPickModel(true); round = -1; break; }
        // BUSY / QUOTA / otros: probar el siguiente modelo (cada uno tiene su propio cupo)
      }
    }
    if (round === 0) { setPhotoStatus("⏳ Gemini está ocupado, reintentando…"); await wait(4000); }
  }
  throw lastErr;
}
function setPhotoStatus(t) { const el = document.querySelector("#photoBox .empty"); if (el) el.textContent = t; }

// ---------- Interfaz ----------
function renderPhotoTab() {
  if (!aiReady()) {
    return `<div class="notice">Para calcular calorías con una foto necesitas una clave gratuita de Google Gemini (se configura una sola vez).</div>
      <button class="block" onclick="A.closeModal();location.hash='#ajustes';setTimeout(()=>document.getElementById('aiCard')?.scrollIntoView(),80)">Configurar Gemini</button>`;
  }
  return `<label>Comentario opcional (ayuda a la precisión)</label>
    <input id="photoNote" placeholder="Ej: arroz con pollo, sin aceite, plato grande" value="${esc(photoState?.note || "")}">
    <label class="btn block center" style="margin-top:10px;color:var(--on-brand);font-size:16px;cursor:pointer">📸 Tomar o elegir foto
      <input type="file" accept="image/*" capture="environment" class="hidden" onchange="A.photoPicked(this.files[0]);this.value=''"></label>
    <div id="photoBox" style="margin-top:10px"></div>
    <div class="small muted" style="margin-top:6px">La foto se envía a Google Gemini para analizarla. El resultado es una estimación: revisa y ajusta los gramos antes de agregar.</div>`;
}

async function photoPicked(file) {
  if (!file) return;
  const box = $("#photoBox");
  const note = $("#photoNote")?.value.trim() || "";
  try {
    const dataUrl = await shrinkImage(file);
    photoState = { dataUrl, items: [], note };
    box.innerHTML = `<img src="${dataUrl}" alt="Foto de la comida" style="width:100%;border-radius:12px;max-height:240px;object-fit:cover">
      <div class="empty center">🔎 Analizando la foto…</div>`;
    const r = await geminiAnalyze(dataUrl, note);
    photoState.items = (r.alimentos || []).map((a) => ({
      on: true, name: String(a.nombre || "Alimento").slice(0, 80), grams: Math.max(1, r0(a.gramos)), baseGrams: Math.max(1, a.gramos || 1),
      kcal: Math.max(0, a.kcal || 0), p: Math.max(0, a.proteinas || 0), c: Math.max(0, a.carbohidratos || 0), f: Math.max(0, a.grasas || 0),
    }));
    photoState.confidence = r.confianza || "";
    photoState.nota = r.nota || "";
    renderPhotoResult();
  } catch (e) {
    box.innerHTML = `<div class="notice">No se pudo analizar: ${esc(e.message)}</div>`;
  }
}

function photoScaled(it) {
  const k = it.grams / it.baseGrams;
  return { kcal: r0(it.kcal * k), p: r1(it.p * k), c: r1(it.c * k), f: r1(it.f * k) };
}
function renderPhotoResult() {
  const box = $("#photoBox");
  if (!box || !photoState) return;
  const st = photoState;
  const total = st.items.filter((i) => i.on).reduce((s, i) => s + photoScaled(i).kcal, 0);
  box.innerHTML = `<img src="${st.dataUrl}" alt="Foto de la comida" style="width:100%;border-radius:12px;max-height:200px;object-fit:cover">
    ${st.items.length ? `<div class="row between" style="margin:8px 0"><b>Total: ${total} kcal</b>${st.confidence ? `<span class="badge">confianza ${esc(st.confidence)}</span>` : ""}</div>` : ""}
    ${st.nota ? `<div class="small muted">${esc(st.nota)}</div>` : ""}
    ${st.items.map((it, i) => {
      const v = photoScaled(it);
      return `<div class="item" style="align-items:flex-start">
        <input type="checkbox" style="width:auto;margin-top:12px" ${it.on ? "checked" : ""} onchange="A.photoToggle(${i},this.checked)">
        <div class="grow">
          <input value="${esc(it.name)}" onchange="A.photoName(${i},this.value)" style="padding:6px 8px">
          <div class="row" style="margin-top:4px">
            <input type="number" inputmode="numeric" value="${it.grams}" style="width:90px;padding:6px 8px" onchange="A.photoGrams(${i},this.value)"><span class="small muted">g</span>
            <span class="small muted grow">P ${r0(v.p)} · C ${r0(v.c)} · G ${r0(v.f)}</span>
          </div>
        </div>
        <div class="kcal" style="margin-top:10px">${v.kcal}</div>
      </div>`;
    }).join("") || `<div class="empty">No se reconocieron alimentos en la foto.</div>`}
    ${st.items.length ? `<button class="block" style="margin-top:12px" onclick="A.photoAdd()">Agregar seleccionados</button>` : ""}`;
}

function photoAdd() {
  const st = photoState;
  const chosen = st.items.filter((i) => i.on && i.grams > 0);
  if (!chosen.length) return toast("Selecciona al menos un alimento");
  const meals = day(currentDate).meals;
  for (const it of chosen) {
    const v = photoScaled(it);
    const per100 = (x) => r1((x / it.grams) * 100);
    const food = { key: "ai:" + uid(), name: it.name, src: "ai", kcal: per100(v.kcal), p: per100(v.p), c: per100(v.c), f: per100(v.f), portion: it.grams, portionLabel: "porción de la foto" };
    meals[picker.meal].push({ id: uid(), name: it.name, grams: it.grams, mode: "gramos", servings: 1, qtyLabel: `${it.grams} g (foto)`, ...v, food });
  }
  photoState = null;
  save(); closeModal(); rerender();
  toast(`Agregados ${chosen.length} alimentos desde la foto`);
}

// Tarjeta de configuración en Perfil
function aiSettingsCard() {
  const conf = aiConf();
  return `<div class="card" id="aiCard">
    <h2>Calorías por foto (Gemini) <small>${conf.key ? "✅ configurado" : ""}</small></h2>
    ${conf.key ? `<div class="small">Clave guardada en este teléfono${conf.model ? ` · modelo: <code>${esc(conf.model)}</code>` : ""}.</div>
      <div class="row" style="margin-top:8px"><button class="secondary grow" onclick="A.aiTest()">Probar conexión</button><button class="danger" onclick="A.aiRemove()">Quitar clave</button></div>`
    : `<ol class="steps">
        <li>Entra a <b>aistudio.google.com/apikey</b> con tu cuenta de Google.</li>
        <li>Toca <b>"Create API key"</b> (Crear clave de API) y cópiala.</li>
        <li>Pégala aquí abajo y toca Guardar.</li>
      </ol>
      <div class="small muted">Es gratis para uso personal (con un límite de fotos por minuto y por día). En el nivel gratuito, Google puede usar las fotos para mejorar sus modelos.</div>
      <label>Clave de Gemini</label><input id="aiKey" type="password" autocomplete="off" placeholder="AIza…">
      <button class="block" style="margin-top:10px" onclick="A.aiSave()">Guardar</button>`}
  </div>`;
}
async function aiSave() {
  const key = $("#aiKey").value.trim();
  if (!key) return toast("Pega la clave de Gemini");
  aiConf().key = key; aiConf().model = ""; save();
  await aiTest();
}
async function aiTest() {
  toast("Probando conexión con Gemini…");
  try {
    const m = await geminiPickModel(true);
    toast("¡Gemini conectado! Modelo: " + m);
  } catch (e) {
    toast("No se pudo conectar: " + e.message);
  }
  rerender();
}
function aiRemove() {
  if (!confirm("¿Quitar la clave de Gemini de este teléfono?")) return;
  S.ai = { key: "", model: "" }; save(); rerender();
}

Object.assign(A, {
  photoPicked, photoAdd, aiSave, aiTest, aiRemove,
  photoToggle(i, on) { photoState.items[i].on = on; renderPhotoResult(); },
  photoName(i, v) { photoState.items[i].name = v.trim() || photoState.items[i].name; },
  photoGrams(i, v) { photoState.items[i].grams = Math.max(0, Number(v) || 0); renderPhotoResult(); },
});
