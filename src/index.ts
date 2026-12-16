#!/usr/bin/env node

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.js";
import { createServer, VERSION } from "./tools.js";

async function main() {
  const args = process.argv.slice(2);
  // Hosted: many users over HTTP, each sending their own API key (see src/http-server.ts).
  // A command given (status, setup, ...) wins over the env, so `docker run image status` still runs the command.
  if (args[0] === "serve" || (!args.length && process.env.TELEGRAPH_MCP_TRANSPORT === "http")) {
    const { startHttp } = await import("./http-server.js");
    const port = Number(process.env.PORT || 3000);
    const trustProxy = process.env.TELEGRAPH_TRUST_PROXY === "1";
    await startHttp(loadConfig({ ...process.env, TELEGRAPH_API_KEY: "" }), { port, host: process.env.HOST || "127.0.0.1", trustProxy });
    return;
  }
  // A person running a command (setup, fund, status, install); with none, an MCP client is starting the server.
  if (args.length || process.stdin.isTTY) {
    const { runCli } = await import("./cli.js");
    process.exit(await runCli(args));
  }
  const cfg = loadConfig();
  const { server, payer } = createServer(cfg);
  await server.connect(new StdioServerTransport());
  console.error(
    cfg.apiKey
      ? `[telegraph-mcp] v${VERSION} on ${cfg.url}; API key set, through ${cfg.apiUrl}; no wallet used`
      : `[telegraph-mcp] v${VERSION} on ${cfg.url}; wallet ${payer?.account.address ?? "none (free tools only)"}; payment ${cfg.payment}`,
  );
}

main().catch((err) => {
  console.error(`[telegraph-mcp] ${err?.message || err}`);
  process.exit(1);
});
