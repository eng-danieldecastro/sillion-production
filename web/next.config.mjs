/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Formulários (mesmo código do aplicativo) ficam em public/app/
  async rewrites() { return [{ source: "/app", destination: "/app/index.html" }]; },
};
export default nextConfig;
