'use server';

import webpush from 'web-push';

// 配置VAPID详细信息
// 在生产环境中，这些值应该从环境变量中获取
webpush.setVapidDetails(
  'mailto:example@yourdomain.com',
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '',
  process.env.VAPID_PRIVATE_KEY || ''
);

// 在实际应用中，应该将订阅信息保存到数据库中
let subscription: any = null;

/**
 * 处理用户订阅推送通知
 */
export async function subscribeUser(sub: PushSubscription) {
  subscription = sub;
  // 在生产环境中，应该保存到数据库
  // 例如: await db.subscriptions.create({ data: sub })
  console.log('用户已订阅推送通知');
  return { success: true };
}

/**
 * 处理用户取消订阅推送通知
 */
export async function unsubscribeUser() {
  subscription = null;
  // 在生产环境中，应该从数据库中删除
  // 例如: await db.subscriptions.delete({ where: { ... } })
  console.log('用户已取消订阅推送通知');
  return { success: true };
}

// 定义web-push库期望的PushSubscription接口
interface WebPushSubscription {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

/**
 * 发送推送通知
 */
export async function sendNotification(message: string) {
  if (!subscription) {
    throw new Error('没有可用的订阅');
  }

  try {
    // 确保subscription符合web-push库期望的格式
    const webPushSubscription: WebPushSubscription = {
      endpoint: subscription.endpoint,
      keys: {
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth
      }
    };

    await webpush.sendNotification(
      webPushSubscription,
      JSON.stringify({
        title: 'Tool Master',
        body: message,
        icon: '/icons/icon-192x192.png',
      })
    );
    return { success: true };
  } catch (error) {
    console.error('发送推送通知失败:', error);
    return { success: false, error: '发送通知失败' };
  }
} 