// middleware.ts
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export function middleware(request: NextRequest) {
  // 检查请求路径是否以 /tool 开头
  if (request.nextUrl.pathname.startsWith('/tool')) {
    // 创建一个新的响应对象，以便修改headers
    const response = NextResponse.next();

    // 添加 X-Frame-Options头部
    response.headers.set('X-Frame-Options', 'SAMEORIGIN');

    return response;
  }

  // 如果路径不是 /tool，则继续处理请求，不修改headers
  return NextResponse.next();
}

// 可选: 使用 matcher 来指定哪些路径应该被这个中间件处理
// 这样可以避免在每个请求中都执行if判断，更高效
export const config = {
  matcher: '/tool/:path*', // 匹配 /tool 以及它下面的所有子路径
};