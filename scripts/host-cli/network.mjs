import dns from "node:dns/promises";
import net from "node:net";
import os from "node:os";
import { execSync } from "node:child_process";

export function getLanIps() {
  const ips = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const info of list ?? []) {
      if (info.family === "IPv4" && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return ips.length > 0 ? ips : ["127.0.0.1"];
}

export async function getPublicIpv4() {
  const endpoints = [
    "https://api.ipify.org",
    "https://ipv4.icanhazip.com",
    "https://ifconfig.me/ip",
  ];
  for (const url of endpoints) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4000);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) {
        const ip = (await res.text()).trim();
        if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return ip;
      }
    } catch {
      // try next provider
    }
  }
  return null;
}

export async function resolveDomainIpv4(domain) {
  try {
    return await dns.resolve4(domain.trim());
  } catch {
    return [];
  }
}

export function checkPortAvailable(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    server.listen(Number(port), "0.0.0.0");
  });
}

export function detectLinuxUfw() {
  if (process.platform !== "linux") return { installed: false, active: false };
  try {
    const out = execSync("sudo -n ufw status 2>/dev/null || ufw status 2>/dev/null", {
      encoding: "utf8",
    });
    return { installed: true, active: /Status:\s*active/i.test(out) };
  } catch {
    return { installed: false, active: false };
  }
}

export function allowUfwHttpHttps() {
  try {
    execSync("sudo ufw allow 80/tcp && sudo ufw allow 443/tcp", { stdio: "inherit" });
    return true;
  } catch {
    return false;
  }
}
