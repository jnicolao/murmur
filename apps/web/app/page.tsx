"use client";

// One page, two builds. NEXT_PUBLIC_ENGINE=browser builds the live demo, with
// every model running in the visitor's tab; anything else builds the client
// for the installed version, which talks to the local Python server. The
// choice is fixed at build time, so each build ships only its own half.

import { BrowserApp } from "@/components/BrowserApp";
import { ServerApp } from "@/components/ServerApp";

export default function Page() {
  return process.env.NEXT_PUBLIC_ENGINE === "browser" ? <BrowserApp /> : <ServerApp />;
}
