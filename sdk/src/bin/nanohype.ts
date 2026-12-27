#!/usr/bin/env node

import { run } from "../cli.js";

// exit() on a failure, because requests that are still under way would keep the
// process running after its error message.
const code = await run(process.argv.slice(2));
if (code !== 0) process.exit(code);
