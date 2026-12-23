import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  // Names the copy of the app on a device, so every build replaces the one before it.
  env: { BUILD_VERSION: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) || Date.now().toString(36) },
};

export default config;
