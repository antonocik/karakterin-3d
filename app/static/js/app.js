import { loadImage } from "./lib/pixels.js";
import { buildChibi, buildPlush, buildRelief, countTriangles } from "./lib/meshes.js";
import { LIGHTING, Viewer } from "./viewer.js";
import {
  deleteProject,
  fetchGallery,
  recutProject,
  uploadImage,
} from "./api.js";

const $ = (selector) => document.querySelector(selector);

const MODES = {
  plush: {
    name: "Plush 3D",
    desc: "Siluet gambar digembungkan jadi boneka 3D yang empuk.",
    icon: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.2" fill="none" stroke="currentColor" stroke-width="1.6"/><ellipse cx="9.1" cy="9.2" rx="2.6" ry="1.7" fill="currentColor" opacity=".5"/><path d="M8 15.2c1.2 1.2 2.6 1.8 4 1.8s2.8-.6 4-1.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity=".8"/></svg>`,
    defaults: { inflate: 0.34, thickness: 0.16, detail: 0.16, quality: 200 },
    controls: [
      { key: "inflate", label: "Kembung", min: 0.05, max: 0.85, step: 0.01 },
      { key: "thickness", label: "Ketebalan", min: 0.02, max: 0.5, step: 0.01 },
      { key: "detail", label: "Detail permukaan", min: 0, max: 0.5, step: 0.01 },
      {
        key: "quality",
        label: "Kualitas mesh",
        type: "select",
        options: [
          [120, "Cepat"],
          [200, "Seimbang"],
          [300, "Detail"],
        ],
      },
    ],
  },
  relief: {
    name: "Relief 3D",
    desc: "Foto utuh diangkat sesuai kedalaman, seperti relief pajangan.",
    icon: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4l8 4-8 4-8-4z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M4 12l8 4 8-4M4 16l8 4 8-4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" opacity=".65"/></svg>`,
    defaults: { depth: 0.5, thickness: 0.12, quality: 200 },
    controls: [
      { key: "depth", label: "Kedalaman", min: 0.1, max: 1.2, step: 0.01 },
      { key: "thickness", label: "Ketebalan alas", min: 0.02, max: 0.4, step: 0.01 },
      {
        key: "quality",
        label: "Kualitas mesh",
        type: "select",
        options: [
          [120, "Cepat"],
          [200, "Seimbang"],
          [300, "Detail"],
        ],
      },
    ],
  },
  chibi: {
    name: "Chibi Karakter",
    desc: "Merangkai karakter humanoid dari warna dan wajah gambar.",
    icon: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="7.6" r="3.7" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M5.2 20c0-3.7 3-6.2 6.8-6.2s6.8 2.5 6.8 6.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="10.6" cy="7.2" r=".9" fill="currentColor"/><circle cx="13.4" cy="7.2" r=".9" fill="currentColor"/></svg>`,
    defaults: { head: 1, body: 1, face: true },
    controls: [
      { key: "head", label: "Ukuran kepala", min: 0.8, max: 1.35, step: 0.01 },
      { key: "body", label: "Tinggi badan", min: 0.8, max: 1.3, step: 0.01 },
      { key: "face", label: "Tempel wajah dari gambar", type: "toggle" },
    ],
  },
};

const state = {
  mode: "plush",
  lighting: "studio",
  project: null,
  images: null,
  options: {},
  autoRotate: false,
  wireframe: false,
};

for (const [key, mode] of Object.entries(MODES)) {
  state.options[key] = { ...mode.defaults };
}

let viewer = null;
let buildToken = 0;
let rebuildTimer = null;
let marginTimer = null;

/* ---------- UI helpers ---------- */
function setLoading(active, text) {
  const el = $("#stage-loading");
  if (text) $("#loading-text").textContent = text;
  el.hidden = !active;
}

function toast(message, isError = false) {
  const wrap = $("#toast-wrap");
  const el = document.createElement("div");
  el.className = `toast${isError ? " is-error" : ""}`;
  el.textContent = message;
  wrap.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity .25s ease";
    setTimeout(() => el.remove(), 260);
  }, 3200);
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function formatNumber(value) {
  return Number(value).toLocaleString("id-ID");
}

/* ---------- mode + lighting rendering ---------- */
function renderModes() {
  const grid = $("#mode-grid");
  grid.innerHTML = "";
  for (const [key, mode] of Object.entries(MODES)) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `mode-card${state.mode === key ? " is-active" : ""}`;
    button.innerHTML = `
      <span class="mode-icon">${mode.icon}</span>
      <span class="mode-text"><strong>${mode.name}</strong><span>${mode.desc}</span></span>
    `;
    button.addEventListener("click", () => setMode(key));
    grid.appendChild(button);
  }
}

function renderControls() {
  const wrap = $("#tune-controls");
  wrap.innerHTML = "";
  const mode = MODES[state.mode];
  const options = state.options[state.mode];

  for (const control of mode.controls) {
    const row = document.createElement("div");
    row.className = "control-row";

    if (control.type === "select") {
      row.innerHTML = `<span class="field-label">${control.label}</span>`;
      const select = document.createElement("select");
      select.className = "select";
      for (const [value, label] of control.options) {
        const option = document.createElement("option");
        option.value = String(value);
        option.textContent = label;
        if (Number(options[control.key]) === Number(value)) option.selected = true;
        select.appendChild(option);
      }
      select.addEventListener("change", () => {
        options[control.key] = Number(select.value);
        scheduleRebuild(60);
      });
      row.appendChild(select);
    } else if (control.type === "toggle") {
      const label = document.createElement("label");
      label.className = "toggle-row";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = Boolean(options[control.key]);
      input.addEventListener("change", () => {
        options[control.key] = input.checked;
        scheduleRebuild(60);
      });
      const span = document.createElement("span");
      span.textContent = control.label;
      label.append(input, span);
      row.appendChild(label);
    } else {
      const value = Number(options[control.key]);
      const label = document.createElement("span");
      label.className = "field-label";
      label.innerHTML = `<span>${control.label}</span><b>${value.toFixed(2)}</b>`;
      const input = document.createElement("input");
      input.type = "range";
      input.min = control.min;
      input.max = control.max;
      input.step = control.step;
      input.value = String(value);
      input.addEventListener("input", () => {
        const next = Number(input.value);
        options[control.key] = next;
        label.querySelector("b").textContent = next.toFixed(2);
        scheduleRebuild(70);
      });
      row.append(label, input);
    }
    wrap.appendChild(row);
  }
}

function renderLighting() {
  const grid = $("#lighting-row");
  grid.innerHTML = "";
  for (const [key, preset] of Object.entries(LIGHTING)) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `light-card${state.lighting === key ? " is-active" : ""}`;
    button.innerHTML = `<span class="light-orb" style="background:${preset.orb}; color:${preset.key ? "#" + preset.key.toString(16).padStart(6, "0") : "#fff"}"></span><span>${preset.label}</span>`;
    button.addEventListener("click", () => setLighting(key));
    grid.appendChild(button);
  }
}

function renderPalette(palette) {
  const wrap = $("#palette");
  wrap.innerHTML = "";
  (palette || []).slice(0, 6).forEach((entry) => {
    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.style.background = entry.hex;
    swatch.title = entry.hex;
    wrap.appendChild(swatch);
  });
}

/* ---------- state changes ---------- */
function setMode(key) {
  if (!MODES[key] || state.mode === key) return;
  state.mode = key;
  renderModes();
  renderControls();
  if (state.project) {
    updateBadge();
    scheduleRebuild(30);
  }
}

function setLighting(key) {
  if (!LIGHTING[key]) return;
  state.lighting = key;
  viewer?.setLighting(key);
  $("#stage").dataset.theme = key;
  renderLighting();
}

function baseColor() {
  const palette = state.project?.palette;
  if (palette && palette.length) return palette[0].hex;
  return "#9aa4b8";
}

function updateBadge(group) {
  const badge = $("#mode-badge");
  if (!state.project) {
    badge.textContent = "Belum ada model";
    return;
  }
  const mode = MODES[state.mode];
  if (group) {
    badge.textContent = `${mode.name} · ${formatNumber(countTriangles(group))} segitiga`;
  } else {
    badge.textContent = mode.name;
  }
}

function setExportsEnabled(enabled) {
  $("#btn-glb").disabled = !enabled;
  $("#btn-png").disabled = !enabled;
}

/* ---------- model building ---------- */
function scheduleRebuild(delay = 90) {
  clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(() => rebuild(), delay);
}

async function rebuild() {
  if (!state.project || !state.images) return;
  const token = ++buildToken;
  setLoading(true, "Membangun geometri 3D…");
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 24)));
  if (token !== buildToken) return;

  try {
    const options = state.options[state.mode];
    let group;
    if (state.mode === "plush") {
      group = buildPlush({
        cutoutImg: state.images.cutout,
        depthImg: state.images.depth,
        options,
        baseColor: baseColor(),
      });
    } else if (state.mode === "relief") {
      group = buildRelief({
        image: state.images.original,
        depthImg: state.images.depth,
        options,
        baseColor: baseColor(),
      });
    } else {
      group = buildChibi({
        cutoutImg: state.images.cutout,
        options,
        palette: state.project.palette,
      });
    }
    if (token !== buildToken) return;
    viewer.setObject(group);
    viewer.setLighting(state.lighting);
    viewer.setAutoRotate(state.autoRotate);
    viewer.setWireframe(state.wireframe);
    updateBadge(group);
    $("#stage-empty").hidden = true;
    setExportsEnabled(true);
  } catch (error) {
    console.error(error);
    toast(`Gagal membangun model: ${error.message}`, true);
  } finally {
    if (token === buildToken) setLoading(false);
  }
}

async function loadProjectImages(project) {
  const [cutout, depth, original] = await Promise.all([
    loadImage(project.urls.cutout),
    loadImage(project.urls.depth),
    loadImage(project.urls.original),
  ]);
  state.images = { cutout, depth, original };
}

async function adoptProject(meta) {
  state.project = meta;
  $("#project-panel").hidden = false;
  $("#preview-img").src = meta.urls.cutout;
  $("#preview-dim").textContent = `${formatNumber(meta.width)} × ${formatNumber(meta.height)} px`;
  renderPalette(meta.palette);
  const margin = Math.round(meta.cutout?.margin ?? 3);
  $("#margin-range").value = String(margin);
  $("#margin-val").textContent = `${margin}%`;
  updateCutoutStatus(meta);
  setExportsEnabled(false);
  await loadProjectImages(meta);
  await rebuild();
}

function updateCutoutStatus(meta) {
  const el = $("#cutout-status");
  const cutout = meta.cutout || {};
  if (cutout.auto === false) {
    el.textContent = "Gambar sudah punya latar transparan — langsung dipakai.";
  } else if ((cutout.coverage ?? 0) > 0.965) {
    el.textContent = "Latar sulit dipisah otomatis. Geser Batas latar atau pakai PNG transparan.";
  } else if ((cutout.coverage ?? 0) < 0.02) {
    el.textContent = "Subjek nyaris tak terdeteksi. Coba turunkan Batas latar.";
  } else {
    el.textContent = `Latar dipotong otomatis · subjek ${Math.round((cutout.coverage || 0) * 100)}% area.`;
  }
}

function resetProject() {
  state.project = null;
  state.images = null;
  buildToken += 1;
  viewer?.setObject(null);
  $("#project-panel").hidden = true;
  $("#stage-empty").hidden = false;
  $("#preview-img").removeAttribute("src");
  $("#palette").innerHTML = "";
  updateBadge();
  setExportsEnabled(false);
}

/* ---------- upload ---------- */
async function handleFile(file) {
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    toast("File harus berupa gambar (PNG, JPG, WEBP).", true);
    return;
  }
  if (file.size > 25 * 1024 * 1024) {
    toast("Ukuran gambar maksimal 25 MB.", true);
    return;
  }
  setLoading(true, "Mengunggah dan menganalisis gambar…");
  try {
    const meta = await uploadImage(file);
    await adoptProject(meta);
    toast("Gambar siap — model 3D dibuat otomatis.");
  } catch (error) {
    toast(error.message, true);
  } finally {
    setLoading(false);
  }
}

async function loadDemo() {
  try {
    const res = await fetch("/static/samples/mascot.png");
    if (!res.ok) throw new Error("Gambar contoh tidak tersedia");
    const blob = await res.blob();
    await handleFile(new File([blob], "contoh-mascot.png", { type: "image/png" }));
  } catch (error) {
    toast(error.message, true);
  }
}

/* ---------- cutout margin ---------- */
function onMarginInput() {
  const value = Number($("#margin-range").value);
  $("#margin-val").textContent = `${value}%`;
  if (!state.project) return;
  clearTimeout(marginTimer);
  marginTimer = setTimeout(() => applyMargin(value), 420);
}

async function applyMargin(value) {
  if (!state.project) return;
  const id = state.project.id;
  setLoading(true, "Memotong latar ulang…");
  try {
    const meta = await recutProject(id, value, 2);
    if (!state.project || state.project.id !== id) return;
    state.project = meta;
    renderPalette(meta.palette);
    updateCutoutStatus(meta);
    await loadProjectImages(meta);
    await rebuild();
  } catch (error) {
    toast(error.message, true);
  } finally {
    setLoading(false);
  }
}

/* ---------- exports ---------- */
function exportPNG() {
  if (!state.project || !viewer) return;
  const url = viewer.screenshot();
  const link = document.createElement("a");
  link.href = url;
  link.download = `karakterin-${state.mode}-${Date.now()}.png`;
  link.click();
  toast("Gambar PNG disimpan.");
}

async function exportGLB() {
  if (!state.project || !viewer) return;
  setLoading(true, "Menyiapkan berkas GLB…");
  try {
    const glb = await viewer.exportGLB();
    downloadBlob(
      new Blob([glb], { type: "model/gltf-binary" }),
      `karakterin-${state.mode}-${Date.now()}.glb`
    );
    toast("Model GLB diunduh.");
  } catch (error) {
    toast(`Gagal mengekspor: ${error.message}`, true);
  } finally {
    setLoading(false);
  }
}

/* ---------- gallery ---------- */
async function openGallery() {
  const dialog = $("#gallery-dialog");
  const grid = $("#gallery-grid");
  grid.innerHTML = '<p class="empty-gallery">Memuat galeri…</p>';
  if (!dialog.open) dialog.showModal();
  try {
    const { items } = await fetchGallery();
    renderGallery(items);
  } catch (error) {
    grid.innerHTML = `<p class="empty-gallery">${error.message}</p>`;
  }
}

function renderGallery(items) {
  const grid = $("#gallery-grid");
  grid.innerHTML = "";
  if (!items.length) {
    grid.innerHTML =
      '<p class="empty-gallery">Belum ada proyek. Unggah gambar pertamamu untuk memulai.</p>';
    return;
  }
  for (const item of items) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "gallery-item";
    card.innerHTML = `
      <img src="${item.urls.cutout}" alt="Proyek ${item.id}" loading="lazy" />
      <span class="gallery-caption"><b>${formatNumber(item.width)}×${formatNumber(item.height)}</b><span>${(item.created || "").slice(5, 16).replace("T", " ")}</span></span>
      <span class="gallery-del" role="button" aria-label="Hapus proyek" title="Hapus">
        <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      </span>
    `;
    card.addEventListener("click", async (event) => {
      if (event.target.closest(".gallery-del")) {
        event.stopPropagation();
        try {
          await deleteProject(item.id);
          if (state.project?.id === item.id) resetProject();
          card.remove();
          if (!grid.querySelector(".gallery-item")) {
            grid.innerHTML = '<p class="empty-gallery">Galeri kosong.</p>';
          }
          toast("Proyek dihapus.");
        } catch (error) {
          toast(error.message, true);
        }
        return;
      }
      $("#gallery-dialog").close();
      setLoading(true, "Memuat proyek…");
      try {
        await adoptProject(item);
      } catch (error) {
        toast(error.message, true);
      } finally {
        setLoading(false);
      }
    });
    grid.appendChild(card);
  }
}

/* ---------- events ---------- */
function bindEvents() {
  const fileInput = $("#file-input");
  const dropzone = $("#dropzone");

  dropzone.addEventListener("click", () => fileInput.click());
  dropzone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      fileInput.click();
    }
  });
  $("#btn-empty-upload").addEventListener("click", () => fileInput.click());
  $("#btn-demo").addEventListener("click", loadDemo);
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    handleFile(file);
    fileInput.value = "";
  });

  ["dragenter", "dragover"].forEach((type) => {
    window.addEventListener(type, (event) => {
      event.preventDefault();
      dropzone.classList.add("is-over");
    });
  });
  ["dragleave", "drop"].forEach((type) => {
    window.addEventListener(type, (event) => {
      event.preventDefault();
      if (type === "dragleave" && event.relatedTarget) return;
      dropzone.classList.remove("is-over");
    });
  });
  window.addEventListener("drop", (event) => {
    event.preventDefault();
    const file = event.dataTransfer?.files?.[0];
    if (file) handleFile(file);
  });

  $("#margin-range").addEventListener("input", onMarginInput);
  $("#btn-remove").addEventListener("click", resetProject);
  $("#btn-reset-tune").addEventListener("click", () => {
    state.options[state.mode] = { ...MODES[state.mode].defaults };
    renderControls();
    scheduleRebuild(30);
  });

  $("#btn-rotate").addEventListener("click", (event) => {
    state.autoRotate = !state.autoRotate;
    viewer?.setAutoRotate(state.autoRotate);
    event.currentTarget.setAttribute("aria-pressed", String(state.autoRotate));
  });

  $("#btn-wire").addEventListener("click", (event) => {
    state.wireframe = !state.wireframe;
    viewer?.setWireframe(state.wireframe);
    event.currentTarget.setAttribute("aria-pressed", String(state.wireframe));
  });

  $("#btn-reset-view").addEventListener("click", () => viewer?.fit());
  $("#btn-shot").addEventListener("click", exportPNG);
  $("#btn-png").addEventListener("click", exportPNG);
  $("#btn-glb").addEventListener("click", exportGLB);

  $("#btn-gallery").addEventListener("click", openGallery);
  $("#btn-help").addEventListener("click", () => $("#help-dialog").showModal());

  document.querySelectorAll("dialog").forEach((dialog) => {
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
    dialog.querySelectorAll("[data-close]").forEach((button) => {
      button.addEventListener("click", () => dialog.close());
    });
  });
}

/* ---------- boot ---------- */
function init() {
  renderModes();
  renderControls();
  renderLighting();
  bindEvents();
  try {
    viewer = new Viewer($("#viewport"));
    viewer.setLighting(state.lighting);
    $("#stage").dataset.theme = state.lighting;
  } catch (error) {
    console.error(error);
    toast("WebGL tidak tersedia di perangkat ini.", true);
  }
}

init();
