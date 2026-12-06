// Integrasi Google Drive REST API v3 menggunakan chrome.identity (Manifest V3).

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";

export function getConfiguredClientId() {
  const manifest = chrome.runtime.getManifest();
  return manifest.oauth2?.client_id || "";
}

export function isOAuthConfigured() {
  const cid = getConfiguredClientId();
  return (
    Boolean(cid) &&
    !cid.startsWith("YOUR_") &&
    !cid.startsWith("GANTI_") &&
    cid.endsWith(".apps.googleusercontent.com")
  );
}

export function getAuthToken({ interactive = true } = {}) {
  if (!isOAuthConfigured()) {
    return Promise.reject(
      new Error(
        `OAuth Client ID belum diisi di manifest.json. Gunakan Extension ID "${chrome.runtime.id}" di Google Cloud Console.`
      )
    );
  }
  if (!chrome.identity?.getAuthToken) {
    return Promise.reject(
      new Error(
        'Permission "identity" belum aktif. Klik tombol Reload pada extension di chrome://extensions.'
      )
    );
  }

  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive }, (result) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      const token = typeof result === "string" ? result : result?.token;
      if (!token) {
        reject(new Error("Token autentikasi Google tidak diperoleh."));
        return;
      }
      resolve(token);
    });
  });
}

export function removeCachedToken(token) {
  return new Promise((resolve) => {
    if (!chrome.identity?.removeCachedAuthToken) {
      resolve();
      return;
    }
    chrome.identity.removeCachedAuthToken({ token }, () => resolve());
  });
}

export async function signOutDrive() {
  try {
    const token = await getAuthToken({ interactive: false });
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-type": "application/x-www-form-urlencoded" },
    }).catch(() => {});
    await removeCachedToken(token);
  } catch {
    // Abaikan bila memang belum login.
  }
}

async function authorizedFetch(url, options = {}, { interactive = true } = {}) {
  let token = await getAuthToken({ interactive });
  const makeReq = (t) =>
    fetch(url, {
      ...options,
      headers: {
        ...(options.headers || {}),
        Authorization: `Bearer ${t}`,
      },
    });

  let res = await makeReq(token);
  if (res.status === 401) {
    await removeCachedToken(token);
    token = await getAuthToken({ interactive });
    res = await makeReq(token);
  }
  return res;
}

async function parseDriveError(res) {
  try {
    const data = await res.json();
    if (data?.error?.message) return data.error.message;
  } catch {
    // Abaikan bila bukan JSON.
  }
  return `Google Drive API error (${res.status})`;
}

// Batas Google Drive untuk setiap entri appProperties adalah 124 byte UTF-8 (key + value).
function truncateUtf8(str, maxBytes) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const bytes = encoder.encode(str);
  if (bytes.length <= maxBytes) return str;
  return decoder.decode(bytes.slice(0, maxBytes)).replace(/\uFFFD$/, "");
}

function buildSafeAppProperties({ originalName, originalMime, plainSize }) {
  const props = {
    enc: "v1",
    mime: truncateUtf8(originalMime || "application/octet-stream", 110),
    plainSize: String(plainSize ?? 0),
  };
  if (originalName && new TextEncoder().encode(originalName).length <= 110) {
    props.origName = originalName;
  }
  return props;
}

export async function getDriveUser({ interactive = false } = {}) {
  const res = await authorizedFetch(
    `${DRIVE_API}/about?fields=user(displayName,emailAddress)`,
    {},
    { interactive }
  );
  if (!res.ok) throw new Error(await parseDriveError(res));
  const data = await res.json();
  return data.user;
}

export async function uploadEncryptedBlob(
  blob,
  { originalName, originalMime, plainSize, onProgress }
) {
  let token = await getAuthToken({ interactive: true });

  const metadata = {
    name: `${originalName}.enc`,
    mimeType: "application/octet-stream",
    appProperties: buildSafeAppProperties({ originalName, originalMime, plainSize }),
  };

  const initSession = (t) =>
    fetch(
      `${DRIVE_UPLOAD_API}/files?uploadType=resumable&fields=id,name,size,createdTime,webViewLink,appProperties`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${t}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": "application/octet-stream",
          "X-Upload-Content-Length": String(blob.size),
        },
        body: JSON.stringify(metadata),
      }
    );

  let initRes = await initSession(token);
  if (initRes.status === 401) {
    await removeCachedToken(token);
    token = await getAuthToken({ interactive: true });
    initRes = await initSession(token);
  }
  if (!initRes.ok) {
    throw new Error(await parseDriveError(initRes));
  }

  const uploadUrl = initRes.headers.get("Location");
  if (!uploadUrl) {
    throw new Error("Google Drive tidak mengembalikan URL sesi unggah (Location).");
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrl, true);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) {
        onProgress(e.loaded / e.total);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          reject(new Error("Respons Google Drive tidak dapat dibaca."));
        }
      } else {
        reject(new Error(`Gagal mengunggah ke Google Drive (HTTP ${xhr.status}).`));
      }
    };

    xhr.onerror = () => reject(new Error("Koneksi jaringan terputus saat mengunggah ke Drive."));
    xhr.send(blob);
  });
}

export async function listEncryptedFiles({ interactive = false } = {}) {
  const q = encodeURIComponent("trashed = false and appProperties has { key='enc' and value='v1' }");
  const fields = encodeURIComponent(
    "files(id,name,size,createdTime,webViewLink,appProperties)"
  );
  const url = `${DRIVE_API}/files?q=${q}&orderBy=createdTime desc&pageSize=100&fields=${fields}`;

  const res = await authorizedFetch(url, {}, { interactive });
  if (!res.ok) throw new Error(await parseDriveError(res));
  const data = await res.json();

  return (data.files || []).map((f) => ({
    id: f.id,
    driveName: f.name,
    name: f.appProperties?.origName || f.name.replace(/\.enc$/i, ""),
    mime: f.appProperties?.mime || "application/octet-stream",
    encryptedSize: Number(f.size || 0),
    plainSize: Number(f.appProperties?.plainSize || 0),
    createdAt: f.createdTime ? Date.parse(f.createdTime) : Date.now(),
    webViewLink: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`,
  }));
}

export async function downloadEncryptedBlob(fileId, { expectedSize = 0, onProgress } = {}) {
  const res = await authorizedFetch(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`,
    {},
    { interactive: true }
  );
  if (!res.ok) throw new Error(await parseDriveError(res));

  const total = Number(res.headers.get("Content-Length")) || expectedSize || 0;
  if (!res.body || !total) {
    const blob = await res.blob();
    onProgress?.(1);
    return blob;
  }

  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress?.(Math.min(1, loaded / total));
  }

  return new Blob(chunks, { type: "application/octet-stream" });
}

export async function deleteDriveFile(fileId) {
  const res = await authorizedFetch(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}`,
    { method: "DELETE" },
    { interactive: true }
  );
  if (!res.ok && res.status !== 204) {
    throw new Error(await parseDriveError(res));
  }
}
