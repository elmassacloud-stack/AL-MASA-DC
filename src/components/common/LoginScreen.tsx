import React, { useState } from 'react';
import {
  Lock,
  Mail,
  Eye,
  EyeOff,
  AlertCircle,
  CheckCircle2,
  ShieldCheck,
  Sun,
  Moon,
  Loader2,
  ArrowLeft
} from 'lucide-react';
import {
  signInWithEmail,
  sendResetPasswordEmail,
  translateFirebaseAuthError
} from '../../services/firebase';

interface Props {
  darkMode: boolean;
  onToggleDarkMode: () => void;
  externalError?: string | null;
  onClearExternalError?: () => void;
  onRetryAuth?: () => void;
}

export const LoginScreen: React.FC<Props> = ({
  darkMode,
  onToggleDarkMode,
  externalError,
  onClearExternalError,
  onRetryAuth
}) => {
  const [emailInput, setEmailInput] = useState<string>('');
  const [passwordInput, setPasswordInput] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [isForgotMode, setIsForgotMode] = useState<boolean>(false);
  const [forgotEmail, setForgotEmail] = useState<string>('');
  const [forgotSentMsg, setForgotSentMsg] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const displayedError = errorMsg || externalError || null;

  const handleStandardLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (onClearExternalError) onClearExternalError();

    const email = emailInput.trim();
    if (!email) {
      setErrorMsg('يرجى إدخال البريد الإلكتروني.');
      return;
    }
    if (!passwordInput) {
      setErrorMsg('يرجى إدخال كلمة المرور.');
      return;
    }

    setIsLoading(true);
    try {
      await signInWithEmail(email, passwordInput);
      // Auth state listener in App.tsx handles profile resolution & navigation
    } catch (err) {
      setErrorMsg(translateFirebaseAuthError(err));
      setIsLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (onClearExternalError) onClearExternalError();

    const email = forgotEmail.trim();
    if (!email) {
      setErrorMsg('يرجى إدخال البريد الإلكتروني لإرسال رابط الاستعادة.');
      return;
    }

    setIsLoading(true);
    try {
      await sendResetPasswordEmail(email);
      setForgotSentMsg(true);
    } catch (err) {
      setErrorMsg(translateFirebaseAuthError(err));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[#E9EEF5] dark:bg-[#0B1018] text-slate-900 dark:text-slate-100 transition-colors relative overflow-hidden px-5 py-10">
      {/* Subtle Ambient Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,rgba(37,99,235,0.08),transparent_55%)] dark:bg-[radial-gradient(ellipse_at_top,rgba(37,99,235,0.12),transparent_55%)]"
      />

      {/* Minimal Top-Left Theme Toggle */}
      <button
        type="button"
        onClick={onToggleDarkMode}
        className="fixed top-5 left-5 z-20 inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-[#D8E1EE] shadow-xs text-xs font-semibold text-slate-700 dark:bg-[#131A26]/90 dark:hover:bg-[#1A2333] dark:border-slate-800 dark:text-slate-200 dark:shadow-none transition-colors cursor-pointer whitespace-nowrap shrink-0"
        aria-label={darkMode ? 'تفعيل الوضع النهاري' : 'تفعيل الوضع الليلي'}
        title={darkMode ? 'تفعيل الوضع النهاري' : 'تفعيل الوضع الليلي'}
      >
        {darkMode ? (
          <>
            <Sun className="w-4 h-4 text-amber-400" />
            <span>الوضع النهاري</span>
          </>
        ) : (
          <>
            <Moon className="w-4 h-4 text-blue-600" />
            <span>الوضع الليلي</span>
          </>
        )}
      </button>

      {/* Centered Minimal Login Container */}
      <main className="relative z-10 w-full max-w-[420px] flex flex-col items-center">
        {/* Brand Logo & Subtitle */}
        <div className="flex flex-col items-center text-center mb-9">
          <img
            src="/assets/aistudio/Generated_Image_December_25__2026_-_1_46PM_13d69df3.png"
            alt="TieMAS"
            className="hidden dark:block h-14 sm:h-16 w-auto max-w-[240px] object-contain select-none"
          />
          <img
            src="/assets/tiemas-logo-light.png"
            alt="TieMAS"
            className="block dark:hidden h-14 sm:h-16 w-auto max-w-[240px] object-contain select-none"
          />
          <p className="mt-3 text-sm sm:text-[15px] font-medium text-slate-600 dark:text-slate-400 text-balance">
            {isForgotMode
              ? 'استعادة كلمة المرور لحسابك المعتمد'
              : 'المنظومة المركزية لمتابعة المواقع والوثائق'}
          </p>
        </div>

        {/* Error Alert */}
        {displayedError && (
          <div
            role="alert"
            className="w-full mb-5 p-3.5 bg-red-50 dark:bg-red-950/70 border border-red-200 dark:border-red-800/80 rounded-xl text-red-700 dark:text-red-300 text-xs sm:text-sm font-medium flex items-start justify-between gap-3"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{displayedError}</span>
            </div>
            {onRetryAuth && (
              <button
                type="button"
                onClick={onRetryAuth}
                className="shrink-0 px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer transition-colors whitespace-nowrap"
              >
                إعادة المحاولة
              </button>
            )}
          </div>
        )}

        {/* Auth Form */}
        {isForgotMode ? (
          <form onSubmit={handleForgotPassword} className="w-full space-y-5">
            {forgotSentMsg ? (
              <div className="p-4 bg-emerald-50 dark:bg-emerald-950/70 border border-emerald-200 dark:border-emerald-800/80 rounded-xl text-emerald-800 dark:text-emerald-300 text-xs sm:text-sm flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  تم إرسال رابط استعادة كلمة المرور إلى بريدك الإلكتروني. يرجى مراجعة صندوق الوارد أو الرسائل غير المرغوب فيها.
                </span>
              </div>
            ) : (
              <div>
                <label className="block text-sm font-bold text-slate-700 dark:text-slate-200 mb-2">
                  البريد الإلكتروني
                </label>
                <div className="relative">
                  <input
                    type="email"
                    required
                    dir="ltr"
                    autoComplete="email"
                    placeholder="name@almasa.com"
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    className="w-full h-12 pr-11 pl-4 bg-white dark:bg-[#131A26] border border-[#CBD5E1] dark:border-slate-700/80 rounded-xl focus:ring-2 focus:ring-blue-500/35 focus:border-blue-500 focus:outline-none text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono text-right text-sm shadow-xs dark:shadow-none transition-colors"
                  />
                  <Mail className="w-[18px] h-[18px] text-slate-400 dark:text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
              </div>
            )}

            {!forgotSentMsg && (
              <button
                type="submit"
                disabled={isLoading}
                className="w-full h-12 bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white font-bold rounded-xl text-[15px] shadow-lg shadow-blue-600/25 dark:shadow-blue-600/30 flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-60"
              >
                {isLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>إرسال رابط الاستعادة</span>
              </button>
            )}

            <div className="text-center pt-1">
              <button
                type="button"
                onClick={() => {
                  setIsForgotMode(false);
                  setForgotSentMsg(false);
                  setErrorMsg(null);
                }}
                className="text-xs sm:text-sm font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                العودة لتسجيل الدخول
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleStandardLogin} className="w-full space-y-5">
            {/* Email Field */}
            <div>
              <label className="block text-sm font-bold text-slate-700 dark:text-slate-200 mb-2">
                البريد الإلكتروني
              </label>
              <div className="relative">
                <input
                  type="email"
                  required
                  dir="ltr"
                  autoComplete="email"
                  placeholder="name@almasa.com"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  className="w-full h-12 pr-11 pl-4 bg-white dark:bg-[#131A26] border border-[#CBD5E1] dark:border-slate-700/80 rounded-xl focus:ring-2 focus:ring-blue-500/35 focus:border-blue-500 focus:outline-none text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono text-right text-sm shadow-xs dark:shadow-none transition-colors"
                />
                <Mail className="w-[18px] h-[18px] text-slate-400 dark:text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>

            {/* Password Field */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-sm font-bold text-slate-700 dark:text-slate-200">
                  كلمة المرور
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setIsForgotMode(true);
                    setErrorMsg(null);
                    setForgotEmail(emailInput);
                  }}
                  className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 hover:underline cursor-pointer"
                >
                  نسيت كلمة المرور؟
                </button>
              </div>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  dir="ltr"
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  className="w-full h-12 pr-11 pl-11 bg-white dark:bg-[#131A26] border border-[#CBD5E1] dark:border-slate-700/80 rounded-xl focus:ring-2 focus:ring-blue-500/35 focus:border-blue-500 focus:outline-none text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono text-right text-sm shadow-xs dark:shadow-none transition-colors"
                />
                <Lock className="w-[18px] h-[18px] text-slate-400 dark:text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200 cursor-pointer transition-colors"
                >
                  {showPassword ? (
                    <EyeOff className="w-[18px] h-[18px]" />
                  ) : (
                    <Eye className="w-[18px] h-[18px]" />
                  )}
                </button>
              </div>
            </div>

            {/* Primary Submit Button */}
            <button
              type="submit"
              disabled={isLoading}
              className="w-full h-12 mt-1 bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white font-bold rounded-xl text-[15px] shadow-lg shadow-blue-600/25 dark:shadow-blue-600/30 flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-60"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>جاري التحقق من الحساب...</span>
                </>
              ) : (
                <>
                  <span>تسجيل الدخول</span>
                  <ArrowLeft className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        )}

        {/* Quiet Bottom Security Line */}
        <div className="mt-7 flex items-center justify-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400 text-center">
          <ShieldCheck className="w-4 h-4 text-amber-500 shrink-0" />
          <span>الدخول مقتصر على الحسابات المعتمدة من الإدارة فقط</span>
        </div>
      </main>
    </div>
  );
};
