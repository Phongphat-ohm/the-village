import test from "node:test";
import assert from "node:assert/strict";
import {
  buildComposeArgs,
  buildPostgresUrl,
  ensureRequiredSecrets,
  maskDatabaseUrl,
  parseEnvContent,
  rewriteLocalhostForDocker,
} from "./env.mjs";

test("buildComposeArgs includes --env-file .env.docker and exact overlays/profiles", () => {
  const httpLocal = buildComposeArgs({
    IMAGE_SOURCE: "prebuilt",
    DB_MODE: "local",
    PROXY_MODE: "http",
    AUTO_BACKUP_ENABLED: "true",
  });
  assert.ok(httpLocal.includes("--env-file"));
  assert.ok(httpLocal.includes(".env.docker"));
  assert.ok(!httpLocal.includes("deploy/docker-compose.build.yml"));
  assert.ok(httpLocal.includes("deploy/docker-compose.local-db.yml"));
  assert.ok(httpLocal.includes("deploy/docker-compose.http.yml"));
  assert.ok(httpLocal.includes("local-db"));
  assert.ok(httpLocal.includes("auto-backup"));

  const httpsExtNoBackup = buildComposeArgs({
    IMAGE_SOURCE: "build",
    DB_MODE: "external",
    PROXY_MODE: "https",
    AUTO_BACKUP_ENABLED: "false",
  });
  assert.ok(httpsExtNoBackup.includes("deploy/docker-compose.build.yml"));
  assert.ok(!httpsExtNoBackup.includes("deploy/docker-compose.local-db.yml"));
  assert.ok(httpsExtNoBackup.includes("https"));
  assert.ok(!httpsExtNoBackup.includes("auto-backup"));
});

test("ensureRequiredSecrets generates strong JWT and PDPA PII keys", () => {
  const cfg = ensureRequiredSecrets({ DB_MODE: "local" });
  assert.ok(cfg.JWT_SECRET.length >= 32);
  assert.ok(cfg.PII_ENCRYPTION_KEY.length >= 32);
  assert.ok(cfg.PII_HMAC_KEY.length >= 32);
  assert.ok(cfg.POSTGRES_PASSWORD.length >= 16);
  assert.notEqual(cfg.PII_ENCRYPTION_KEY, cfg.PII_HMAC_KEY);
});

test("maskDatabaseUrl and rewriteLocalhostForDocker handle credentials safely", () => {
  const url = buildPostgresUrl({
    host: "localhost",
    port: "5432",
    db: "the_village",
    user: "admin",
    password: "p@ss:word/123",
    sslmode: "require",
  });
  assert.ok(url.includes("p%40ss%3Aword%2F123"));
  const masked = maskDatabaseUrl(url);
  assert.ok(!masked.includes("p%40ss"));
  assert.ok(masked.includes("********"));

  const rw = rewriteLocalhostForDocker(url);
  assert.equal(rw.rewritten, true);
  assert.ok(rw.url.includes("host.docker.internal"));
});

test("parseEnvContent parses key=value and ignores comments", () => {
  const parsed = parseEnvContent("# comment\nJWT_SECRET=abcdef\nWEB_WRITE_ENABLED=false\n");
  assert.equal(parsed.JWT_SECRET, "abcdef");
  assert.equal(parsed.WEB_WRITE_ENABLED, "false");
});
