// Pencarian lagu, antrean, dan pemutar YouTube.
(() => {
  const $ = (id) => document.getElementById(id);
  // Lagu yang sudah lewat tetap ada di daftar. "pos" menunjuk lagu yang sedang
  // diputar; kalau sama dengan queue.length berarti tidak ada lagu yang diputar.
  const queue = loadQueue();
  let pos = Math.min(Math.max(Number(localStorage.getItem("queuePos")) || 0, 0), queue.length);
  let player = null;
  let playerReady = false;

  const musicVolume = $("music-volume");
  musicVolume.value = localStorage.getItem("musicVolume") ?? musicVolume.value;
  musicVolume.addEventListener("input", () => {
    localStorage.setItem("musicVolume", musicVolume.value);
    applyVolume();
  });

  function applyVolume() {
    if (!playerReady) return;
    player.unMute();
    player.setVolume(Number(musicVolume.value));
  }

  function loadQueue() {
    try {
      const saved = JSON.parse(localStorage.getItem("queue"));
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  }

  // Dipanggil otomatis oleh skrip IFrame API YouTube.
  window.onYouTubeIframeAPIReady = () => {
    player = new YT.Player("player", {
      playerVars: { rel: 0, playsinline: 1 },
      events: {
        onReady: () => {
          playerReady = true;
          applyVolume();
          // Setelah halaman dimuat ulang, siapkan lagu terakhir tanpa langsung memutar.
          if (queue[pos]) player.cueVideoById(queue[pos].id);
        },
        onStateChange: (e) => {
          if (e.data === YT.PlayerState.PLAYING) applyVolume();
          if (e.data === YT.PlayerState.ENDED) playNext();
        },
        onError: () => {
          $("search-status").textContent =
            `"${queue[pos]?.title}" tidak bisa diputar di luar YouTube. Coba versi lain.`;
          playNext();
        },
      },
    });
  };

  function showNowPlaying() {
    $("now-title").textContent = queue[pos]?.title ?? "Belum ada lagu";
  }

  // Putar lagu ke-i. i === queue.length berarti daftar sudah habis.
  function playAt(i) {
    pos = i;
    if (playerReady) {
      if (queue[pos]) player.loadVideoById(queue[pos].id);
      else player.stopVideo();
    }
    renderQueue();
  }

  function playNext() {
    playAt(Math.min(pos + 1, queue.length));
  }

  function enqueue(song) {
    const idle = pos >= queue.length;
    queue.push(song);
    if (idle) playAt(queue.length - 1);
    else renderQueue();
  }

  function removeAt(i) {
    queue.splice(i, 1);
    if (i === pos) return playAt(pos);
    if (i < pos) pos--;
    renderQueue();
  }

  function button(label, title, onClick) {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = label;
    el.title = title;
    el.setAttribute("aria-label", title);
    el.addEventListener("click", onClick);
    return el;
  }

  function songItem(song, ...actions) {
    const li = document.createElement("li");
    const img = document.createElement("img");
    img.src = `https://i.ytimg.com/vi/${encodeURIComponent(song.id)}/mqdefault.jpg`;
    img.alt = "";
    const info = document.createElement("div");
    info.className = "info";
    const title = document.createElement("span");
    title.textContent = song.title;
    const meta = document.createElement("small");
    meta.textContent = [song.channel, song.duration].filter(Boolean).join(" · ");
    info.append(title, meta);
    li.append(img, info, ...actions);
    return li;
  }

  function renderQueue() {
    const list = $("queue");
    list.replaceChildren(...queue.map((song, i) => {
      const li = songItem(
        song,
        button("▶", "Putar sekarang", () => playAt(i)),
        button("✕", "Hapus dari daftar", () => removeAt(i)),
      );
      if (i < pos) li.className = "played";
      if (i === pos) {
        li.className = "current";
        li.setAttribute("aria-current", "true");
        const badge = document.createElement("em");
        badge.textContent = "♪ Sedang diputar";
        li.querySelector(".info").prepend(badge);
      }
      return li;
    }));
    // Gulir daftar (bukan halaman) supaya lagu sekarang selalu terlihat.
    const active = list.querySelector(".current");
    if (active) list.scrollTop = active.offsetTop - list.clientHeight / 3;
    showNowPlaying();
    $("queue-count").textContent = queue.length;
    $("queue-empty").hidden = queue.length > 0;
    $("queue-clear").hidden = queue.length === 0;
    localStorage.setItem("queue", JSON.stringify(queue));
    localStorage.setItem("queuePos", pos);
  }

  function videoIdFromLink(text) {
    const match = text.match(
      /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:\S*&)?v=|shorts\/|embed\/|live\/))([\w-]{11})/,
    );
    return match?.[1] ?? null;
  }

  async function getJson(url) {
    const res = await fetch(url);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    return data;
  }

  $("search-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = $("query").value.trim();
    if (!text) return;
    const status = $("search-status");
    status.textContent = "Mencari…";
    try {
      const id = videoIdFromLink(text);
      if (id) {
        const song = await getJson(`/api/info?id=${id}`);
        enqueue(song);
        status.textContent = `Ditambahkan: ${song.title}`;
        $("query").value = "";
        return;
      }
      const mode = document.querySelector('input[name="mode"]:checked').value;
      const query = mode === "karaoke" ? `${text} karaoke` : text;
      const songs = await getJson(`/api/search?q=${encodeURIComponent(query)}`);
      $("results").replaceChildren(...songs.map((song) => songItem(
        song,
        button("＋", "Tambahkan ke antrean", () => {
          enqueue(song);
          status.textContent = `Ditambahkan: ${song.title}`;
        }),
      )));
      status.textContent = songs.length ? "" : "Tidak ada hasil.";
    } catch (err) {
      status.textContent = `Gagal mencari: ${err.message}`;
    }
  });

  $("next").addEventListener("click", playNext);
  $("queue-clear").addEventListener("click", () => {
    if (!confirm("Hapus semua lagu di daftar?")) return;
    queue.length = 0;
    playAt(0);
  });
  renderQueue();
})();
