/** @type {import('next').NextConfig} */

// 在TypeScript中，ESLint可能会抱怨require语法
// 这里使用ESLint禁用注释来处理这个问题
// eslint-disable-next-line @typescript-eslint/no-var-requires
const MonacoWebpackPlugin = require('monaco-editor-webpack-plugin');

const nextConfig = {
  output: 'standalone',

  images: {
    formats: ['image/avif', 'image/webp'],
    minimumCacheTTL: 60,
  },

  swcMinify: true,

  experimental: {
    optimizeCss: true,
    optimizePackageImports: ['lucide-react'],
  },

  webpack: (config, { isServer }) => {
    // 仅在客户端打包时添加插件
    if (!isServer) {
      // 添加monaco-editor的webpack插件
      config.plugins.push(
        new MonacoWebpackPlugin({
          languages: ['javascript', 'typescript', 'html', 'css', 'json'],
          filename: 'static/[name].worker.js',
        })
      );
    }

    return config;
  },
};

module.exports = nextConfig; 