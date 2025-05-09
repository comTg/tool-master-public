'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { X } from 'lucide-react';

export function InstallPrompt() {
  const [showPrompt, setShowPrompt] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);

  useEffect(() => {
    // 检测是否是iOS设备
    setIsIOS(
      /iPad|iPhone|iPod/.test(navigator.userAgent) && !(window as any).MSStream
    );

    // 检测是否已经安装为PWA
    setIsStandalone(window.matchMedia('(display-mode: standalone)').matches);

    // 检测用户是否已关闭过提示
    const hasClosedPrompt = localStorage.getItem('pwaPromptClosed');
    
    // 处理安装提示事件
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      
      // 只有当用户没有关闭过提示且不是已安装的PWA时才显示
      if (!hasClosedPrompt && !isStandalone) {
        setShowPrompt(true);
      }
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    };
  }, [isStandalone]);

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    
    if (outcome === 'accepted') {
      console.log('用户已接受安装PWA');
    } else {
      console.log('用户已拒绝安装PWA');
    }
    
    setDeferredPrompt(null);
    setShowPrompt(false);
  };

  const closePrompt = () => {
    setShowPrompt(false);
    // 记住用户已关闭提示
    localStorage.setItem('pwaPromptClosed', 'true');
  };

  if (!showPrompt || isStandalone) {
    return null;
  }

  return (
    <div className="fixed bottom-0 left-0 right-0 bg-white dark:bg-gray-900 p-4 shadow-lg border-t border-gray-200 dark:border-gray-700 z-50">
      <div className="flex items-center justify-between">
        <div className="flex-1">
          <h3 className="text-lg font-semibold">安装应用</h3>
          {isIOS ? (
            <p className="text-sm text-gray-600 dark:text-gray-400">
              点击 <span className="inline-block">⎋</span> 然后选择"添加到主屏幕" <span className="inline-block">➕</span> 以安装此应用
            </p>
          ) : (
            <p className="text-sm text-gray-600 dark:text-gray-400">
              安装此应用可获得更好的体验
            </p>
          )}
        </div>
        
        <div className="flex items-center gap-2">
          {!isIOS && (
            <Button onClick={handleInstall} className="bg-blue-600 hover:bg-blue-700 text-white">
              安装
            </Button>
          )}
          <Button variant="ghost" size="icon" onClick={closePrompt}>
            <X className="h-5 w-5" />
            <span className="sr-only">关闭</span>
          </Button>
        </div>
      </div>
    </div>
  );
} 