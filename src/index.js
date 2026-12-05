#!/usr/bin/env node
/**
 * Radar402 MCP server — live token verdict + safety reports over MCP (stdio).
 *
 * Each tool call is one paid Radar402 call via x402 (micro: $0.008 Base /
 * $0.005 Solana / $0.004 Polygon USDC; deep & forensic premium tiers are flat
 * per tier on every network), unless MCP_DEMO=1 is set, in which case calls
 * go to RADAR402_BASE_URL with header `X-PAYMENT: demo` (local DEMO_MODE=1
 * instances only).
 *
 * Env:
 *   RADAR402_KEYFILE     payer keyfile (0x EVM private-key text, Solana CLI
 *                        keypair JSON, or base58 secret) — paid mode only
 *   RADAR402_PAY_NETWORK settlement network preference: base|solana|polygon
 *                        (default base; must match the keyfile type)
 *   RADAR402_BASE_URL    API base URL (default https://pro.zero-orbit.online)
 *   MCP_DEMO=1           demo mode, no keyfile, no payment
 *   SOLANA_RPC_URL       optional custom Solana RPC for building payment txs
 */
process.env.NODE_USE_ENV_PROXY ??= "1";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { buildPayingFetch, callEndpoint, toToolResult } from "./x402-client.js";

// Lazy payment-client init: tools/list works with no env set (registry
// crawlers, config checks); the keyfile is only required on the first call.
let ctxPromise = null;
function getCtx() {
  if (!ctxPromise) {
    ctxPromise = buildPayingFetch({
      prefix: "RADAR402",
      defaultBaseUrl: "https://pro.zero-orbit.online",
    }).then((ctx) => {
      console.error(`[radar402-mcp] base=${ctx.baseUrl} mode=${ctx.mode}`);
      return ctx;
    });
  }
  return ctxPromise;
}

const server = new McpServer({ name: "radar402-mcp", version: "1.0.0" });

const chainEnum = z
  .enum(["ethereum", "base", "arbitrum", "optimism", "polygon", "bsc", "avalanche", "solana"])
  .describe("Chain the token lives on (analysis chain; settlement network is configured separately by env)");
const tokenField = z
  .string()
  .describe("Token contract address (EVM) or mint address (Solana). Addresses only — symbols/names are rejected in real mode.");

function tool(name, path, description) {
  server.registerTool(
    name,
    { title: name, description, inputSchema: { token: tokenField, chain: chainEnum } },
    async (args) => toToolResult(await (async () => { const { fetchImpl, baseUrl } = await getCtx(); return callEndpoint(fetchImpl, baseUrl, path, args); })())
  );
}

tool(
  "token_verdict",
  "/api/token-radar-score",
  "Radar402 micro verdict + safety card for one token (x402: $0.008 on Base / $0.005 on Solana / $0.004 on Polygon settlement). Live-data score 0–100, verdict band (SAFE / CAUTION / HIGH RISK / EXTREME RISK), per-signal breakdown (mint/freeze authority, holder concentration, liquidity, taxes, owner privileges, honeypot checks), sources and confidence. If all live sources fail, returns a marked UNKNOWN verdict — a score is never fabricated."
);

tool(
  "token_deep_report",
  "/api/token-deep-report",
  "Radar402 DEEP report (premium tier, flat per-tier x402 price on every settlement network; ~45s budget, 10-min cache). Everything in the micro verdict plus: holder analysis (distribution + top-25 table), deployer dossier on the token's chain, LP lock detail, wash-trading headline metrics, contract deep checks (proxy detection, owner enumeration, privilege list), confidence & coverage section, and a narrative summary. Degraded sections are marked unavailable, never fabricated, and earn one free compensating re-call."
);

tool(
  "token_forensic_report",
  "/api/token-forensic-report",
  "Radar402 FORENSIC report (premium tier, flat per-tier x402 price on every settlement network; ~45s budget, 10-min cache). Everything in the deep report plus: full top-100 holder table with cluster grouping (insider network / burn / creator+owner / tagged entities / contracts), extended cross-chain deployer dossier, LP add/remove movement timeline, and full wash-trading forensic detail per timeframe. Unavailable data is marked, never faked."
);

await server.connect(new StdioServerTransport());
