import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "murmur",
  description: "A space for your inner voice.",
};

// The live demo says nothing a visitor says leaves their device. This has the
// browser hold the page to it: it may fetch only from its own origin and from
// the hosts the models download from.
const DEMO_CSP = [
  "connect-src 'self'",
  "https://huggingface.co https://*.huggingface.co https://*.hf.co", // model files
  "https://cdn.jsdelivr.net", // ONNX Runtime, which runs speech in and out
  "https://raw.githubusercontent.com", // WebLLM's compiled model library
].join(" ");

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      {process.env.NEXT_PUBLIC_ENGINE === "browser" && (
        <head>
          <meta httpEquiv="Content-Security-Policy" content={DEMO_CSP} />
        </head>
      )}
      <body className="antialiased">{children}</body>
    </html>
  );
}
