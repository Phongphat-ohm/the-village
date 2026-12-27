import crypto from "node:crypto";
import fs from "node:fs";

export const ENV_FILE = ".env.docker";

export const REQUIRED_FILES = [
  "Dockerfile",
  "Dockerfile.web",
  "docker-compose.yml",
  "deploy/docker-compose.build.yml",
  "deploy/docker-compose.http.yml",
  "deploy/docker-compose.local-db.yml",
  "deploy/nginx/default.conf",
  "deploy/caddy/Caddyfile.template",
  "deploy/scripts/auto-backup.sh",
];

export function randomSecret(len = 48) {
  return crypto
    .randomBytes(Math.ceil(len * 1.5))
    .toString("base64url")
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, len);
}

export function parseEnvContent(content) {
  const map = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const idx = line.indexOf("=");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    map[key] = val;
  }
  return map;
}

export function readEnvDocker(filePath = ENV_FILE) {
  if (!fs.existsSync(filePath)) return {};
  return parseEnvContent(fs.readFileSync(filePath, "utf8"));
}

export function ensureRequiredSecrets(config) {
  const next = { ...config };
  if (!next.JWT_SECRET || next.JWT_SECRET.length < 32) {
    next.JWT_SECRET = randomSecret(48);
  }
  if (!next.PII_ENCRYPTION_KEY || next.PII_ENCRYPTION_KEY.length < 32) {
    next.PII_ENCRYPTION_KEY = randomSecret(48);
  }
  if (!next.PII_HMAC_KEY || next.PII_HMAC_KEY.length < 32) {
    next.PII_HMAC_KEY = randomSecret(48);
  }
  if ((next.DB_MODE || "local") === "local") {
    const pgUser = next.POSTGRES_USER || "village";
    const pgDb = next.POSTGRES_DB || "the_village";
    if (!next.POSTGRES_PASSWORD && next.DATABASE_URL) {
      try {
        const parsed = new URL(next.DATABASE_URL);
        if (parsed.password) {
          next.POSTGRES_PASSWORD = decodeURIComponent(parsed.password);
        }
      } catch {
        // ignore unparseable URL
      }
    }
    if (!next.POSTGRES_PASSWORD) {
      next.POSTGRES_PASSWORD = randomSecret(24);
    }
    next.POSTGRES_USER = pgUser;
    next.POSTGRES_DB = pgDb;
    next.DATABASE_URL = `postgres://${pgUser}:${next.POSTGRES_PASSWORD}@postgres:5432/${pgDb}`;
  }
  // Keep PUBLIC_BASE_URL synchronized with PUBLIC_URL / DOMAIN_NAME for Water Scan HTTPS detection
  if (!next.PUBLIC_BASE_URL) {
    if (next.PUBLIC_URL && /^https:\/\//i.test(next.PUBLIC_URL.trim())) {
      next.PUBLIC_BASE_URL = next.PUBLIC_URL.trim().replace(/\/+$/, "");
    } else if (next.DOMAIN_NAME && next.DOMAIN_NAME.trim()) {
      const d = next.DOMAIN_NAME.trim().replace(/\/+$/, "");
      next.PUBLIC_BASE_URL = /^https?:\/\//i.test(d) ? d : `https://${d}`;
    }
  }
  return next;
}

export function serializeEnv(config) {
  const orderedKeys = [
    "IMAGE_SOURCE",
    "API_IMAGE",
    "WEB_IMAGE",
    "DB_MODE",
    "PROXY_MODE",
    "HOST_PORT",
    "DOMAIN_NAME",
    "PUBLIC_URL",
    "CLOUDFLARE_TUNNEL_TOKEN",
    "POSTGRES_USER",
    "POSTGRES_PASSWORD",
    "POSTGRES_DB",
    "DATABASE_URL",
    "JWT_SECRET",
    "PII_ENCRYPTION_KEY",
    "PII_HMAC_KEY",
    "BOOTSTRAP_TOKEN",
    "CORS_ORIGINS",
    "BIND_ADDR",
    "RUN_MIGRATIONS",
    "WEB_WRITE_ENABLED",
    "PUBLIC_BASE_URL",
    "LOG_FORMAT",
    "RUST_LOG",
    "AUTO_BACKUP_ENABLED",
    "BACKUP_CRON",
    "BACKUP_RETENTION_DAYS",
  ];
  const seen = new Set();
  const lines = [];
  for (const key of orderedKeys) {
    if (config[key] !== undefined && config[key] !== "") {
      lines.push(`${key}=${config[key]}`);
      seen.add(key);
    }
  }
  for (const [k, v] of Object.entries(config)) {
    if (!seen.has(k) && v !== undefined && v !== "") {
      lines.push(`${k}=${v}`);
    }
  }
  return lines.join("\n") + "\n";
}

export function writeEnvDocker(config, filePath = ENV_FILE) {
  const safeConfig = ensureRequiredSecrets(config);
  fs.writeFileSync(filePath, serializeEnv(safeConfig), { mode: 0o600 });
  return safeConfig;
}

/**
 * Extracts and cleans a Cloudflare Tunnel token even if the user pasted the
 * full `docker run ... --token eyJ...` or `cloudflared service install eyJ...` command.
 */
export function normalizeCloudflareTunnelToken(raw) {
  if (!raw) return "";
  let s = String(raw).trim();
  // Match `--token <value>` or `--token=<value>`
  const flagMatch = s.match(/--token(?:=|\s+)(['"]?)([^\s'"]+)\1/);
  if (flagMatch && flagMatch[2]) {
    s = flagMatch[2];
  } else if (/\s/.test(s)) {
    // Fallback: pick a whitespace-separated token that looks like base64 JSON (`eyJ...`)
    const parts = s.split(/\s+/).map((p) => p.replace(/^['"]|['"]$/g, ""));
    const ey = parts.find((p) => p.startsWith("eyJ") && p.length > 40);
    if (ey) s = ey;
  }
  return s.replace(/^['"]|['"]$/g, "").trim();
}

/**
 * Validates that a Cloudflare Tunnel token decodes to `{ a, t, s }` JSON
 * (rejecting UUIDs / Replica IDs / truncated strings before starting Docker).
 */
export function validateCloudflareTunnelToken(raw) {
  const token = normalizeCloudflareTunnelToken(raw);
  if (!token) {
    return "กรุณาระบุ CLOUDFLARE_TUNNEL_TOKEN";
  }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) {
    return "ค่านี้คือ UUID / Replica ID ไม่ใช่ Tunnel Token — กรุณาคัดลอกสตริงยาวๆ หลัง --token (ขึ้นต้นด้วย eyJ...)";
  }
  try {
    const normalizedB64 = token.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = Buffer.from(normalizedB64, "base64").toString("utf8");
    const parsed = JSON.parse(decoded);
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.a === "string" &&
      typeof parsed.t === "string" &&
      typeof parsed.s === "string" &&
      parsed.a.length > 0 &&
      parsed.t.length > 0 &&
      parsed.s.length > 0
    ) {
      return undefined;
    }
  } catch {
    // fall through to error message
  }
  return "Tunnel Token ไม่ถูกต้อง — กรุณาคัดลอกเฉพาะข้อความหลัง --token (ขึ้นต้นด้วย eyJ...) จาก Cloudflare Zero Trust → Tunnels → Configure → Docker";
}

export function maskDatabaseUrl(url) {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    if (parsed.password) {
      parsed.password = "********";
    }
    return parsed.toString();
  } catch {
    return url.replace(/:([^:@/]+)@/, ":********@");
  }
}

export function rewriteLocalhostForDocker(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]") {
      parsed.hostname = "host.docker.internal";
      return { url: parsed.toString(), rewritten: true };
    }
    return { url, rewritten: false };
  } catch {
    return { url, rewritten: false };
  }
}

export function buildPostgresUrl({ host, port = "5432", db, user, password, sslmode = "prefer" }) {
  const encUser = encodeURIComponent(user);
  const encPass = encodeURIComponent(password);
  const encDb = encodeURIComponent(db);
  const suffix = sslmode ? `?sslmode=${encodeURIComponent(sslmode)}` : "";
  return `postgres://${encUser}:${encPass}@${host}:${port}/${encDb}${suffix}`;
}

export function buildComposeArgs(env, envFile = ENV_FILE) {
  const args = ["--env-file", envFile, "-f", "docker-compose.yml"];
  const profiles = [];

  if ((env.IMAGE_SOURCE || "prebuilt") === "build") {
    args.push("-f", "deploy/docker-compose.build.yml");
  }
  if ((env.DB_MODE || "local") === "local") {
    args.push("-f", "deploy/docker-compose.local-db.yml");
    profiles.push("local-db");
  }
  const proxy = env.PROXY_MODE || "http";
  if (proxy === "http") {
    args.push("-f", "deploy/docker-compose.http.yml");
  } else if (proxy === "https") {
    profiles.push("https");
  } else if (proxy === "tunnel") {
    profiles.push("tunnel");
  }

  if (env.AUTO_BACKUP_ENABLED !== "false") {
    profiles.push("auto-backup");
  }

  for (const prof of profiles) {
    args.push("--profile", prof);
  }
  return args;
}

export function renderCaddyfile(domainName) {
  const tpl = fs.readFileSync("deploy/caddy/Caddyfile.template", "utf8");
  fs.writeFileSync(
    "deploy/caddy/Caddyfile",
    tpl.replace(/\{\$DOMAIN_NAME\}/g, domainName.trim()),
    "utf8"
  );
}

export function getHealthCheckUrl(env) {
  const proxy = env.PROXY_MODE || "http";
  if (proxy === "https" && env.DOMAIN_NAME) {
    return `https://${env.DOMAIN_NAME}/health`;
  }
  if (proxy === "tunnel" && env.PUBLIC_URL) {
    return `${env.PUBLIC_URL.replace(/\/$/, "")}/health`;
  }
  const port = env.HOST_PORT || "8080";
  return `http://127.0.0.1:${port}/health`;
}

export function getLocalBaseUrl(env) {
  const proxy = env.PROXY_MODE || "http";
  if (proxy === "https" && env.DOMAIN_NAME) {
    return `https://${env.DOMAIN_NAME}`;
  }
  if (proxy === "tunnel" && env.PUBLIC_URL) {
    return env.PUBLIC_URL.replace(/\/$/, "");
  }
  const port = env.HOST_PORT || "8080";
  return `http://127.0.0.1:${port}`;
}
