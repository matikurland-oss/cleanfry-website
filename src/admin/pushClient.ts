// רישום ה-service worker של אזור הניהול והרשמה להתראות פוש על מכירות.
import { adminApi } from './adminApi';

const SW_URL = '/admin-sw.js';
const SW_SCOPE = '/admin';

export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** האם הממשק פתוח כאפליקציה מותקנת (ולא בלשונית בדפדפן) */
export const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

export const isIos = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export async function registerAdminServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  try {
    return await navigator.serviceWorker.register(SW_URL, { scope: SW_SCOPE });
  } catch {
    return null;
  }
}

async function registration() {
  return (await navigator.serviceWorker.getRegistration(SW_SCOPE)) ?? (await registerAdminServiceWorker());
}

/** מפתח VAPID מ-base64url ל-Uint8Array, כמו ש-PushManager.subscribe מצפה */
function keyToBytes(base64url: string): Uint8Array {
  const base64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export type PushState =
  | { kind: 'unsupported' }
  | { kind: 'ios-install' } // באייפון התראות עובדות רק מתוך האפליקציה המותקנת
  | { kind: 'not-configured' }
  | { kind: 'denied' }
  | { kind: 'off' }
  | { kind: 'on' };

export async function getPushState(): Promise<PushState> {
  if (!pushSupported()) return isIos() && !isStandalone() ? { kind: 'ios-install' } : { kind: 'unsupported' };
  const reg = await registration();
  if (!reg) return { kind: 'unsupported' };
  const subscription = await reg.pushManager.getSubscription();
  const server = await adminApi.pushStatus(subscription?.endpoint);
  if (!server.configured) return { kind: 'not-configured' };
  if (Notification.permission === 'denied') return { kind: 'denied' };
  return subscription && server.subscribed ? { kind: 'on' } : { kind: 'off' };
}

export async function enablePush(): Promise<PushState> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return { kind: permission === 'denied' ? 'denied' : 'off' };
  const reg = await registration();
  if (!reg) return { kind: 'unsupported' };
  const { configured, publicKey } = await adminApi.pushStatus();
  if (!configured || !publicKey) return { kind: 'not-configured' };
  let subscription = await reg.pushManager.getSubscription();
  // מפתח שהשתנה בשרת מחייב רישום מחדש
  if (subscription) {
    const current = subscription.options.applicationServerKey;
    const expected = keyToBytes(publicKey);
    const same = current && new Uint8Array(current).every((b, i) => b === expected[i]) && current.byteLength === expected.length;
    if (!same) {
      await subscription.unsubscribe();
      subscription = null;
    }
  }
  subscription ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(publicKey) });
  await adminApi.savePushSubscription(subscription.toJSON());
  return { kind: 'on' };
}

export async function disablePush(): Promise<PushState> {
  const reg = await registration();
  const subscription = await reg?.pushManager.getSubscription();
  if (subscription) {
    await adminApi.deletePushSubscription(subscription.endpoint).catch(() => {});
    await subscription.unsubscribe();
  }
  return { kind: 'off' };
}

// ---------------------------------------------------------------------------
// התקנה כאפליקציה (Chrome/Edge/אנדרואיד). האירוע מגיע מוקדם, ולכן נתפס כבר בטעינת המודול.
// ---------------------------------------------------------------------------
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let installPrompt: InstallPromptEvent | null = null;
const installListeners = new Set<() => void>();

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    installPrompt = event as InstallPromptEvent;
    installListeners.forEach((listener) => listener());
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    installListeners.forEach((listener) => listener());
  });
}

export const canInstall = () => installPrompt !== null;

export function onInstallAvailabilityChange(listener: () => void) {
  installListeners.add(listener);
  return () => { installListeners.delete(listener); };
}

export async function promptInstall(): Promise<boolean> {
  if (!installPrompt) return false;
  await installPrompt.prompt();
  const { outcome } = await installPrompt.userChoice;
  installPrompt = null;
  installListeners.forEach((listener) => listener());
  return outcome === 'accepted';
}
