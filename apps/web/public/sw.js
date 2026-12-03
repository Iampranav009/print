const CACHE = "printbuddy-pages-v3";
const STATIC = "printbuddy-static-v4";
const SHARE_DB = "printbuddy-share-target";
const SHARE_STORE = "pending";
const SHARE_KEY = "latest";
const MAX_SHARED_BYTES = 50 * 1024 * 1024;

// PDFs and any image; HEIC from iPhones can arrive with an empty type, so check the name too.
function isPrintableShare(file) {
  return file.type === "application/pdf" || file.type.startsWith("image/") || /\.(pdf|heic|heif)$/i.test(file.name);
}

function openShareDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(SHARE_DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SHARE_STORE)) {
        db.createObjectStore(SHARE_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveSharedFiles(payload) {
  const db = await openShareDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(SHARE_STORE, "readwrite");
    tx.objectStore(SHARE_STORE).put(payload, SHARE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

const PRIVATE_PREFIXES = ["/app", "/vendor", "/dashboard", "/j", "/kiosk", "/auth"];

function isPrivateOrUncacheableRequest(url, request) {
  if (url.origin !== self.location.origin) return true;
  if (url.pathname.startsWith("/api/")) return true;
  if (url.searchParams.has("_rsc")) return true;
  if (PRIVATE_PREFIXES.some((prefix) => url.pathname === prefix || url.pathname.startsWith(prefix + "/"))) {
    return true;
  }
  if (request.headers.get("authorization")) return true;
  return false;
}

function isCacheableResponse(res) {
  if (!res || !res.ok || res.redirected || res.type !== "basic") return false;
  const cc = (res.headers.get("cache-control") || "").toLowerCase();
  if (cc.includes("no-store") || cc.includes("private")) return false;
  return true;
}

self.addEventListener("install", (e) => {
  e.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE && k !== STATIC)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const { request } = e;
  const url = new URL(request.url);

  if (request.method === "POST" && url.origin === self.location.origin && url.pathname === "/share-target") {
    e.respondWith(
      (async () => {
        try {
          const formData = await request.formData();
          const files = formData
            .getAll("files")
            .filter((value) => value instanceof File && value.size > 0);
          const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
          const valid =
            files.length > 0 &&
            totalBytes <= MAX_SHARED_BYTES &&
            files.every(isPrintableShare);

          if (!valid) {
            return Response.redirect(new URL("/app/print?shared_error=1", self.location.origin), 303);
          }

          await saveSharedFiles({
            files,
            title: String(formData.get("title") || ""),
            text: String(formData.get("text") || ""),
            receivedAt: Date.now(),
          });

          return Response.redirect(new URL("/app/print?shared=1", self.location.origin), 303);
        } catch {
          return Response.redirect(new URL("/app/print?shared_error=1", self.location.origin), 303);
        }
      })()
    );
    return;
  }

  if (request.method !== "GET") return;
  if (isPrivateOrUncacheableRequest(url, request)) return;

  // Only content-hashed files are safe to cache forever. Dev chunks keep one URL while their
  // contents change, so cache-first would serve stale scripts after every edit.
  if (url.pathname.includes("/_next/static/") && /\/[^/?]*[0-9a-f]{8,}[^/?]*(\?|$)/i.test(url.pathname + url.search)) {
    e.respondWith(
      caches.open(STATIC).then((cache) =>
        cache.match(request).then(
          (hit) =>
            hit ||
            fetch(request).then((res) => {
              if (isCacheableResponse(res)) {
                cache.put(request, res.clone());
              }
              return res;
            })
        )
      )
    );
    return;
  }

  // Public pages and assets: network-first, cache as fallback only when cacheable
  e.respondWith(
    fetch(request)
      .then((res) => {
        if (isCacheableResponse(res)) {
          const clone = res.clone();
          caches.open(CACHE).then((c) => c.put(request, clone));
        }
        return res;
      })
      .catch(() => caches.match(request))
  );
});
