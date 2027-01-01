// Pencarian lagu, antrean, dan pemutar YouTube.
(() => {
  const $ = (id) => document.getElementById(id);
  const queue = loadQueue();
  let player = null;
  let playerReady = false;
  let current = null;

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
          if (current) player.loadVideoById(current.id);
        },
        onStateChange: (e) => {
          if (e.data === YT.PlayerState.PLAYING) applyVolume();
          if (e.data === YT.PlayerState.ENDED) playNext();
        },
        onError: () => {
          $("search-status").textContent =
            `"${current?.title}" tidak bisa diputar di luar YouTube. Coba versi lain.`;
          playNext();
        },
      },
    });
  };

  function play(song) {
    current = song;
    $("now-title").textContent = song.title;
    if (playerReady) player.loadVideoById(song.id);
  }

  function playNext() {
    const song = queue.shift();
    if (song) {
      play(song);
    } else {
      current = null;
      $("now-title").textContent = "Belum ada lagu";
      if (playerReady) player.stopVideo();
    }
    renderQueue();
  }

  function enqueue(song) {
    if (current) queue.push(song);
    else play(song);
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
    $("queue").replaceChildren(...queue.map((song, i) => songItem(
      song,
      button("▶", "Putar sekarang", () => { queue.splice(i, 1); play(song); renderQueue(); }),
      button("✕", "Hapus dari antrean", () => { queue.splice(i, 1); renderQueue(); }),
    )));
    $("queue-count").textContent = queue.length;
    $("queue-empty").hidden = queue.length > 0;
    localStorage.setItem("queue", JSON.stringify(queue));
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
  renderQueue();
})();
