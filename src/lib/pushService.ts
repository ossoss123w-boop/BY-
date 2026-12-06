import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isPushSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isPushSupported()) return 'unsupported';
  return Notification.permission;
}

export interface PushEnableResult {
  permission: NotificationPermission | 'unsupported';
  hasRemoteVapid: boolean;
}

async function fetchVapidPublicKey(): Promise<string> {
  const envKey = (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined)?.trim();
  if (envKey) return envKey;
  try {
    const endpointBase = (import.meta.env.VITE_PUSH_ENDPOINT as string | undefined)?.trim();
    const url = endpointBase ? `${endpointBase.replace(/\/$/, '')}/vapid-key` : '/api/push/vapid-key';
    const res = await fetch(url);
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('application/json')) return '';
    const data = (await res.json()) as { publicKey?: string };
    return (data.publicKey || '').trim();
  } catch {
    return '';
  }
}

export async function enableMobileNotifications(uid: string): Promise<PushEnableResult> {
  if (!isPushSupported()) {
    return { permission: 'unsupported', hasRemoteVapid: false };
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }
  if (permission !== 'granted') {
    return { permission, hasRemoteVapid: false };
  }

  let hasRemoteVapid = false;
  if ('serviceWorker' in navigator && 'PushManager' in window) {
    try {
      const reg = await navigator.serviceWorker.ready;
      const vapidKey = await fetchVapidPublicKey();
      if (vapidKey) {
        hasRemoteVapid = true;
        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
          const keyBytes = urlBase64ToUint8Array(vapidKey);
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: keyBytes.buffer as ArrayBuffer,
          });
        }
        const json = sub.toJSON();
        if (json.endpoint && json.keys?.p256dh && json.keys?.auth) {
          await setDoc(doc(db, 'members', uid, 'private', 'push'), {
            uid,
            endpoint: json.endpoint.slice(0, 1000),
            p256dh: json.keys.p256dh.slice(0, 400),
            auth: json.keys.auth.slice(0, 200),
            updatedAt: serverTimestamp(),
          });

          const user = auth.currentUser;
          if (user) {
            const token = await user.getIdToken();
            const endpointBase = (import.meta.env.VITE_PUSH_ENDPOINT as string | undefined)?.trim();
            const registerUrl = endpointBase
              ? `${endpointBase.replace(/\/$/, '')}/register`
              : '/api/push/register';
            await fetch(registerUrl, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                endpoint: json.endpoint,
                keys: json.keys,
              }),
            }).catch(() => {});
          }
        }
      }
    } catch {
      // Push subscription is optional when running purely static without VAPID server
    }
  }

  return { permission, hasRemoteVapid };
}

export async function showSystemNotification(params: {
  title: string;
  body: string;
  tag?: string;
  url?: string;
}): Promise<void> {
  if (!isPushSupported() || Notification.permission !== 'granted') return;

  const options: NotificationOptions & { vibrate?: number[]; renotify?: boolean } = {
    body: params.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: params.tag || `byoussama_${Date.now()}`,
    renotify: true,
    vibrate: [180, 80, 180],
    data: { url: params.url || '/' },
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(params.title, options);
        return;
      }
    }
  } catch {
    // Fallback to window.Notification below
  }

  try {
    new Notification(params.title, {
      body: params.body,
      icon: '/pwa-192x192.png',
      tag: options.tag,
    });
  } catch {
    // Some mobile browsers only allow SW notifications (handled above)
  }
}

export async function dispatchBackgroundPush(params: {
  recipientIds?: string[];
  title: string;
  body: string;
  tag?: string;
  url?: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  try {
    const token = await user.getIdToken();
    const endpointBase = (import.meta.env.VITE_PUSH_ENDPOINT as string | undefined)?.trim();
    const sendUrl = endpointBase
      ? `${endpointBase.replace(/\/$/, '')}/send`
      : '/api/push/send';
    await fetch(sendUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        recipientIds: params.recipientIds || [],
        title: params.title,
        body: params.body,
        tag: params.tag || 'by-oussama-push',
        url: params.url || '/',
      }),
    });
  } catch {
    // Ignore silently on static hosting when no push relay server is deployed
  }
}
