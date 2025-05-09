'use client';

import { Button } from '@/components/ui/button';
import { useRouter } from 'next/navigation';

export default function OfflinePage() {
  const router = useRouter();

  return (
    <div className="flex flex-col items-center justify-center min-h-screen p-4 text-center">
      <h1 className="text-4xl font-bold mb-4">网络连接已断开</h1>
      <p className="text-xl mb-8">您当前处于离线状态，无法访问所需内容。</p>
      <div className="space-y-4">
        <p className="text-gray-600">请检查您的网络连接并重试。</p>
        <Button 
          onClick={() => router.refresh()}
          className="px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-lg"
        >
          重试
        </Button>
      </div>
    </div>
  );
} 