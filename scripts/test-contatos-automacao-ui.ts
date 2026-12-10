import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { buildSync } from "esbuild";
import express from "express";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "teste-contatos-"));
process.env.BACKUP_DIR = path.join(process.env.DATA_DIR, "backups");
const { execute, initDatabase } = await import("../server/db.js");
const { rotasAutomacao } = await import("../server/automacao.js");
initDatabase();
execute("INSERT INTO usuarios(id,nome,perfil) VALUES('vendedor-ui','Vendedor do teste','vendedor')");
const script = buildSync({
  stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { AutomacaoView } from './src/components/AutomacaoView';
    createRoot(document.querySelector('main')).render(<AutomacaoView />);
  ` },
  bundle: true, write: false, platform:"browser",
}).outputFiles[0].text;
const app = express();
app.use(express.json());
app.use("/api/automacao", rotasAutomacao());
app.get("/", (_req,res) => res.send('<main></main><script src="/app.js"></script>'));
app.get("/app.js", (_req,res) => res.type("js").send(script));
const http = app.listen(0, "127.0.0.1");
await new Promise<void>(resolve => http.once("listening",resolve));
try {
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_BIN || "C:/Program Files/Google/Chrome/Application/chrome.exe"});
  try {
    const page = await browser.newPage();
    const url = "http://127.0.0.1:" + (http.address() as AddressInfo).port;
    await page.goto(url);
    page.on("dialog", d => d.accept());
    const chat = page.getByLabel("Chat do Telegram de Vendedor do teste");
    // Todos os usuários ativos aparecem; o chat só existe depois do convite e não é editável.
    await page.getByText("Vendedor do teste", { exact: true }).waitFor();
    assert.equal(await chat.count(), 0);
    assert.equal(await page.getByRole("textbox", { name: /Chat do Telegram/ }).count(), 0);
    assert.equal(await page.getByLabel(/WhatsApp/).count(), 0);
    execute("INSERT OR REPLACE INTO automacao_destinos VALUES('vendedor-ui','','43210')");
    await page.reload();
    assert.match(await chat.textContent() ?? "", /43210/);
    await page.getByText("1 de 2 vinculados").waitFor();
    await page.getByRole("button", { name: "Desvincular", exact: true }).click();
    await chat.waitFor({ state: "detached" });
    await page.getByText("0 de 2 vinculados").waitFor();
    console.log("OK: todos os usuários listados, sem WhatsApp, chat só leitura e desvincular com confirmação no navegador.");
  } finally {await browser.close();}
} finally { http.close(); }
