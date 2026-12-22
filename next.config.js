/** @type {import('next').NextConfig} */

// 在TypeScript中，ESLint可能会抱怨require语法
// 这里使用ESLint禁用注释来处理这个问题
// eslint-disable-next-line @typescript-eslint/no-var-requires
const MonacoWebpackPlugin = require('monaco-editor-webpack-plugin');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const withLess = require('next-plugin-less');

// ---- PWA 缓存策略 ----
// 安装时只预缓存「外壳」（首页、工具列表、工作台），否则每个新访客都要在后台下载七百多个文件。
// 各工具的代码在打开时、或在列表里滚动到（Next 预取）时进缓存，之后断网也能用。
const PWA_SHELL_ENTRIES = [
  'main-app',
  'app/layout',
  'app/page',
  'app/tool/layout',
  'app/tool/page',
  'app/workspace/layout',
  'app/workspace/page',
];

/** @param {{ asset: { name: string }, compilation: import('webpack').Compilation }} context */
const isOutsideShell = ({ asset, compilation }) =>
  !PWA_SHELL_ENTRIES.some((name) => compilation.entrypoints.get(name)?.getFiles().includes(asset.name));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const withPWA = require('@ducanh2912/next-pwa').default({
  dest: 'public',
  register: true,
  skipWaiting: true,
  disable: process.env.NODE_ENV === 'development',
  publicExcludes: [
    '!noprecache/**/*',
    '!image-compress/**/*', // 独立页面，自带 service worker
    '!2025-junior-en-exam/**/*',
    '!wasm/**/*',
    '!**/*.map',
  ],
  extendDefaultRuntimeCaching: true,
  workboxOptions: {
    // workbox 遇到函数条件会直接采用它的结果、不再看后面的条件，所以函数要放最后，
    // 并且要能覆盖插件自带的排除项（server/ 产物、构建清单）——它们都不属于外壳，自然被排除
    exclude: [/\.map$/, isOutsideShell],
    runtimeCaching: [
      {
        // 覆盖同名的默认规则（只留 64 个文件、24 小时）：文件名带内容哈希，可以放心久存
        urlPattern: /\/_next\/static\/.+\.(?:js|mjs|css)$/i,
        handler: 'CacheFirst',
        options: {
          cacheName: 'next-static-js-assets',
          expiration: { maxEntries: 500, maxAgeSeconds: 30 * 24 * 60 * 60 },
        },
      },
    ],
  },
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
