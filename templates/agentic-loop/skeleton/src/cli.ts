import { runAgent } from "./agent.js";
import { validateBootstrap } from "./bootstrap.js";

// ── One question from the terminal ──────────────────────────────────
//
//   npm run ask -- "What is 144 / 12?"
//
// Runs the same loop the server runs, without the server.
//

validateBootstrap();

const input = process.argv.slice(2).join(" ").trim();

if (!input) {
  console.error('Usage: npm run ask -- "<your question>"');
  console.error('Example: npm run ask -- "What is 144 / 12?"');
  process.exit(1);
}

try {
  const result = await runAgent(input);

  console.log(`\nResponse: ${result.response}`);
  console.log(`Tool calls: [${result.toolCallLog.join(", ")}]`);
  console.log(`Iterations: ${result.iterations}`);
  if (!result.finished) {
    console.log("A limit on iterations or tokens ended this run before the model finished its answer.");
  }
} catch (err) {
  console.error("Agent error:", err);
  process.exit(1);
}
