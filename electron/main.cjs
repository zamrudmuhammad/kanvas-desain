const { app, BrowserWindow, shell } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");

let mainWindow = null;
let serverProc = null;

function isPortOpen(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(350);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close((err) => (err ? reject(err) : resolve(addr.port)));
    });
    srv.on("error", reject);
  });
}

function waitForHttp(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on("error", () => {
        if (Date.now() > deadline) {
          reject(new Error(`Server timeout waiting for ${url}`));
          return;
        }
        setTimeout(attempt, 120);
      });
      req.setTimeout(500, () => req.destroy());
    };
    attempt();
  });
}

function resolveServerBinary() {
  const exe = process.platform === "win32" ? "kanvas-server.exe" : "kanvas-server";
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, exe)]
    : [
        path.join(__dirname, "..", "target", "release", exe),
        path.join(__dirname, "..", "target", "debug", exe),
      ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

async function startBackend(port) {
  if (await isPortOpen(port)) return;
  const bin = resolveServerBinary();
  const env = { ...process.env, KANVAS_PORT: String(port) };
  if (bin) {
    serverProc = spawn(bin, ["--port", String(port)], { env, stdio: "inherit" });
  } else {
    serverProc = spawn(
      "cargo",
      ["run", "-p", "kanvas-server", "--", "--port", String(port)],
      { cwd: path.join(__dirname, ".."), env, stdio: "inherit" },
    );
  }
  await waitForHttp(`http://127.0.0.1:${port}/api/claude_status`);
}

function createWindow(url) {
  mainWindow = new BrowserWindow({
    title: "Kanvas Desain",
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 620,
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 18, y: 18 } }
      : {}),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (targetUrl.startsWith("http://") || targetUrl.startsWith("https://")) {
      shell.openExternal(targetUrl);
    }
    return { action: "deny" };
  });

  mainWindow.loadURL(url);
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

app.setName("Kanvas Desain");

app.whenReady().then(async () => {
  const viteUp = !app.isPackaged && (await isPortOpen(4005));
  if (viteUp) {
    await startBackend(4006);
    createWindow("http://localhost:4005");
    return;
  }

  const port = await findFreePort();
  await startBackend(port);
  createWindow(`http://127.0.0.1:${port}`);
});

app.on("will-quit", () => {
  if (serverProc && !serverProc.killed) {
    serverProc.kill();
    serverProc = null;
  }
});

app.on("window-all-closed", () => {
  app.quit();
});
