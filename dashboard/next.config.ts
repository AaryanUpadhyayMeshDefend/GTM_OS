import type { NextConfig } from "next";
import { loadEnvConfig } from "@next/env";
import path from "node:path";

export default async function nextConfig(phase: string): Promise<NextConfig> {
  if (phase === "phase-development-server") loadEnvConfig(path.resolve(process.cwd(), ".."));
  const backendUrl = process.env.BACKEND_INTERNAL_URL ?? "http://127.0.0.1:4100";
  return {
    poweredByHeader: false,
    async rewrites() {
      return {
        beforeFiles: [{
          source: "/api/team",
          destination: `${backendUrl}/api/team`,
        }, {
          source: "/api/team/:path*",
          destination: `${backendUrl}/api/team/:path*`,
        }, {
          source: "/api/knowledge-brain/:path*",
          destination: `${backendUrl}/api/knowledge-brain/:path*`,
        }, {
          source: "/api/knowledge-brain",
          destination: `${backendUrl}/api/knowledge-brain`,
        }, {
          source: "/api/super-intelligence/:path*",
          destination: `${backendUrl}/api/super-intelligence/:path*`,
        }, {
          source: "/api/blog-intelligence/:path*",
          destination: `${backendUrl}/api/blog-intelligence/:path*`,
        }, {
          source: "/api/linkedin-skills/:path*",
          destination: `${backendUrl}/api/linkedin-skills/:path*`,
        }, {
          source: "/api/social-intelligence/linkedin/:path*",
          destination: `${backendUrl}/api/social-intelligence/linkedin/:path*`,
        }, {
          source: "/api/people-tracker/:path*",
          destination: `${backendUrl}/api/people-tracker/:path*`,
        }, {
          source: "/api/founder-hub/:path*",
          destination: `${backendUrl}/api/founder-hub/:path*`,
        }, {
          source: "/api/cyber-incidents",
          destination: `${backendUrl}/api/cyber-incidents`,
        }, {
          source: "/api/cyber-incidents/:path*",
          destination: `${backendUrl}/api/cyber-incidents/:path*`,
        }, {
          source: "/api/rfps",
          destination: `${backendUrl}/api/rfps`,
        }, {
          source: "/api/rfps/:path*",
          destination: `${backendUrl}/api/rfps/:path*`,
        }, {
          source: "/api/hiring-radar",
          destination: `${backendUrl}/api/hiring-radar`,
        }, {
          source: "/api/hiring-radar/:path*",
          destination: `${backendUrl}/api/hiring-radar/:path*`,
        }, {
          source: "/api/personal",
          destination: `${backendUrl}/api/personal`,
        }, {
          source: "/api/personal/:path*",
          destination: `${backendUrl}/api/personal/:path*`,
        }],
      };
    },
  };
}
