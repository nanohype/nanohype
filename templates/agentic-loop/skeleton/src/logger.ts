import { trace } from "@opentelemetry/api";

const LOG_LEVEL = process.env.LOG_LEVEL ?? "info";
const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 } as const;

function shouldLog(level: keyof typeof LEVELS): boolean {
  return LEVELS[level] >= LEVELS[(LOG_LEVEL as keyof typeof LEVELS) ?? "info"];
}

/** The ids of the active span, so a log line leads to its trace; nothing without one. */
function traceFields(): { trace_id?: string; span_id?: string } {
  const span = trace.getActiveSpan()?.spanContext();
  return span ? { trace_id: span.traceId, span_id: span.spanId } : {};
}

export function log(level: keyof typeof LEVELS, message: string, data?: Record<string, unknown>) {
  if (!shouldLog(level)) return;
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...traceFields(),
    ...data,
  };
  const output = level === "error" ? console.error : console.log;
  output(JSON.stringify(entry));
}

export const logger = {
  debug: (msg: string, data?: Record<string, unknown>) => log("debug", msg, data),
  info: (msg: string, data?: Record<string, unknown>) => log("info", msg, data),
  warn: (msg: string, data?: Record<string, unknown>) => log("warn", msg, data),
  error: (msg: string, data?: Record<string, unknown>) => log("error", msg, data),
};
