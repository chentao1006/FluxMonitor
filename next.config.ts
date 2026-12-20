import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_SERVER } from "next/constants";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

export default function nextConfig(phase: string): NextConfig {
  // Keep the secret server-side and share it with the middleware in next dev.
  if (phase === PHASE_DEVELOPMENT_SERVER && !process.env.JWT_SECRET) {
    const path = process.env.CONFIG_PATH || "config.json";
    const secret = existsSync(path)
      ? JSON.parse(readFileSync(path, "utf8")).jwtSecret
      : undefined;
    process.env.JWT_SECRET =
      typeof secret === "string" && secret && !secret.startsWith("CHANGE_ME")
        ? secret
        : randomBytes(32).toString("hex");
  }

  if (phase === PHASE_PRODUCTION_SERVER &&
      (!process.env.JWT_SECRET || process.env.JWT_SECRET.startsWith("CHANGE_ME"))) {
    throw new Error("Set JWT_SECRET before starting the production server");
  }

  return { output: "standalone" };
}
