import { NextRequest, NextResponse } from 'next/server';
import sharp from 'sharp';

export async function POST(request: NextRequest) {
  try {
    // 获取上传的文件
    const formData = await request.formData();
    const file = formData.get('file') as File;

    if (!file) {
      return NextResponse.json({ message: '未上传文件' }, { status: 400 });
    }

    // 将文件转换为 Buffer
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // 使用 Sharp 处理 WebP
    const webpImage = sharp(buffer, { animated: true });
    const metadata = await webpImage.metadata();

    // 判断是否为动态 WebP（多帧）
    const isAnimated = metadata.pages && metadata.pages > 1;


    // 设置 GIF 选项
    const gifOptions = {
      loop: isAnimated ? 0 : 1, // 动态 WebP 无限循环，静态 WebP 不循环
      delay: isAnimated ? metadata.delay : undefined, // 使用 delay 数组
    };

    // 转换为 GIF
    const gifBuffer = await webpImage
      .gif(gifOptions)
      .toBuffer();

    // 返回 GIF 文件
    return new NextResponse(gifBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'image/gif',
        'Content-Disposition': `attachment; filename="${isAnimated ? 'animated' : 'static'}.gif"`,
      },
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ message: '图像处理失败' }, { status: 500 });
  }
}