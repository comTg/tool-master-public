import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  eslint: {
    // 忽略在构建过程中的ESLint错误
    ignoreDuringBuilds: true,
    // 或者如果只想忽略特定文件而不是完全跳过检查:
    // dirs: ['src/app', 'src/components', 'src/lib/(?!libwebp.js).*']
  },
};

export default nextConfig;
