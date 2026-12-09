import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Check, Copy, Snowflake, X } from 'lucide-react';
import { isPromoDismissed, dismissPromo, subscribePromoDismissed } from './promoPopupStore';
import { track } from './analytics';
import { btnPrimary } from './home/layout';

// מבצע החורף של דצמבר. הקופון DEC15 מוגדר בניהול הקופונים עם אותו תאריך סיום;
// אחרי התאריך הזה הפופאפ נעלם לבד, בלי צורך בפריסה נוספת.
const PROMO_CODE = 'DEC15';
const DEC_PROMO_END = new Date('2026-12-31T23:59:59+02:00');

// מיקום, גודל ומהירות של פתיתי השלג בחלק העליון
const SNOWFLAKES = [
  { left: '8%', size: 14, duration: 7, delay: 0 },
  { left: '22%', size: 10, duration: 9, delay: 2.5 },
  { left: '38%', size: 16, duration: 8, delay: 1 },
  { left: '55%', size: 11, duration: 10, delay: 3.5 },
  { left: '70%', size: 15, duration: 7.5, delay: 0.5 },
  { left: '86%', size: 12, duration: 9.5, delay: 2 }
];

/** העתקה ללוח, עם גיבוי לדפדפנים שבהם navigator.clipboard לא זמין (דפדפנים ישנים, דפדפנים בתוך אפליקציות) */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // ממשיכים לגיבוי
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

const PromoPopup = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const [dismissed, setDismissed] = useState(() => isPromoDismissed());
  const [visible, setVisible] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const codeRef = useRef<HTMLSpanElement>(null);
  const resetTimer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => subscribePromoDismissed(setDismissed), []);
  useEffect(() => () => clearTimeout(resetTimer.current), []);

  const expired = new Date() > DEC_PROMO_END;

  useEffect(() => {
    if (dismissed || expired) return;
    const timer = setTimeout(() => {
      setVisible(true);
      track('promo_popup_view', { promotion_id: PROMO_CODE });
    }, 1500);
    return () => clearTimeout(timer);
  }, [dismissed, expired]);

  const handleClose = () => {
    track('promo_popup_close', { promotion_id: PROMO_CODE });
    setVisible(false);
    dismissPromo();
  };

  const handleCopy = async () => {
    const ok = await copyText(PROMO_CODE);
    track('promo_popup_copy', { promotion_id: PROMO_CODE, success: ok });
    if (ok) {
      setCopyState('copied');
      clearTimeout(resetTimer.current);
      resetTimer.current = setTimeout(() => setCopyState('idle'), 2500);
    } else {
      // לא הצלחנו להעתיק: מסמנים את הקוד כדי שיהיה קל להעתיק ידנית
      setCopyState('failed');
      const node = codeRef.current;
      const selection = window.getSelection();
      if (node && selection) {
        const range = document.createRange();
        range.selectNodeContents(node);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    }
  };

  const handleOrder = () => {
    track('promo_popup_click', { promotion_id: PROMO_CODE });
    setVisible(false);
    dismissPromo();
    navigate(`/checkout?q=1&coupon=${PROMO_CODE}`);
  };

  if (dismissed || !visible || expired || location.pathname.startsWith('/checkout')) {
    return null;
  }

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 px-4 animate-fadeIn"
      onClick={handleClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="promo-title"
        className="cf-focus relative w-full max-w-sm overflow-hidden rounded-[32px] bg-white text-center font-display text-cf-navy shadow-2xl"
      >
        {/* חלק עליון חורפי */}
        <div className="relative h-[132px] overflow-hidden bg-gradient-to-b from-[#1e3a5f] via-[#3b6b9a] to-[#cfe3f3]" aria-hidden="true">
          {SNOWFLAKES.map((flake, i) => (
            <Snowflake
              key={i}
              className="cf-snowflake text-white"
              style={{ left: flake.left, width: flake.size, height: flake.size, animationDuration: `${flake.duration}s`, animationDelay: `${flake.delay}s` }}
            />
          ))}
          <div className="absolute inset-x-0 bottom-0 flex justify-center">
            <div className="mb-[-28px] flex h-[76px] w-[76px] items-center justify-center rounded-full bg-white shadow-lg">
              <Snowflake className="h-10 w-10 text-[#3b6b9a]" strokeWidth={1.75} />
            </div>
          </div>
        </div>

        <button
          onClick={handleClose}
          aria-label="סגור"
          className="absolute left-3 top-3 flex h-11 w-11 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/15 hover:text-white"
        >
          <X className="w-6 h-6" />
        </button>

        <div className="px-7 pb-7 pt-10">
          <p className="mx-auto mb-3 mt-0 inline-block rounded-full bg-[#e6f0f9] px-3.5 py-1.5 text-[13px] font-bold text-[#1e3a5f]">❄️ מבצע חורף · כל דצמבר</p>
          <h2 id="promo-title" className="mb-3 mt-0 text-[28px] font-black leading-tight">15% הנחה לחורף נקי</h2>
          <p className="mb-5 mt-0 text-[15px] leading-relaxed text-cf-body">
            ימים קרים, ערבים בבית והרבה טיגונים של חנוכה. את השמן מוצקים וזורקים בקלות, בלי לכלוך ובלי סתימות, עכשיו ב-15% הנחה על כל ההזמנה.
          </p>

          <div className="mb-4 rounded-[18px] border-2 border-dashed border-[#9ec3e3] bg-[#f3f8fc] py-3">
            <span ref={codeRef} className="select-all text-2xl font-black tracking-[0.2em]" dir="ltr">{PROMO_CODE}</span>
          </div>

          <button onClick={handleCopy} className={`${btnPrimary} w-full gap-2`}>
            {copyState === 'copied' ? <Check className="h-5 w-5" /> : <Copy className="h-5 w-5" />}
            {copyState === 'copied' ? 'הקוד הועתק ✓' : 'העתקת הקוד'}
          </button>
          <p role="status" aria-live="polite" className="mb-0 mt-2 min-h-[20px] text-sm font-bold text-cf-green-dark">
            {copyState === 'copied' && 'מדביקים בקופה בשדה "קוד קופון"'}
            {copyState === 'failed' && 'הקוד מסומן, אפשר להעתיק אותו ידנית'}
          </p>

          <button
            onClick={handleOrder}
            className="mt-1 inline-flex min-h-11 items-center justify-center px-3 text-[15px] font-bold text-cf-navy underline underline-offset-4 hover:text-cf-green-dark"
          >
            להזמנה עם ההנחה ←
          </button>
          <p className="mb-0 mt-2 text-xs text-cf-muted">בתוקף עד 31.12 · מצטרף להנחות הכמות</p>
        </div>
      </div>
    </div>
  );
};

export default PromoPopup;
