import type { NextConfig } from "next";

// Built as a static export and served by the API process, so production is
// one origin and one thing to run. In development the client talks to the API
// on its own port instead, set by NEXT_PUBLIC_API.
// The live demo is served from a sub-path on GitHub Pages, so its build sets
// NEXT_PUBLIC_BASE_PATH=/murmur. The installed build is served from the root.
// Each page is written as a folder with an index.html, which every static
// host serves without extra rules.
const basePath = process.env.NEXT_PUBLIC_BASE_PATH || undefined;

const config: NextConfig = {
  output: "export",
  distDir: "out",
  images: { unoptimized: true },
  basePath,
  assetPrefix: basePath,
  trailingSlash: true,
};

export default config;
