import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const host = "127.0.0.1";
const port = process.env.TOCCATA_EDITOR_PORT ?? "5173";
const url = `http://${host}:${port}`;
const cwd = process.cwd();

const server = spawn("npm", ["run", "dev", "--", "--host", host, "--port", port], {
  cwd,
  stdio: ["ignore", "pipe", "pipe"],
  shell: true,
  windowsHide: true,
});

let opened = false;

function browserCandidates() {
  const local = process.env.LOCALAPPDATA ?? "";
  const programFiles = process.env.PROGRAMFILES ?? "C:\\Program Files";
  const programFilesX86 = process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)";
  return [
    path.join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(local, "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(local, "Google", "Chrome", "Application", "chrome.exe"),
  ];
}

function openWindow() {
  if (opened) return;
  opened = true;
  const browser = browserCandidates().find((candidate) => fs.existsSync(candidate));
  if (!browser) {
    console.log(`Toccata editor is ready: ${url}`);
    return;
  }
  const app = spawn(browser, [`--app=${url}`, "--new-window"], {
    detached: true,
    stdio: "ignore",
    windowsHide: false,
  });
  app.unref();
}

server.stdout.on("data", (chunk) => {
  const text = chunk.toString();
  process.stdout.write(text);
  if (text.includes("Local:") || text.includes(url)) {
    setTimeout(openWindow, 250);
  }
});

server.stderr.on("data", (chunk) => {
  process.stderr.write(chunk);
});

server.on("exit", (code) => {
  if (!opened) {
    console.error(`Vite exited before the window opened. Exit code: ${code}`);
  }
});

process.on("SIGINT", () => {
  server.kill();
  process.exit(0);
});
