"use strict";
const $ = (id) => document.getElementById(id);
const api = window.driveAdapter;
const state = {
  tab: "encrypt",
  source: "drive",
  encryptFile: null,
  localFile: null,
  selectedDrive: null,
  files: [],
  busy: false,
  result: null,
  account: api.getAccount(),
};
const formatBytes = (n) => {
  if (n < 1024) return `${n} B`;
  const u = ["KiB", "MiB", "GiB", "TiB"];
  let i = -1;
  do {
    n /= 1024;
    i++;
  } while (n >= 1024 && i < u.length - 1);
  return `${n.toFixed(n >= 10 ? 1 : 2)} ${u[i]}`;
};
const icon = (name) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", "#i-" + name);
  svg.append(use);
  return svg;
};
function error(kind, message = "") {
  const el = $(kind + "-error");
  el.textContent = message;
  el.hidden = !message;
}
function resetPassword(id) {
  const el = $(id);
  el.value = "";
  el.type = "password";
  const b = document.querySelector(`[data-password="${id}"]`);
  b.setAttribute("aria-pressed", "false");
  b.setAttribute("aria-label", "Tampilkan password");
  b.querySelector("use").setAttribute("href", "#i-eye");
}
function selectTab(tab, focus = false) {
  if (state.busy) return;
  state.tab = tab;
  $("operation").hidden = true;
  for (const key of ["encrypt", "decrypt"]) {
    const active = key === tab;
    $(key + "-view").hidden = !active;
    const t = $("tab-" + key);
    t.setAttribute("aria-selected", String(active));
    t.tabIndex = active ? 0 : -1;
  }
  if (focus) $("tab-" + tab).focus();
  $("content").scrollTop = 0;
}
for (const key of ["encrypt", "decrypt"]) {
  $("tab-" + key).addEventListener("click", () => selectTab(key));
  $("tab-" + key).addEventListener("keydown", (e) => {
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
      e.preventDefault();
      selectTab(
        e.key === "Home"
          ? "encrypt"
          : e.key === "End"
            ? "decrypt"
            : key === "encrypt"
              ? "decrypt"
              : "encrypt",
        true,
      );
    }
  });
}
function updateAccount() {
  const c = state.account.connected,
    ok = state.account.configured !== false;
  $("connection-label").textContent = c ? "Terhubung" : "Hubungkan";
  $("account-text").textContent = c
    ? state.account.email
    : ok
      ? "Akun belum terhubung"
      : "OAuth client_id belum diisi";
  $("connection-toggle").setAttribute("aria-pressed", String(c));
  $("connection-toggle").title = c
    ? "Putuskan koneksi Google Drive"
    : "Hubungkan akun Google Drive";
}
$("connection-toggle").addEventListener("click", async () => {
  if (state.busy) return;
  error("encrypt");
  error("decrypt");
  try {
    state.account = await api.setConnection(!state.account.connected);
  } catch (e) {
    state.account = { ...state.account, connected: false };
    error("encrypt", e.message);
    error("decrypt", e.message);
  }
  state.selectedDrive = null;
  updateAccount();
  await refreshFiles();
});
function selectFile(kind, file) {
  if (!file) return;
  error(kind);
  if (kind === "encrypt") state.encryptFile = file;
  else state.localFile = file;
  $(kind + "-name").textContent = file.name;
  $(kind + "-name").title = file.name;
  $(kind + "-size").textContent = formatBytes(file.size);
  $(kind + "-drop").hidden = true;
  $(kind + "-selected").hidden = false;
  if (kind === "encrypt") {
    $("technical").hidden = false;
    $("chunk-count").textContent = Math.max(1, Math.ceil(file.size / 1048576));
    $("chunk-summary").textContent = $("chunk-count").textContent + " chunk";
  }
}
function clearFile(kind) {
  if (kind === "encrypt") state.encryptFile = null;
  else state.localFile = null;
  $(kind + "-file").value = "";
  $(kind + "-drop").hidden = false;
  $(kind + "-selected").hidden = true;
  if (kind === "encrypt") {
    $("technical").hidden = true;
    $("technical").open = false;
  }
  error(kind);
}
for (const kind of ["encrypt", "decrypt"]) {
  const drop = $(kind + "-drop"),
    input = $(kind + "-file");
  drop.addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    selectFile(kind, input.files[0]);
    input.value = "";
  });
  drop.addEventListener("dragover", (e) => {
    e.preventDefault();
    drop.classList.add("drag");
  });
  drop.addEventListener("dragleave", () => drop.classList.remove("drag"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    drop.classList.remove("drag");
    selectFile(kind, e.dataTransfer.files[0]);
  });
  $(kind + "-clear").addEventListener("click", () => clearFile(kind));
}
// Prevent an accidentally dropped file outside the target from navigating away.
for (const ev of ["dragover", "drop"])
  document.addEventListener(ev, (e) => e.preventDefault());
for (const button of document.querySelectorAll("[data-password]"))
  button.addEventListener("click", () => {
    const input = $(button.dataset.password),
      show = input.type === "password";
    input.type = show ? "text" : "password";
    button.setAttribute("aria-pressed", String(show));
    button.setAttribute(
      "aria-label",
      show ? "Sembunyikan password" : "Tampilkan password",
    );
    button
      .querySelector("use")
      .setAttribute("href", show ? "#i-eye-off" : "#i-eye");
  });
function setSource(source) {
  state.source = source;
  for (const b of document.querySelectorAll("[data-source]"))
    b.setAttribute("aria-pressed", String(b.dataset.source === source));
  $("drive-source").hidden = source !== "drive";
  $("local-source").hidden = source !== "local";
  resetPassword("decrypt-password");
  error("decrypt");
}
for (const b of document.querySelectorAll("[data-source]"))
  b.addEventListener("click", () => setSource(b.dataset.source));
function renderFiles() {
  const query = $("search").value.trim().toLowerCase();
  const visible = state.files.filter((f) =>
    f.name.toLowerCase().includes(query),
  );
  if (!visible.some((f) => f.id === state.selectedDrive))
    state.selectedDrive = null;
  $("file-count").textContent = `${visible.length} berkas`;
  $("file-list").replaceChildren();
  for (const file of visible) {
    const row = document.createElement("label");
    row.className = "drive-file";
    const mark = document.createElement("span");
    mark.className = "file-icon";
    mark.append(icon("lock"));
    const text = document.createElement("span");
    text.className = "file-text";
    const name = document.createElement("strong");
    name.textContent = file.name;
    name.title = file.name;
    const meta = document.createElement("small");
    meta.textContent = `${formatBytes(file.size)} · ${file.date}`;
    text.append(name, meta);
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "drive-file";
    radio.value = file.id;
    radio.checked = state.selectedDrive === file.id;
    radio.addEventListener("change", () => {
      state.selectedDrive = file.id;
      error("decrypt");
    });
    row.append(mark, text, radio);
    $("file-list").append(row);
  }
  $("empty").hidden = visible.length > 0;
  $("file-list").hidden = !visible.length;
  $("empty").textContent = !state.account.connected
    ? "Hubungkan Google Drive untuk melihat berkas terenkripsi Anda."
    : query
      ? "Tidak ada berkas yang cocok dengan pencarian."
      : "Belum ada berkas terenkripsi di Drive.";
}
async function refreshFiles() {
  try {
    state.files = await api.listFiles();
  } catch (e) {
    state.files = [];
    error("decrypt", e.message || "Gagal memuat daftar dari Google Drive.");
  }
  renderFiles();
}
$("search").addEventListener("input", renderFiles);
function showProgress({ percent, label }) {
  $("progress").value = percent;
  $("progress-value").textContent = percent + "%";
  $("progress-label").textContent = label;
}
function begin(kind) {
  state.busy = true;
  state.result = null;
  for (const k of ["encrypt", "decrypt"]) {
    $(k + "-view").hidden = true;
    $("tab-" + k).disabled = true;
  }
  $("connection-toggle").disabled = true;
  $("operation").hidden = false;
  $("operation-kicker").textContent = "PROSES";
  $("operation-icon").replaceChildren(
    icon(kind === "encrypt" ? "lock" : "unlock"),
  );
  $("operation-title").textContent =
    kind === "encrypt" ? "Mengamankan berkas…" : "Membuka berkas…";
  $("operation-description").textContent =
    "Berkas diproses di perangkat ini. Password tidak pernah dikirim atau disimpan.";
  $("progress-box").hidden = false;
  $("result-file").hidden = true;
  $("result-actions").hidden = true;
  $("result-notice").hidden = true;
  showProgress({ percent: 0, label: "Menyiapkan" });
  $("content").scrollTop = 0;
}
function unlockUI() {
  state.busy = false;
  for (const k of ["encrypt", "decrypt"]) $("tab-" + k).disabled = false;
  $("connection-toggle").disabled = false;
}
function finish(kind, result) {
  state.result = result;
  unlockUI();
  $("operation-kicker").textContent = "SELESAI";
  $("operation-icon").replaceChildren(icon("check"));
  $("operation-title").textContent =
    kind === "encrypt"
      ? "Berkas terenkripsi di Drive."
      : "Berkas berhasil didekripsi.";
  $("operation-description").textContent =
    kind === "encrypt"
      ? "Berkas tersimpan di Google Drive dalam format terenkripsi."
      : "Autentikasi GCM berhasil — isi berkas utuh dan password benar.";
  $("progress-box").hidden = true;
  $("result-file").hidden = false;
  $("result-name").textContent = result.name;
  $("result-meta").textContent =
    kind === "encrypt"
      ? `Google Drive · ${formatBytes(result.size)} terenkripsi`
      : `Siap diunduh · ${formatBytes(result.size)}`;
  $("result-actions").hidden = false;
  $("result-main").textContent =
    kind === "encrypt" ? "Lihat berkas Drive" : "Unduh hasil";
  $("result-main").dataset.kind = kind;
}
async function run(kind, file, source, password) {
  begin(kind);
  try {
    const params = { file, password, source, onProgress: showProgress };
    const result =
      kind === "encrypt"
        ? await api.encryptAndUpload(params)
        : await api.decrypt(params);
    if (kind === "encrypt") {
      clearFile("encrypt");
      await refreshFiles();
    } else {
      if (source === "local") clearFile("decrypt");
    }
    finish(kind, result);
  } catch (e) {
    unlockUI();
    selectTab(kind);
    error(kind, e.message || "Proses gagal. Coba lagi.");
  } finally {
    resetPassword(kind + "-password");
  }
}
$("encrypt-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (state.busy) return;
  error("encrypt");
  const password = $("encrypt-password").value;
  if (!state.account.connected)
    return error("encrypt", "Hubungkan Google Drive sebelum enkripsi.");
  if (!state.encryptFile)
    return error("encrypt", "Pilih berkas yang akan dienkripsi.");
  if (password.length < 8)
    return error(
      "encrypt",
      "Gunakan minimal 8 karakter untuk password enkripsi.",
    );
  run("encrypt", state.encryptFile, "local", password);
  resetPassword("encrypt-password");
});
$("decrypt-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (state.busy) return;
  error("decrypt");
  const password = $("decrypt-password").value;
  if (state.source === "drive" && !state.account.connected)
    return error(
      "decrypt",
      "Hubungkan Google Drive atau pilih sumber Perangkat.",
    );
  const file =
    state.source === "drive"
      ? state.files.find((f) => f.id === state.selectedDrive)
      : state.localFile;
  if (!file)
    return error("decrypt", "Pilih berkas terenkripsi terlebih dahulu.");
  if (!password)
    return error("decrypt", "Masukkan password yang digunakan saat enkripsi.");
  run("decrypt", file, state.source, password);
  resetPassword("decrypt-password");
});
$("result-back").addEventListener("click", () => selectTab(state.tab));
$("result-main").addEventListener("click", async () => {
  const r = state.result;
  if (!r) return;
  if ($("result-main").dataset.kind === "encrypt") {
    if (r.webViewLink) chrome.tabs.create({ url: r.webViewLink });
  } else {
    try {
      await api.downloadResult(r);
    } catch (e) {
      $("result-notice").textContent = e.message;
      $("result-notice").hidden = false;
    }
  }
});
updateAccount();
refreshFiles();
api
  .init()
  .then((acct) => {
    state.account = acct;
    updateAccount();
    if (acct.connected) refreshFiles();
  })
  .catch(() => {});
