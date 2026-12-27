import "../src/server/db/env";
import readline from "node:readline";
import { ensureChat, runTurn } from "../src/agent/genie";
import { createEvalUserAndToken } from "../src/server/auth";
import { getPool } from "../src/server/db";

async function main() {
  const city = process.env.CHAT_CITY ?? "Bengaluru";
  const diet = (process.env.CHAT_DIET ?? "veg") as "veg" | "jain" | "eggetarian" | "nonveg";
  const allergens = (process.env.CHAT_ALLERGENS ?? "peanut")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const { userId } = await createEvalUserAndToken({
    diet,
    allergens,
    city,
  });
  const chatId = await ensureChat(userId);

  console.log(`Twiggy Genie CLI (city=${city}, diet=${diet}, allergens=[${allergens.join(", ")}])`);
  console.log(`MCP target: ${process.env.APP_BASE_URL ?? "http://localhost:3000"}/mcp`);
  console.log('Type your message (or "exit" to quit).\n');

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = () =>
    new Promise<string>((resolve) => {
      rl.question("\nYou> ", resolve);
    });

  try {
    while (true) {
      const line = (await ask()).trim();
      if (!line || line.toLowerCase() === "exit") break;

      process.stdout.write("Genie> ");
      for await (const ev of runTurn(userId, chatId, line)) {
        if (ev.type === "text-delta") {
          process.stdout.write(ev.text);
        } else if (ev.type === "tool-call") {
          process.stdout.write(`\n  [tool] ${ev.name}(${JSON.stringify(ev.args)})\n`);
        } else if (ev.type === "preview") {
          process.stdout.write(
            `\n  [preview] ${ev.preview.confirmationId} total=₹${ev.preview.total} eta=${ev.preview.etaMinutes}m\n`,
          );
        } else if (ev.type === "order-placed") {
          process.stdout.write(`\n  [order] ${ev.order.order_id} (${ev.order.status})\n`);
        }
      }
      process.stdout.write("\n");
    }
  } finally {
    rl.close();
    await getPool().end();
  }
}

main().catch((err) => {
  console.error("Chat error:", err);
  process.exit(1);
});
