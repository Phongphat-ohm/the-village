#!/usr/bin/env node
import * as p from "@clack/prompts";
import fs from "node:fs";

import { ENV_FILE } from "./host-cli/env.mjs";
import { runSystemPreflight } from "./host-cli/docker.mjs";
import { runSetupWizard } from "./host-cli/wizard.mjs";
import { runOperationsMenu } from "./host-cli/operations.mjs";

async function main() {
  p.intro("The Village — One-Stop Self-Hosting Manager (pnpm host)");

  const ready = await runSystemPreflight();
  if (!ready) {
    p.outro("กรุณาแก้ไขปัญหาเบื้องต้นแล้วรัน pnpm host ใหม่อีกครั้ง");
    process.exit(1);
  }

  if (!fs.existsSync(ENV_FILE)) {
    p.log.info("ยังไม่พบไฟล์ .env.docker — กำลังเริ่มตัวช่วยตั้งค่าครั้งแรก (Day-1 Setup Wizard)");
    await runSetupWizard();
  }

  await runOperationsMenu();
  p.outro("เสร็จสิ้นการทำงาน");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
