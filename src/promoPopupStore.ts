// ניהול מצב "נסגר" של פופאפ המבצע: שמירה ב-sessionStorage, כך שהפופאפ מופיע בכל כניסה חדשה לאתר,
// אבל לא חוזר במעבר בין דפים באותה כניסה אחרי שסגרו אותו. המפתח ייחודי למבצע הזה.
const STORAGE_KEY = 'cleanfry_promo_dec15_dismissed';
type Listener = (dismissed: boolean) => void;
const listeners = new Set<Listener>();

export function isPromoDismissed(): boolean {
  try {
    return sessionStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissPromo(): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, '1');
  } catch {
    // sessionStorage לא זמין - ממשיכים בלי לשמור, רק מעדכנים מאזינים
  }
  listeners.forEach((listener) => listener(true));
}

export function subscribePromoDismissed(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
