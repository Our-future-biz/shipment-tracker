import type { NextConfig } from "next";

// Security headers on every page. The Content-Security-Policy fits what the app does: Next's own
// inline bootstrap scripts and antd's CSS-in-JS need 'unsafe-inline' (no nonces on a static app);
// the dev server also needs 'unsafe-eval' and its HMR websocket. Files are previewed from blob:
// URLs (iframes, images) or opened from the API (signed links). No other site may frame the app
// (clickjacking). frame-ancestors stays 'self', not 'none': a blob: frame inherits this policy, and
// Safari then refuses to show the app's own PDF previews, leaving a blank frame. The haulier pages
// carry a token in the URL (the order link, the set-password link): they send no Referer at all, so
// the token never leaks to another site.

const dev = process.env.NODE_ENV !== "production";
const apiOrigin = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4001").origin;
  } catch {
    return "";
  }
})();

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${apiOrigin}`,
  "font-src 'self' data:",
  `connect-src 'self' ${apiOrigin}${dev ? " ws: wss:" : ""}`,
  `frame-src 'self' blob: ${apiOrigin}`,
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
]
  .map((d) => d.trim())
  .join("; ");

const nextConfig: NextConfig = {
  trailingSlash: true,
  experimental: {
    // Phosphor ships each of its icons as a module of its own: only the icons the app imports are
    // compiled and bundled, not the whole set (Next.js does this for antd's icons by itself).
    optimizePackageImports: ["@phosphor-icons/react"],
  },
  // The old Warehouse addresses. Redirects run before any page matches, so /warehouse/in (the plain
  // Warehouse's old page) is never taken for a position's [taskId], and its job pages
  // (/warehouse/in/<shipmentId>) open the job in Warehouse. An old /warehouse/<shipmentId> link is
  // told apart from a position's only by its id: that page (app/warehouse/[taskId]) does it.
  async redirects() {
    return [
      { source: "/warehouse-concept", destination: "/warehouse", permanent: true },
      { source: "/warehouse-concept/:path*", destination: "/warehouse/:path*", permanent: true },
      // The containers are a tab, not a page: typed as an address it would be read as a position's id (COL-2613).
      { source: "/warehouse/containers", destination: "/warehouse?tab=containers", permanent: false },
      { source: "/warehouse/:old(in|stock|out)", destination: "/warehouse", permanent: true },
      { source: "/warehouse/:old(in|stock|out)/:id", destination: "/warehouse/shipment/:id", permanent: true },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      {
        // Listed after the general rule: for the haulier pages this value wins.
        source: "/haulier/:path*",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
      {
        // The customer's link carries its token in the address: no site opened from it learns it.
        source: "/track/:path*",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
      {
        // The same for the customer's link to its Import Instructions…
        source: "/import-instructions/:path*",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
      {
        // …and a company's link to register itself.
        source: "/register/:path*",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
      {
        // A handling agent's one-time link to set its password.
        source: "/set-password/:path*",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
};

export default nextConfig;
