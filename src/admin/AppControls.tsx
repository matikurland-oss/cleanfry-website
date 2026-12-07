// התקנת ממשק הניהול כאפליקציה + הפעלת התראות פוש על מכירות.
import React, { useEffect, useState } from 'react';
import { Bell, BellOff, Download, Share } from 'lucide-react';
import { adminApi } from './adminApi';
import {
  canInstall, disablePush, enablePush, getPushState, isIos, isStandalone, onInstallAvailabilityChange, promptInstall,
  type PushState
} from './pushClient';

const button = 'flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-bold whitespace-nowrap disabled:opacity-50';

export default function AppControls() {
  const [push, setPush] = useState<PushState | null>(null);
  const [installable, setInstallable] = useState(canInstall());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    getPushState().then(setPush).catch(() => setPush({ kind: 'unsupported' }));
    return onInstallAvailabilityChange(() => setInstallable(canInstall()));
  }, []);

  const run = async (action: () => Promise<PushState | void>, done?: string) => {
    setBusy(true);
    setMessage('');
    try {
      const next = await action();
      if (next) setPush(next);
      if (done) setMessage(done);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'שגיאה');
    } finally {
      setBusy(false);
    }
  };

  const showIosInstall = isIos() && !isStandalone();
  if (!push) return null;
  // אין מה להציג: דפדפן בלי תמיכה בהתראות ובלי אפשרות התקנה
  if (push.kind === 'unsupported' && !installable && !showIosInstall) return null;

  return (
    <section aria-label="אפליקציה והתראות" className="bg-white rounded-2xl border border-slate-100 p-3 sm:p-4 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {installable && (
          <button type="button" disabled={busy} onClick={() => run(async () => { await promptInstall(); })}
            className={`${button} bg-slate-800 text-white`}>
            <Download size={16} /> התקנת האפליקציה
          </button>
        )}

        {push.kind === 'off' && (
          <button type="button" disabled={busy} onClick={() => run(enablePush, 'ההתראות הופעלו. לחצו "שליחת התראת בדיקה" כדי לוודא.')}
            className={`${button} bg-green-600 text-white`}>
            <Bell size={16} /> הפעלת התראות על מכירות
          </button>
        )}

        {push.kind === 'on' && (
          <>
            <span className="flex items-center gap-1.5 text-sm font-bold text-green-700 bg-green-50 px-3 py-2 rounded-lg">
              <Bell size={16} /> התראות על מכירות פעילות
            </span>
            <button type="button" disabled={busy} onClick={() => run(async () => { await adminApi.sendTestPush(); }, 'נשלחה התראת בדיקה')}
              className={`${button} bg-white border border-slate-200 text-slate-700`}>
              שליחת התראת בדיקה
            </button>
            <button type="button" disabled={busy} onClick={() => run(disablePush, 'ההתראות כובו במכשיר הזה')}
              className={`${button} text-slate-500 hover:bg-slate-50`}>
              <BellOff size={16} /> כיבוי
            </button>
          </>
        )}
      </div>

      {showIosInstall && (
        <p className="text-sm text-slate-600 flex flex-wrap items-center gap-1">
          כדי להתקין באייפון ולקבל התראות: ב-Safari לוחצים על
          <Share size={15} className="inline text-blue-600" aria-label="שיתוף" />
          ואז "הוסף למסך הבית". אחר כך פותחים את האפליקציה מהמסך ומפעילים כאן התראות.
        </p>
      )}
      {push.kind === 'denied' && (
        <p className="text-sm text-amber-800 bg-amber-50 p-2 rounded-lg">
          ההתראות חסומות במכשיר הזה. אפשר לאשר אותן בהגדרות הדפדפן או הטלפון, תחת ההרשאות של האתר.
        </p>
      )}
      {push.kind === 'not-configured' && (
        <p className="text-sm text-slate-500">התראות על מכירות עוד לא הוגדרו בשרת.</p>
      )}
      {message && <p role="status" className="text-sm font-bold text-slate-700">{message}</p>}
    </section>
  );
}
