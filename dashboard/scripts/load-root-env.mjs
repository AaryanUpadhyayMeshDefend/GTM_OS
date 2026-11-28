import nextEnv from "@next/env";
import path from "node:path";

nextEnv.loadEnvConfig(path.resolve(process.cwd(), ".."));
