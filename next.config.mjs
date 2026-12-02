/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Generated projects live under ./data and are never compiled by Next.
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
