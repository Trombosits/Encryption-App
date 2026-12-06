// Side Panel UI + integrasi Web Worker kripto + Google Drive REST API v3.
import {
  isOAuthConfigured,
  getDriveUser,
  signOutDrive,
  uploadEncryptedBlob,
  listEncryptedFiles,
  downloadEncryptedBlob,
  deleteDriveFile,
} from "./drive.js";

const CHUNK_SIZE = 1024 * 1024;

// ---------- Setup banner (jika OAuth client_id belum diganti) ----------
const setupBanner = document.getElementById("oauth-setup-banner");
const extIdCode = document.getElementById("ext-id-code");
const copyExtIdBtn = document.getElementById("copy-ext-id");

if (!isOAuthConfigured()) {
  extIdCode.textContent = chrome.runtime.id;
  setupBanner.hidden = false;
  copyExtIdBtn.addEventListener("click", async () => {
    await navigator.clipboard.writeText(chrome.runtime.id);
    copyExtIdBtn.textContent = "Tersalin!";
    setTimeout(() => {
      copyExtIdBtn.textContent = "Salin ID";
    }, 1500);
  });
}

// ---------- Crypto Web Worker client ----------
let worker = null;
let nextJobId = 1;
const pendingJobs = new Map();

function getWorker() {
  if (!worker) {
    worker = new Worker("./dist/crypto-worker.bundle.js", { type: "module" });
    worker.onmessage = (event) => {
      const { id, kind, progress, blob, error } = event.data;
      const job = pendingJobs.get(id);
      if (!job) return;
      if (kind === "progress") {
        job.onProgress?.(progress);
      } else if (kind === "done") {
        pendingJobs.delete(id);
        job.resolve(blob);
      } else if (kind === "error") {
        pendingJobs.delete(id);
        job.reject(new Error(error));
      }
    };
    worker.onerror = (err) => {
      const message =
        "Gagal memuat dist/crypto-worker.bundle.js. Jalankan `npm run build` di folder extension.";
      for (const job of pendingJobs.values()) {
        job.reject(new Error(err.message || message));
      }
      pendingJobs.clear();
      worker = null;
    };
  }
  return worker;
}

function runWorkerJob(payload, onProgress) {
  return new Promise((resolve, reject) => {
    const id = nextJobId++;
    pendingJobs.set(id, { resolve, reject, onProgress });
    try {
      getWorker().postMessage({ id, ...payload });
    } catch (err) {
      pendingJobs.delete(id);
      reject(err);
    }
  });
}

// ---------- Utilities ----------
function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n;
  let u = -1;
  do {
    v /= 1024;
    u++;
  } while (v >= 1024 && u < units.length - 1);
  return `${v.toFixed(v >= 10 ? 1 : 2)} ${units[u]}`;
}

function formatDate(ts) {
  return new Date(ts).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- Google Account state ----------
const signinBtn = document.getElementById("signin-btn");
const accountBtn = document.getElementById("account-btn");
const accountAvatar = document.getElementById("account-avatar");
const accountEmail = document.getElementById("account-email");
let signedInUser = null;

function setAccountUI(user) {
  signedInUser = user;
  if (user?.emailAddress) {
    signinBtn.hidden = true;
    accountBtn.hidden = false;
    accountEmail.textContent = user.emailAddress;
    accountBtn.title = `${user.emailAddress} (klik untuk keluar)`;
    accountAvatar.textContent = (user.displayName || user.emailAddress)[0].toUpperCase();
  } else {
    signinBtn.hidden = false;
    accountBtn.hidden = true;
  }
}

async function tryInitAuth(interactive = false) {
  if (!isOAuthConfigured()) return false;
  try {
    const user = await getDriveUser({ interactive });
    setAccountUI(user);
    return true;
  } catch (err) {
    if (interactive) {
      uploadErrorText.textContent = err.message;
      uploadError.hidden = false;
    }
    setAccountUI(null);
    return false;
  }
}

signinBtn.addEventListener("click", async () => {
  uploadError.hidden = true;
  const ok = await tryInitAuth(true);
  if (ok && !tabs[1].view.hidden) {
    refreshFiles(true);
  }
});

accountBtn.addEventListener("click", async () => {
  await signOutDrive();
  setAccountUI(null);
  cachedRecords = [];
  renderFiles(searchEl.value);
});

// ---------- Tabs ----------
const tabs = [
  { tab: document.getElementById("tab-upload"), view: document.getElementById("view-upload") },
  { tab: document.getElementById("tab-files"), view: document.getElementById("view-files") },
];

function selectTab(index) {
  tabs.forEach((t, i) => {
    const active = i === index;
    t.tab.setAttribute("aria-selected", String(active));
    t.view.hidden = !active;
  });
  if (index === 1) refreshFiles(false);
}

tabs.forEach((t, i) => {
  t.tab.addEventListener("click", () => selectTab(i));
  t.tab.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const next = (i + 1) % tabs.length;
      selectTab(next);
      tabs[next].tab.focus();
    }
  });
});

document.getElementById("empty-goto-upload").addEventListener("click", () => selectTab(0));

// ---------- Upload / Encrypt -> Google Drive ----------
const fileInput = document.getElementById("file-input");
const dropzone = document.getElementById("dropzone");
const selectedFile = document.getElementById("selected-file");
const spec = document.getElementById("spec");
const uploadForm = document.getElementById("upload-form");
const uploadError = document.getElementById("upload-error");
const uploadErrorText = document.getElementById("upload-error-text");
const pw = document.getElementById("password");
const togglePw = document.getElementById("toggle-pw");
const progress = document.getElementById("progress");
const progressFill = document.getElementById("progress-fill");
const progressPct = document.getElementById("progress-pct");
const progressLabel = document.getElementById("progress-label");
const progressNote = document.getElementById("progress-note");
const progressBar = document.getElementById("progress-bar");
const success = document.getElementById("success");
const openInDriveLink = document.getElementById("open-in-drive");

let currentFile = null;

function showFile(file) {
  currentFile = file;
  uploadError.hidden = true;
  dropzone.hidden = true;
  selectedFile.hidden = false;
  document.getElementById("sel-name").textContent = file.name;
  document.getElementById("sel-meta").textContent = `${formatBytes(file.size)} · siap dienkripsi`;

  const chunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
  document.getElementById("spec-chunk").textContent = "1.00 MiB";
  document.getElementById("spec-count").textContent = `${chunks} chunk`;
  spec.hidden = false;
}

function clearFile() {
  currentFile = null;
  fileInput.value = "";
  selectedFile.hidden = true;
  dropzone.hidden = false;
  spec.hidden = true;
}

dropzone.addEventListener("click", () => fileInput.click());
dropzone.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    fileInput.click();
  }
});
fileInput.addEventListener("change", () => {
  if (fileInput.files?.[0]) showFile(fileInput.files[0]);
});
document.getElementById("clear-file").addEventListener("click", clearFile);

["dragenter", "dragover"].forEach((ev) =>
  dropzone.addEventListener(ev, (e) => {
    e.preventDefault();
    dropzone.style.borderColor = "var(--accent)";
  })
);
["dragleave", "drop"].forEach((ev) =>
  dropzone.addEventListener(ev, (e) => {
    e.preventDefault();
    dropzone.style.borderColor = "";
  })
);
dropzone.addEventListener("drop", (e) => {
  const f = e.dataTransfer?.files?.[0];
  if (f) showFile(f);
});

togglePw.addEventListener("click", () => {
  const show = pw.type === "password";
  pw.type = show ? "text" : "password";
  togglePw.setAttribute("aria-pressed", String(show));
  togglePw.setAttribute("aria-label", show ? "Sembunyikan password" : "Tampilkan password");
});

function setProgress(pct, label, note) {
  const clamped = Math.max(0, Math.min(100, pct));
  progressFill.style.width = `${clamped}%`;
  progressPct.textContent = `${Math.round(clamped)}%`;
  progressBar.setAttribute("aria-valuenow", String(Math.round(clamped)));
  progressLabel.textContent = label;
  progressNote.textContent = note;
}

uploadForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  uploadError.hidden = true;

  if (!currentFile) {
    uploadErrorText.textContent = "Pilih berkas terlebih dahulu.";
    uploadError.hidden = false;
    return;
  }
  if (pw.value.length < 4) {
    uploadErrorText.textContent =
      "Password terlalu pendek. Gunakan minimal 4 karakter agar kunci Argon2id layak.";
    uploadError.hidden = false;
    pw.focus();
    return;
  }
  if (!isOAuthConfigured()) {
    uploadErrorText.textContent =
      "Isi oauth2.client_id di manifest.json terlebih dahulu, lalu muat ulang extension.";
    uploadError.hidden = false;
    return;
  }

  const file = currentFile;
  const password = pw.value;
  const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));

  uploadForm.hidden = true;
  progress.hidden = false;
  setProgress(2, "Menurunkan kunci Argon2id…", "64 MB memori · mohon tunggu sebentar");

  try {
    // 1. Pastikan sudah login Google sebelum/sesudah enkripsi
    if (!signedInUser) {
      const user = await getDriveUser({ interactive: true });
      setAccountUI(user);
    }

    // 2. Enkripsi berkas di Web Worker (0% -> 55%)
    const encryptedBlob = await runWorkerJob(
      { type: "encrypt", file, password },
      (ratio) => {
        const pct = 3 + ratio * 52;
        const doneChunks = Math.min(totalChunks, Math.max(1, Math.round(ratio * totalChunks)));
        setProgress(
          pct,
          "Mengenkripsi berkas…",
          `chunk ${doneChunks}/${totalChunks} · ${formatBytes(Math.floor(file.size * ratio))}`
        );
      }
    );

    // 3. Unggah berkas terenkripsi ke Google Drive (55% -> 100%)
    setProgress(56, "Mengunggah ke Google Drive…", `0 / ${formatBytes(encryptedBlob.size)}`);
    const uploaded = await uploadEncryptedBlob(encryptedBlob, {
      originalName: file.name,
      originalMime: file.type || "application/octet-stream",
      plainSize: file.size,
      onProgress: (ratio) => {
        const pct = 56 + ratio * 44;
        setProgress(
          pct,
          "Mengunggah ke Google Drive…",
          `${formatBytes(Math.floor(encryptedBlob.size * ratio))} / ${formatBytes(encryptedBlob.size)}`
        );
      },
    });

    setProgress(100, "Selesai", "berkas terenkripsi tersimpan di Google Drive");
    progress.hidden = true;
    success.hidden = false;
    document.getElementById("success-name").textContent = uploaded.name || `${file.name}.enc`;
    document.getElementById("success-meta").textContent =
      `${formatBytes(encryptedBlob.size)} · terenkripsi di Drive`;
    openInDriveLink.href =
      uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`;
  } catch (err) {
    progress.hidden = true;
    uploadForm.hidden = false;
    uploadErrorText.textContent = err.message || "Gagal mengenkripsi atau mengunggah berkas.";
    uploadError.hidden = false;
  }
});

document.getElementById("upload-another").addEventListener("click", () => {
  success.hidden = true;
  uploadForm.hidden = false;
  pw.value = "";
  clearFile();
  setProgress(0, "Menyiapkan…", "chunk 0/0 · 0 B");
});

// ---------- Files / Download & Decrypt from Google Drive ----------
const listEl = document.getElementById("file-list");
const countEl = document.getElementById("file-count");
const emptyEl = document.getElementById("files-empty");
const emptyTitle = document.getElementById("empty-title");
const emptyDesc = document.getElementById("empty-desc");
const emptyGotoBtn = document.getElementById("empty-goto-upload");
const searchEl = document.getElementById("search");
const refreshBtn = document.getElementById("refresh-btn");
const filesError = document.getElementById("files-error");
const filesErrorText = document.getElementById("files-error-text");

let cachedRecords = [];

refreshBtn.addEventListener("click", () => refreshFiles(true));

function createFileRow(record) {
  const row = document.createElement("div");
  row.className = "row";

  const ico = document.createElement("span");
  ico.className = "file-ico";
  ico.setAttribute("aria-hidden", "true");
  ico.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>';

  const main = document.createElement("div");
  main.className = "row-main";

  const nameEl = document.createElement("div");
  nameEl.className = "row-name";
  nameEl.title = record.name;
  nameEl.textContent = record.name;

  const metaEl = document.createElement("div");
  metaEl.className = "row-meta";
  metaEl.innerHTML =
    `<span>${formatBytes(record.encryptedSize)}</span>` +
    `<span class="dot"></span><span>${formatDate(record.createdAt)}</span>` +
    `<span class="dot"></span><span>.enc</span>`;

  main.append(nameEl, metaEl);

  const decryptToggleBtn = document.createElement("button");
  decryptToggleBtn.type = "button";
  decryptToggleBtn.className = "btn btn-secondary btn-sm";
  decryptToggleBtn.setAttribute("aria-expanded", "false");
  decryptToggleBtn.textContent = "Dekripsi";

  const delBtn = document.createElement("button");
  delBtn.type = "button";
  delBtn.className = "icon-btn danger";
  delBtn.title = "Hapus berkas dari Google Drive";
  delBtn.setAttribute("aria-label", `Hapus ${record.name}`);
  delBtn.innerHTML =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  delBtn.addEventListener("click", async () => {
    delBtn.disabled = true;
    try {
      await deleteDriveFile(record.id);
      cachedRecords = cachedRecords.filter((x) => x.id !== record.id);
      renderFiles(searchEl.value);
    } catch (err) {
      delBtn.disabled = false;
      filesErrorText.textContent = err.message;
      filesError.hidden = false;
    }
  });

  row.append(ico, main, decryptToggleBtn, delBtn);

  const panel = document.createElement("div");
  panel.className = "decrypt-panel";
  panel.hidden = true;

  const pwInput = document.createElement("input");
  pwInput.type = "password";
  pwInput.placeholder = "Password dekripsi";
  pwInput.autocomplete = "off";

  const errBanner = document.createElement("div");
  errBanner.className = "banner banner-error";
  errBanner.setAttribute("role", "alert");
  errBanner.hidden = true;
  errBanner.style.marginTop = "0";
  const errText = document.createElement("span");
  errBanner.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/></svg>';
  errBanner.appendChild(errText);

  const actions = document.createElement("div");
  actions.className = "decrypt-actions";

  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "btn btn-secondary btn-sm";
  cancelBtn.textContent = "Batal";

  const confirmBtn = document.createElement("button");
  confirmBtn.type = "button";
  confirmBtn.className = "btn btn-primary btn-sm";
  confirmBtn.textContent = "Unduh & Dekripsi";

  actions.append(cancelBtn, confirmBtn);
  panel.append(pwInput, errBanner, actions);

  decryptToggleBtn.addEventListener("click", () => {
    const open = panel.hidden;
    panel.hidden = !open;
    decryptToggleBtn.setAttribute("aria-expanded", String(open));
    if (open) pwInput.focus();
  });

  cancelBtn.addEventListener("click", () => {
    panel.hidden = true;
    decryptToggleBtn.setAttribute("aria-expanded", "false");
  });

  async function runDownloadAndDecrypt() {
    if (!pwInput.value) {
      errText.textContent = "Masukkan password terlebih dahulu.";
      errBanner.hidden = false;
      pwInput.focus();
      return;
    }

    errBanner.hidden = true;
    confirmBtn.disabled = true;
    cancelBtn.disabled = true;
    confirmBtn.textContent = "Mengunduh 0%…";

    try {
      const encBlob = await downloadEncryptedBlob(record.id, {
        expectedSize: record.encryptedSize,
        onProgress: (ratio) => {
          confirmBtn.textContent = `Mengunduh ${Math.round(ratio * 100)}%…`;
        },
      });

      confirmBtn.textContent = "Argon2id…";
      const plainBlob = await runWorkerJob(
        { type: "decrypt", blob: encBlob, password: pwInput.value },
        (ratio) => {
          confirmBtn.textContent = `Dekripsi ${Math.round(ratio * 100)}%…`;
        }
      );

      const typedBlob = new Blob([plainBlob], {
        type: record.mime || "application/octet-stream",
      });

      panel.innerHTML = "";
      const okMeta = document.createElement("div");
      okMeta.className = "row-meta";
      okMeta.style.color = "var(--accent-ink)";
      okMeta.innerHTML =
        '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
      const okSpan = document.createElement("span");
      okSpan.textContent = `Terdekripsi · ${record.name} (${formatBytes(typedBlob.size)})`;
      okMeta.appendChild(okSpan);

      const saveWrap = document.createElement("div");
      saveWrap.className = "decrypt-actions";
      const saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "btn btn-primary btn-sm";
      saveBtn.textContent = "Simpan berkas";
      saveBtn.addEventListener("click", () => downloadBlob(typedBlob, record.name));
      saveWrap.appendChild(saveBtn);

      panel.append(okMeta, saveWrap);
      decryptToggleBtn.textContent = "Selesai";
      decryptToggleBtn.disabled = true;
    } catch (err) {
      confirmBtn.disabled = false;
      cancelBtn.disabled = false;
      confirmBtn.textContent = "Unduh & Dekripsi";
      errText.textContent = err.message || "Password salah atau berkas telah dimanipulasi.";
      errBanner.hidden = false;
      pwInput.select();
    }
  }

  confirmBtn.addEventListener("click", runDownloadAndDecrypt);
  pwInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      runDownloadAndDecrypt();
    }
  });

  const frag = document.createDocumentFragment();
  frag.append(row, panel);
  return frag;
}

function renderFiles(filter = "") {
  listEl.innerHTML = "";
  const q = filter.trim().toLowerCase();
  const visible = cachedRecords.filter((r) => r.name.toLowerCase().includes(q));
  visible.forEach((r) => listEl.appendChild(createFileRow(r)));
  countEl.textContent = `${visible.length} berkas`;

  const isEmpty = visible.length === 0;
  listEl.hidden = isEmpty;
  emptyEl.hidden = !isEmpty;

  if (!signedInUser) {
    emptyTitle.textContent = "Belum masuk ke Google Drive";
    emptyDesc.textContent =
      "Klik tombol Masuk Drive di kanan atas untuk melihat dan mendekripsi berkas Anda.";
    emptyGotoBtn.hidden = true;
  } else if (isEmpty && q) {
    emptyTitle.textContent = "Tidak ada yang cocok";
    emptyDesc.textContent = `Tidak ada berkas yang cocok dengan “${filter.trim()}”.`;
    emptyGotoBtn.hidden = true;
  } else if (isEmpty) {
    emptyTitle.textContent = "Belum ada berkas terenkripsi";
    emptyDesc.textContent =
      "Berkas yang Anda unggah lewat extension akan muncul di sini, siap diunduh dan didekripsi.";
    emptyGotoBtn.hidden = false;
  }
}

async function refreshFiles(interactive = false) {
  filesError.hidden = true;
  if (!isOAuthConfigured()) {
    renderFiles(searchEl.value);
    return;
  }
  refreshBtn.disabled = true;
  try {
    if (!signedInUser) {
      const ok = await tryInitAuth(interactive);
      if (!ok) {
        renderFiles(searchEl.value);
        return;
      }
    }
    cachedRecords = await listEncryptedFiles({ interactive });
    renderFiles(searchEl.value);
  } catch (err) {
    if (interactive) {
      filesErrorText.textContent = err.message;
      filesError.hidden = false;
    }
    renderFiles(searchEl.value);
  } finally {
    refreshBtn.disabled = false;
  }
}

searchEl.addEventListener("input", () => renderFiles(searchEl.value));

// Cek sesi login yang sudah ada tanpa memunculkan popup di awal buka.
tryInitAuth(false);
