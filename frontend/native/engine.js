// Menjembatani server dengan mesin suara native (mic-engine.exe).
const { spawn, execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const run = require("node:util").promisify(execFile);

const SOURCE = path.join(__dirname, "MicEngine.cs");
const EXE = path.join(__dirname, "mic-engine.exe");
const CSC = path.join(process.env.WINDIR ?? "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");

let engine = null;
let building = null;

// Kompilasi kalau exe belum ada atau source lebih baru.
function build() {
  if (process.platform !== "win32") return Promise.reject(new Error("Mesin native hanya untuk Windows"));
  if (fs.existsSync(EXE) && fs.statSync(EXE).mtimeMs >= fs.statSync(SOURCE).mtimeMs) return Promise.resolve();
  building ??= run(CSC, ["-nologo", "-optimize+", "-platform:x64", `-out:${EXE}`, SOURCE])
    .catch((err) => { throw new Error("Kompilasi mesin native gagal: " + (err.stdout || err.message)); })
    .finally(() => { building = null; });
  return building;
}

async function devices() {
  await build();
  const { stdout } = await run(EXE, ["list"], { encoding: "utf8" });
  const data = JSON.parse(stdout);
  if (data.type === "error") throw new Error(data.message);
  return data;
}

// Mesin hidup selama halaman tersambung: tab ditutup, mic ikut mati.
async function stream(micId, outputId, res) {
  await build();
  if (res.destroyed) return;
  engine?.kill();
  const child = spawn(EXE, ["run", micId || "-", outputId || "-"], { windowsHide: true });
  engine = child;
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  readline.createInterface({ input: child.stdout }).on("line", (line) => res.write(`data: ${line}\n\n`));
  child.stdin.on("error", () => {});
  child.on("error", (err) => res.end(`data: ${JSON.stringify({ type: "error", message: err.message })}\n\n`));
  child.on("close", () => {
    if (engine === child) engine = null;
    res.end();
  });
  res.on("close", () => child.kill());
}

function set(values) {
  for (const name of ["gain", "monitor", "echo"]) {
    const value = Number(values?.[name]);
    if (Number.isFinite(value)) engine?.stdin.write(`${name} ${value}\n`);
  }
}

module.exports = { devices, stream, set };
