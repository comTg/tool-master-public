/** @type {import('next').NextConfig} */

// 在TypeScript中，ESLint可能会抱怨require语法
// 这里使用ESLint禁用注释来处理这个问题
// eslint-disable-next-line @typescript-eslint/no-var-requires
const MonacoWebpackPlugin = require('monaco-editor-webpack-plugin');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const withLess = require('next-plugin-less');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const withPWA = require('@ducanh2912/next-pwa').default({
  dest: 'public',
  register: true,
  skipWaiting: true,
  disable: process.env.NODE_ENV === 'development',
});

const nextConfig = {
  output: 'standalone',

  images: {
    formats: ['image/avif', 'image/webp'],
    minimumCacheTTL: 60,
  },

  experimental: {
    optimizeCss: true,
    optimizePackageImports: ['lucide-react'],
  },

  // Less 配置
  // lessLoaderOptions: {
  //   lessOptions: {
  //     javascriptEnabled: true,
  //   },
  // },

  webpack: (config, { isServer }) => {
    config.experiments = {
      ...(config.experiments || {}), // 确保 existing experiments 被保留
      asyncWebAssembly: true,
      syncWebAssembly: true, // 保留，尽管 webpack 5+ 主要使用 async
      layers: true,
      topLevelAwait: true,   // 添加 topLevelAwait
    };

    // 将 .wasm 添加到解析扩展名中 (如果尚未存在)
    if (!config.resolve.extensions.includes('.wasm')) {
      config.resolve.extensions.push('.wasm');
    }

    // 将 WASM 加载器规则添加到规则列表的开头，以确保其优先执行
    config.module.rules.unshift({
      test: /\.wasm$/i, // 使用不区分大小写的匹配
      type: 'webassembly/async',
      // 暂时移除 include 以进行更广泛的匹配
    });

    // 仅在客户端打包时添加插件
    if (!isServer) {
      config.plugins.push(
        new MonacoWebpackPlugin({
          languages: ['javascript', 'typescript', 'html', 'css', 'json'],
          filename: 'static/[name].worker.js',
        })
      );
    }

    return config;
  },

  // 添加安全头部配置
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'X-Frame-Options',
            value: 'SAMEORIGIN',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
        ],
      },
      {
        // 版本化目录下的大体积运行时（ffmpeg core、heic-to/libheif）长期强缓存，
        // 且刻意放在 noprecache 下以排除出 PWA 预缓存清单。
        source: '/noprecache/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
          {
            key: 'Cross-Origin-Resource-Policy',
            value: 'same-origin',
          },
        ],
      },
      {
        source: '/sw.js',
        headers: [
          {
            key: 'Content-Type',
            value: 'application/javascript; charset=utf-8',
          },
          {
            key: 'X-Frame-Options',
            value: 'SAMEORIGIN',
          },
          {
            key: 'Cache-Control',
            value: 'no-cache, no-store, must-revalidate',
          },
        ],
      },
    ];
  },
};

module.exports = withPWA(withLess(nextConfig));
