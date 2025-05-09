'use client';

import { useState, useEffect } from 'react';
import { subscribeUser, unsubscribeUser, sendNotification } from '../actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';

// 将Base64转换为Uint8Array
function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  
  return outputArray;
}

export default function PushNotificationTest() {
  const [isSupported, setIsSupported] = useState(false);
  const [subscription, setSubscription] = useState<PushSubscription | null>(null);
  const [message, setMessage] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    // 检查浏览器是否支持服务工作器和推送管理器
    if ('serviceWorker' in navigator && 'PushManager' in window) {
      setIsSupported(true);
      registerServiceWorker();
    }
  }, []);

  // 注册服务工作器
  async function registerServiceWorker() {
    try {
      const registration = await navigator.serviceWorker.register('/sw.js', {
        scope: '/',
        updateViaCache: 'none',
      });
      console.log('服务工作器注册成功:', registration.scope);
      
      // 获取现有订阅
      const sub = await registration.pushManager.getSubscription();
      setSubscription(sub);
    } catch (error) {
      console.error('服务工作器注册失败:', error);
      toast.error('服务工作器注册失败');
    }
  }

  // 订阅推送通知
  async function subscribeToPush() {
    setIsLoading(true);
    try {
      const registration = await navigator.serviceWorker.ready;
      const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
      
      if (!vapidPublicKey) {
        toast.error('找不到VAPID公钥');
        return;
      }
      
      const sub = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
      
      setSubscription(sub);
      // 将订阅发送到服务器
      const serializedSub = JSON.parse(JSON.stringify(sub));
      await subscribeUser(serializedSub);
      
      toast.success('成功订阅推送通知');
    } catch (error) {
      console.error('订阅推送通知失败:', error);
      toast.error('订阅推送通知失败');
    } finally {
      setIsLoading(false);
    }
  }

  // 取消订阅推送通知
  async function unsubscribeFromPush() {
    setIsLoading(true);
    try {
      if (subscription) {
        await subscription.unsubscribe();
        setSubscription(null);
        await unsubscribeUser();
        toast.success('已取消订阅推送通知');
      }
    } catch (error) {
      console.error('取消订阅推送通知失败:', error);
      toast.error('取消订阅推送通知失败');
    } finally {
      setIsLoading(false);
    }
  }

  // 发送测试通知
  async function sendTestNotification() {
    if (!message.trim()) {
      toast.error('请输入通知消息');
      return;
    }
    
    setIsLoading(true);
    try {
      if (subscription) {
        const result = await sendNotification(message);
        if (result.success) {
          toast.success('通知已发送');
          setMessage('');
        } else {
          throw new Error(result.error);
        }
      } else {
        toast.error('请先订阅推送通知');
      }
    } catch (error) {
      console.error('发送通知失败:', error);
      toast.error('发送通知失败');
    } finally {
      setIsLoading(false);
    }
  }

  if (!isSupported) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen p-4">
        <h1 className="text-2xl font-bold mb-4">推送通知测试</h1>
        <p className="text-red-500">
          您的浏览器不支持推送通知。请使用现代浏览器，如Chrome、Edge或Firefox。
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center justify-center min-h-screen p-4">
      <h1 className="text-2xl font-bold mb-4">推送通知测试</h1>
      
      <div className="w-full max-w-md p-6 border rounded-lg shadow-sm">
        <h2 className="text-xl font-semibold mb-4">PWA功能</h2>
        
        {subscription ? (
          <div className="space-y-4">
            <p className="text-green-600">
              您已订阅推送通知
            </p>
            
            <div className="space-y-2">
              <Input
                type="text"
                placeholder="输入通知消息"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                disabled={isLoading}
              />
              
              <div className="flex gap-2">
                <Button 
                  onClick={sendTestNotification} 
                  disabled={isLoading || !message.trim()}
                  className="w-full"
                >
                  发送测试通知
                </Button>
                
                <Button 
                  onClick={unsubscribeFromPush} 
                  variant="outline"
                  disabled={isLoading}
                  className="w-full"
                >
                  取消订阅
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <p>
              您尚未订阅推送通知
            </p>
            
            <Button 
              onClick={subscribeToPush} 
              disabled={isLoading}
              className="w-full"
            >
              订阅推送通知
            </Button>
          </div>
        )}
        
        <div className="mt-6 pt-4 border-t text-sm text-gray-500">
          <p>
            这是一个PWA测试页面，用于测试推送通知功能。
          </p>
          <p className="mt-2">
            要测试完整PWA功能，请在生产环境中使用HTTPS协议访问网站。
          </p>
        </div>
      </div>
    </div>
  );
} 