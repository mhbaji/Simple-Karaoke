// Server lokal Simple Karaoke: menyajikan halaman dan mencari lagu di YouTube.
// Tanpa dependensi, cukup Node.js 18 atau lebih baru.
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const native = require("./native/engine");

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

// Mengumpulkan semua "videoRenderer" dari data hasil pencarian YouTube.
function collectVideos(node, out) {
  if (!node || typeof node !== "object") return out;
  const v = node.videoRenderer;
  if (v?.videoId && v.lengthText) {
    out.push({
      id: v.videoId,
      title: v.title?.runs?.map((r) => r.text).join("") ?? "Tanpa judul",
      channel: v.ownerText?.runs?.[0]?.text ?? "",
      duration: v.lengthText.simpleText ?? "",
    });
  }
  for (const child of Object.values(node)) collectVideos(child, out);
  return out;
}

async function searchYouTube(query) {
  const url = "https://www.youtube.com/results?hl=id&search_query=" + encodeURIComponent(query);
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Safari/537.36",
      "Accept-Language": "id,en;q=0.8",
      Cookie: "SOCS=CAI", // lewati halaman persetujuan cookie
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error("YouTube menjawab " + res.status);
  const match = (await res.text()).match(/var ytInitialData = (\{.*?\});<\/script>/s);
  if (!match) throw new Error("Format halaman YouTube tidak dikenali");
  return collectVideos(JSON.parse(match[1]), []).slice(0, 20);
}

// Judul video untuk lagu yang ditambahkan lewat tempel link.
async function videoInfo(id) {
  const url = "https://www.youtube.com/oembed?format=json&url=" +
    encodeURIComponent("https://www.youtube.com/watch?v=" + id);
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error("Video tidak ditemukan atau tidak bisa diputar di luar YouTube");
  const data = await res.json();
  return { id, title: data.title, channel: data.author_name, duration: "" };
}

async function serveStatic(pathname, res) {
  const file = path.join(PUBLIC_DIR, pathname === "/" ? "index.html" : pathname);
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return sendJson(res, 403, { error: "Ditolak" });
  try {
    const body = await fs.readFile(file);
    res.writeHead(200, {
      "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    res.end(body);
  } catch {
    sendJson(res, 404, { error: "Tidak ditemukan" });
  }
}

// Endpoint mikrofon hanya boleh dipakai oleh halaman aplikasi ini sendiri,
// bukan oleh situs lain yang kebetulan sedang terbuka di browser.
function isOwnPage(req) {
  const site = req.headers["sec-fetch-site"];
  return /^(localhost|127\.0\.0\.1):\d+$/.test(req.headers.host ?? "") &&
    (!site || site === "same-origin") &&
    (req.method !== "POST" || req.headers["content-type"] === "application/json");
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname.startsWith("/api/native/")) {
      if (!isOwnPage(req)) return sendJson(res, 403, { error: "Ditolak" });
      if (url.pathname === "/api/native/devices") return sendJson(res, 200, await native.devices());
      if (url.pathname === "/api/native/stream") return await native.stream(url.searchParams.get("mic"), url.searchParams.get("output"), res);
      if (url.pathname === "/api/native/set" && req.method === "POST") {
        let body = "";
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 1000) return sendJson(res, 413, { error: "Terlalu besar" });
        }
        native.set(JSON.parse(body));
        return sendJson(res, 200, {});
      }
      return sendJson(res, 404, { error: "Tidak ditemukan" });
    }
    if (url.pathname === "/api/search") {
      const q = url.searchParams.get("q")?.trim();
      if (!q) return sendJson(res, 400, { error: "Kata kunci kosong" });
      return sendJson(res, 200, await searchYouTube(q));
    }
    if (url.pathname === "/api/info") {
      const id = url.searchParams.get("id") ?? "";
      if (!/^[\w-]{11}$/.test(id)) return sendJson(res, 400, { error: "ID video tidak valid" });
      return sendJson(res, 200, await videoInfo(id));
    }
    await serveStatic(url.pathname, res);
  } catch (err) {
    sendJson(res, 502, { error: err.message });
  }
});

server.on("error", (err) => {
  console.error(err.code === "EADDRINUSE"
    ? `Port ${PORT} sedang dipakai. Tutup aplikasi lain atau jalankan dengan PORT berbeda.`
    : err.message);
  process.exit(1);
});

// Hanya bisa diakses dari PC ini.
server.listen(PORT, "127.0.0.1", () => {
  console.log(`Simple Karaoke jalan di http://localhost:${PORT}`);
});
