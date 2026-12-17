/** @type {import('next').NextConfig} */
const nextConfig = {
  // ws must not be bundled: the bundler stubs its optional `bufferutil` and ws then crashes on `bufferUtil.mask`.
  // The PDF seal packages check pdf-lib objects with instanceof, so pdf-lib must be the same (unbundled) copy for all.
  serverExternalPackages: [
    "pg",
    "@neondatabase/serverless",
    "ws",
    "bcryptjs",
    "exceljs",
    "pdf-lib",
    "node-forge",
    "@signpdf/signpdf",
    "@signpdf/signer-p12",
    "@signpdf/placeholder-pdf-lib",
    "@signpdf/utils",
  ],
  // Emails and Excel exports embed the logo read from disk; make sure Vercel ships it with the server functions.
  outputFileTracingIncludes: { "/**": ["./public/eram-workforce-logo-dark-bg-800w.png", "./public/eram-workforce-logo-400w.png"] },
  // Browser hardening: no framing (clickjacking), no MIME sniffing, no full URLs sent to other sites.
  async headers() {
    return [
      {
        // Everything except vendor documents, which the review page shows in a frame on the same site.
        source: "/((?!api/vendor-applications/doc/).*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        ],
      },
      {
        source: "/api/vendor-applications/doc/:path*",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          // Only PDF, JPG and PNG files checked by content are served here, with their exact type and nosniff.
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        ],
      },
    ];
  },
  experimental: {
    agentUpgrade: "security", // remind during dev/build only when the installed Next.js has a security advisory
    serverActions: { bodySizeLimit: "6mb" }, // Excel import uploads
  },
};
export default nextConfig;
