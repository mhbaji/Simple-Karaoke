// Pilihan mikrofon, suara mic ke speaker (dengan gema), dan grafik gelombang.
(() => {
  const $ = (id) => document.getElementById(id);
  const select = $("mic-select");
  const toggle = $("mic-toggle");
  const canvas = $("wave");
  const g = canvas.getContext("2d");

  let ctx, stream, source, input, analyser, monitor, echoSend;
  let events = null; // sambungan ke mesin native
  const isNative = () => document.querySelector('input[name="engine"]:checked').value === "native";
  const micKey = () => (isNative() ? "nativeMic" : "mic");
  let samples;
  let starting = false;
  let frame = 0;

  // Rangkaian audio: mic -> volume -> analyser (grafik)
  //                              \-> monitor -> speaker (suara asli + gema)
  function buildGraph() {
    ctx = new AudioContext({ latencyHint: 0 });
    input = ctx.createGain();
    analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    samples = new Float32Array(analyser.fftSize);
    monitor = ctx.createGain();

    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.18;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.35;
    echoSend = ctx.createGain();

    input.connect(analyser);
    input.connect(monitor);
    monitor.connect(ctx.destination);
    monitor.connect(echoSend).connect(delay).connect(feedback).connect(delay);
    delay.connect(ctx.destination);
    applyControls();
  }

  function controls() {
    return {
      gain: $("volume").value / 100,
      monitor: $("monitor").checked ? 1 : 0,
      echo: $("echo").value / 100,
    };
  }

  function applyControls() {
    if (events) {
      fetch("/api/native/set", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(controls()),
      }).catch(() => {});
    }
    if (!ctx) return;
    input.gain.value = $("volume").value / 100;
    monitor.gain.value = $("monitor").checked ? 1 : 0;
    echoSend.gain.value = ($("echo").value / 100) * 0.8;
  }

  async function start(deviceId) {
    if (starting) return;
    starting = true;
    try {
      stop();
      // Filter bawaan browser dimatikan karena merusak suara nyanyian.
      const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, latency: 0 };
      if (deviceId) audio.deviceId = { exact: deviceId };
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio });
      } catch (err) {
        // Mic yang tersimpan sudah dicabut: pakai mic default.
        if (!deviceId || !["OverconstrainedError", "NotFoundError"].includes(err.name)) throw err;
        delete audio.deviceId;
        stream = await navigator.mediaDevices.getUserMedia({ audio });
      }
      if (!ctx) buildGraph();
      await ctx.resume();
      source = ctx.createMediaStreamSource(stream);
      source.connect(input);

      const track = stream.getAudioTracks()[0];
      track.addEventListener("ended", () => {
        stop();
        $("status").textContent = "Mikrofon terputus. Pilih mic lain lalu aktifkan lagi.";
        listDevices();
      });
      await listDevices(track.getSettings().deviceId);
      localStorage.setItem("mic", select.value);
      toggle.textContent = "Matikan mic";
      showLatency(track);
      $("status").textContent = "";
      draw();
    } catch (err) {
      stop();
      $("status").textContent =
        err.name === "NotAllowedError" ? "Izin mikrofon ditolak. Izinkan mic lewat ikon di address bar." :
        err.name === "NotFoundError" ? "Tidak ada mikrofon yang terhubung." :
        `Mikrofon gagal diaktifkan: ${err.message}`;
    } finally {
      starting = false;
    }
  }

  function startNative(deviceId) {
    stop();
    $("status").textContent = "Menyiapkan mesin native…";
    events = new EventSource("/api/native/stream?mic=" + encodeURIComponent(deviceId ?? ""));
    toggle.textContent = "Matikan mic";
    events.onmessage = (e) => {
      const data = JSON.parse(e.data);
      if (data.type === "wave") return paint(data.samples, data.level);
      if (data.type === "info") {
        $("status").textContent = "";
        $("latency").textContent =
          `Native: jeda sekitar ${data.latencyMs} ms (perkiraan) · output: ${data.output}`;
        $("latency").hidden = false;
        applyControls();
        return;
      }
      stop();
      $("status").textContent = `Mesin native gagal: ${data.message}`;
      // Daftar mic mungkin sudah berubah (misalnya mic tercabut).
      listNativeDevices().catch(() => {});
    };
    events.onerror = () => {
      stop();
      $("status").textContent = "Sambungan ke mesin native terputus. Pastikan server masih jalan.";
    };
  }

  async function listNativeDevices() {
    const res = await fetch("/api/native/devices");
    const mics = await res.json();
    if (!res.ok) throw new Error(mics.error);
    const saved = select.value || localStorage.getItem("nativeMic");
    select.replaceChildren(...mics.map((d) => new Option(d.name, d.id)));
    if (mics.some((d) => d.id === saved)) select.value = saved;
    select.disabled = !mics.length;
  }

  async function switchEngine() {
    stop();
    localStorage.setItem("engine", isNative() ? "native" : "browser");
    select.disabled = true;
    select.replaceChildren(new Option("Mikrofon belum diaktifkan"));
    $("status").textContent = "";
    if (!isNative()) return;
    $("status").textContent = "Menyiapkan mesin native…";
    try {
      await listNativeDevices();
      $("status").textContent = "";
    } catch (err) {
      $("status").textContent = `Mesin native tidak tersedia: ${err.message}`;
    }
  }

  function stop() {
    events?.close();
    events = null;
    cancelAnimationFrame(frame);
    source?.disconnect();
    source = null;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    toggle.textContent = "Aktifkan mic";
    $("level").style.width = "0";
    $("latency").hidden = true;
    drawIdle();
  }

  // Perkiraan jeda mic -> speaker menurut browser (jeda Bluetooth sering tidak terhitung penuh).
  function showLatency(track) {
    const seconds = (track.getSettings().latency || 0) + (ctx.baseLatency || 0) + (ctx.outputLatency || 0);
    $("latency").textContent = `Perkiraan jeda suara: ${Math.round(seconds * 1000)} ms`;
    $("latency").hidden = seconds <= 0;
  }

  async function listDevices(activeId) {
    const mics = (await navigator.mediaDevices.enumerateDevices())
      .filter((d) => d.kind === "audioinput" && d.deviceId);
    if (!mics.length) return;
    const wanted = activeId ?? select.value;
    select.replaceChildren(...mics.map((d, i) => new Option(d.label || `Mikrofon ${i + 1}`, d.deviceId)));
    if (mics.some((d) => d.deviceId === wanted)) select.value = wanted;
    select.disabled = false;
  }

  function fitCanvas() {
    const scale = window.devicePixelRatio || 1;
    const width = Math.round(canvas.clientWidth * scale);
    const height = Math.round(canvas.clientHeight * scale);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
  }

  function drawIdle() {
    fitCanvas();
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = "#3a3465";
    g.fillRect(0, canvas.height / 2, canvas.width, 2);
  }

  function draw() {
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const s of samples) sum += s * s;
    paint(samples, Math.sqrt(sum / samples.length));
    frame = requestAnimationFrame(draw);
  }

  // Menggambar gelombang dan indikator level, dipakai kedua mesin.
  function paint(data, rms) {
    fitCanvas();
    const { width, height } = canvas;
    const gradient = g.createLinearGradient(0, 0, width, 0);
    gradient.addColorStop(0, "#7c5cff");
    gradient.addColorStop(1, "#ff4d8d");
    g.clearRect(0, 0, width, height);
    g.strokeStyle = gradient;
    g.lineWidth = 2 * (window.devicePixelRatio || 1);
    g.beginPath();
    data.forEach((s, i) => {
      const x = (i / Math.max(1, data.length - 1)) * width;
      const y = height / 2 - Math.max(-1, Math.min(1, s * 1.5)) * (height / 2);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    });
    g.stroke();
    $("level").style.width = `${Math.min(1, rms * 4) * 100}%`;
  }

  toggle.addEventListener("click", () => {
    if (stream || events) stop();
    else if (isNative()) startNative(select.value);
    else start(localStorage.getItem("mic"));
  });
  select.addEventListener("change", () => {
    localStorage.setItem(micKey(), select.value);
    if (events) startNative(select.value);
    else if (stream) start(select.value);
  });
  for (const radio of document.querySelectorAll('input[name="engine"]')) {
    radio.addEventListener("change", switchEngine);
  }
  for (const id of ["monitor", "volume", "echo"]) $(id).addEventListener("input", applyControls);
  window.addEventListener("resize", () => { if (!stream) drawIdle(); });
  navigator.mediaDevices?.addEventListener("devicechange", () => {
    if (select.disabled) return;
    if (isNative()) listNativeDevices().catch(() => {});
    else listDevices();
  });
  drawIdle();
  if (localStorage.getItem("engine") === "native") {
    document.querySelector('input[name="engine"][value="native"]').checked = true;
    switchEngine();
  }
})();
