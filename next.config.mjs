/** @type {import('next').NextConfig} */
const nextConfig = {
  // src/instrumentation.ts starts the review-mail timer
  experimental: { instrumentationHook: true },
  typescript: { ignoreBuildErrors: true },
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
