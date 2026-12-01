/** @type {import('next').NextConfig} */
const nextConfig = {
  // pdfkit/fontkit use path APIs incompatible with webpack bundling during
  // `next build` page-data collection; keep them external like native argon2.
  serverExternalPackages: ["argon2", "pdfkit"],
  poweredByHeader: false,
};

export default nextConfig;
