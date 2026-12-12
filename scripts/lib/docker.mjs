// Shared Docker check for scripts that call the Supabase CLI.
// The Supabase CLI runs the `docker` command, so it must be found and the engine must answer.
// Node built-ins only: this runs before dependencies are installed.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

function dockerInfo() {
  return spawnSync("docker", ["info", "--format", "{{.ServerVersion}}"], { encoding: "utf8", timeout: 30000 });
}

// Docker Desktop's standard install folders. Used only when `docker` is not on
// PATH, which happens on Windows until the terminal (or machine) is restarted.
const dockerDesktopBins = {
  win32: [path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Docker", "Docker", "resources", "bin")],
  darwin: ["/Applications/Docker.app/Contents/Resources/bin", path.join(os.homedir(), ".docker", "bin")],
};

/**
 * Makes sure Docker is installed and running. Adds Docker Desktop's folder to
 * PATH for child processes when needed. Returns an error message, or null when Docker is ready.
 */
export function ensureDocker({ log = console.log } = {}) {
  let docker = dockerInfo();
  if (docker.error?.code === "ENOENT") {
    const exe = process.platform === "win32" ? "docker.exe" : "docker";
    const dir = (dockerDesktopBins[process.platform] ?? []).find((d) => existsSync(path.join(d, exe)));
    if (dir) {
      process.env.PATH = `${dir}${path.delimiter}${process.env.PATH}`;
      log(`\`docker\` was not on PATH. Using Docker Desktop's copy in ${dir}`);
      docker = dockerInfo();
    }
  }
  if (docker.error?.code === "ENOENT") {
    return [
      "Docker is not installed (the `docker` command was not found).",
      "Local Supabase runs in Docker. Install Docker Desktop, start it, then try again.",
      "Install: https://docs.docker.com/get-docker/",
    ].join("\n       ");
  }
  if (docker.error || docker.status !== 0) {
    return [
      "Docker is installed but not running.",
      "Start Docker Desktop (or your Docker engine), wait until it says it is running,",
      "then try again.",
    ].join("\n       ");
  }
  log(`Docker is running (engine ${docker.stdout.trim()}).`);
  return null;
}
