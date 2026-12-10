// Adapter nyata untuk UI popup: enkripsi/dekripsi via Web Worker + Google Drive REST v3.
// Menggantikan adapter simulasi di encrypted-drive-frontend.
import {
  isOAuthConfigured,
  getDriveUser,
  signOutDrive,
  uploadEncryptedBlob,
  listEncryptedFiles,
  downloadEncryptedBlob,
} from "./drive.js";

const WORKER_URL = "./dist/crypto-worker.bundle.js";

// ---------- Klien Web Worker kripto ----------
let worker = null;
let nextJobId = 1;
const pendingJobs = new Map();

function getWorker() {
  if (!worker) {
    worker = new Worker(WORKER_URL, { type: "module" });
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
    worker.onerror = () => {
      for (const job of pendingJobs.values()) {
        job.reject(
          new Error(
            "Gagal memuat dist/crypto-worker.bundle.js. Jalankan `npm run build` di folder extension."
          )
        );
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

// ---------- Utilitas ----------
function formatDate(ts) {
  return new Date(ts).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function requireOAuth() {
  if (!isOAuthConfigured()) {
    throw new Error(
      `OAuth Client ID belum diisi di manifest.json. Gunakan Extension ID "${chrome.runtime.id}" di Google Cloud Console.`
    );
  }
}

// Hasil dekripsi disimpan di memori sampai pengguna menekan "Unduh hasil".
const results = new Map();
let resultSeq = 1;

let account = { connected: false, email: null, configured: isOAuthConfigured() };

async function init() {
  account = { connected: false, email: null, configured: isOAuthConfigured() };
  if (!account.configured) return { ...account };
  try {
    const user = await getDriveUser({ interactive: false });
    account = {
      connected: true,
      email: user.emailAddress,
      configured: true,
    };
  } catch {
    // Belum login / belum memberi izin — tetap dianggap terputus.
  }
  return { ...account };
}

async function setConnection(connected) {
  if (!connected) {
    await signOutDrive();
    account = { connected: false, email: null, configured: isOAuthConfigured() };
    results.clear();
    return { ...account };
  }
  requireOAuth();
  const user = await getDriveUser({ interactive: true });
  account = { connected: true, email: user.emailAddress, configured: true };
  return { ...account };
}

function getAccount() {
  return { ...account };
}

async function listFiles() {
  if (!account.connected) return [];
  const files = await listEncryptedFiles({ interactive: false });
  return files.map((f) => ({
    id: f.id,
    name: f.name,
    size: f.encryptedSize,
    date: formatDate(f.createdAt),
    mime: f.mime,
    plainSize: f.plainSize,
    webViewLink: f.webViewLink,
  }));
}

async function encryptAndUpload({ file, password, onProgress }) {
  requireOAuth();
  if (!file) throw new Error("Pilih berkas yang akan dienkripsi.");
  if (!password) throw new Error("Masukkan password enkripsi.");

  if (!account.connected) {
    const user = await getDriveUser({ interactive: true });
    account = { connected: true, email: user.emailAddress, configured: true };
  }

  onProgress?.({ percent: 2, label: "Menurunkan kunci Argon2id" });
  const encryptedBlob = await runWorkerJob(
    { type: "encrypt", file, password },
    (ratio) => {
      onProgress?.({
        percent: Math.round(3 + ratio * 52),
        label: "Enkripsi AES-256-GCM",
      });
    }
  );

  onProgress?.({ percent: 56, label: "Mengunggah ke Google Drive" });
  const uploaded = await uploadEncryptedBlob(encryptedBlob, {
    originalName: file.name,
    originalMime: file.type || "application/octet-stream",
    plainSize: file.size,
    onProgress: (ratio) =>
      onProgress?.({
        percent: Math.round(56 + ratio * 44),
        label: "Mengunggah ke Google Drive",
      }),
  });

  onProgress?.({ percent: 100, label: "Selesai" });

  return {
    id: uploaded.id,
    name: file.name,
    driveName: uploaded.name,
    size: encryptedBlob.size,
    date: formatDate(Date.now()),
    mime: file.type || "application/octet-stream",
    plainSize: file.size,
    webViewLink:
      uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
  };
}

async function decrypt({ source, file, password, onProgress }) {
  if (!file) throw new Error("Pilih berkas terenkripsi terlebih dahulu.");
  if (!password) throw new Error("Masukkan password dekripsi.");

  let encryptedBlob;
  if (source === "drive") {
    if (!account.connected) {
      const user = await getDriveUser({ interactive: true });
      account = { connected: true, email: user.emailAddress, configured: true };
    }
    encryptedBlob = await downloadEncryptedBlob(file.id, {
      expectedSize: file.size,
      onProgress: (ratio) =>
        onProgress?.({
          percent: Math.round(ratio * 45),
          label: "Mengunduh dari Google Drive",
        }),
    });
  } else {
    encryptedBlob = file;
    onProgress?.({ percent: 5, label: "Membaca berkas lokal" });
  }

  const plainBlob = await runWorkerJob(
    { type: "decrypt", blob: encryptedBlob, password },
    (ratio) =>
      onProgress?.({
        percent: Math.round(45 + ratio * 55),
        label: "Dekripsi AES-256-GCM",
      })
  );

  const mime =
    source === "drive" ? file.mime || "application/octet-stream" : "application/octet-stream";
  const name =
    source === "drive"
      ? file.name
      : file.name.replace(/\.enc$/i, "") || "hasil-dekripsi";

  const typedBlob = new Blob([plainBlob], { type: mime });
  const id = `result-${resultSeq++}`;
  results.set(id, { blob: typedBlob, name });

  onProgress?.({ percent: 100, label: "Selesai" });

  return { id, name, size: typedBlob.size, mime };
}

async function downloadResult(result) {
  const entry = results.get(result?.id);
  if (!entry) throw new Error("Hasil dekripsi tidak tersedia. Jalankan dekripsi ulang.");

  const url = URL.createObjectURL(entry.blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = entry.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

window.driveAdapter = {
  init,
  getAccount,
  setConnection,
  listFiles,
  encryptAndUpload,
  decrypt,
  downloadResult,
};
