/** @type {import('next').NextConfig} */
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["pdfkit", "exceljs", "imapflow", "mailparser", "unpdf", "mammoth", "@prisma/client"],
  experimental: {
    serverActions: {
      bodySizeLimit: "30mb",
      // GitHub Codespaces serves the app from *.app.github.dev
      ...(process.env.CODESPACES ? { allowedOrigins: ["*.app.github.dev"] } : {}),
    },
  },
  async headers() {
    return [
      { source: "/((?!api/files/).*)", headers: securityHeaders },
      { source: "/api/files/:path*", headers: securityHeaders.filter((h) => h.key !== "X-Frame-Options") },
    ];
  },
};
export default nextConfig;
