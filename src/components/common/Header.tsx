import React, { useState, useRef, useEffect } from 'react';
import {
  Bell,
  Sun,
  Moon,
  SlidersHorizontal,
  UserCheck,
  LogOut,
  Share2,
  Users,
  MoreVertical,
  UserCircle2,
  Menu
} from 'lucide-react';
import { UserProfile, AppNotification } from '../../types';
import {
  QUICK_HEADER_BRAND_SWATCHES,
  normalizeHexColor
} from '../../utils/brandTheme';
import { isViewOnlyUser } from '../../utils/accessControl';

interface Props {
  currentUser: UserProfile;
  activeTab: string;
  onNavigateTab: (tabId: string) => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  brandColor?: string;
  onSelectBrandColor?: (hex: string) => void;
  onOpenNotifications: () => void;
  onOpenSettings: () => void;
  onLogout: () => void;
  onOpenShare?: () => void;
  notifications: AppNotification[];
  searchSlot?: React.ReactNode;
  onOpenMobileMenu?: () => void;
}

export const Header: React.FC<Props> = ({
  currentUser,
  activeTab,
  onNavigateTab,
  darkMode,
  onToggleDarkMode,
  brandColor,
  onSelectBrandColor,
  onOpenNotifications,
  onOpenSettings,
  onLogout,
  onOpenShare,
  notifications,
  searchSlot,
  onOpenMobileMenu
}) => {
  const normalizedBrand = normalizeHexColor(brandColor);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);

  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const isAdmin = currentUser.role === 'admin';
  const isViewOnly = isViewOnlyUser(currentUser);
  const formattedDisplayName = currentUser.displayName.replace(
    /\bDC\b(?!\s+MANAGER)/gi,
    'DC MANAGER'
  );

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (mobileMenuRef.current && !mobileMenuRef.current.contains(e.target as Node)) {
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [mobileMenuOpen]);

  return (
    <header className="sticky top-0 z-40 bg-white dark:bg-[#101319]/92 dark:backdrop-blur-md border-b border-[#D8E1EE] dark:border-[#252A35] shadow-[0_2px_10px_-4px_rgba(15,23,42,0.08)] dark:shadow-[0_4px_18px_-10px_rgba(0,0,0,0.75)] transition-colors">
      <div className="w-full px-2.5 sm:px-5 lg:px-6 h-13 sm:h-16 flex items-center justify-between gap-1.5 sm:gap-3">
        {/* Mobile Sidebar Toggle + Logo and Department Brand */}
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1 md:flex-none md:shrink-0 overflow-hidden">
          {onOpenMobileMenu && (
            <button
              type="button"
              onClick={onOpenMobileMenu}
              aria-label="فتح القائمة الجانبية"
              title="القائمة"
              className="lg:hidden w-9 h-9 flex items-center justify-center rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#1A1B1F] dark:hover:bg-[#2A2B30] border border-slate-200/80 dark:border-[#2A2B30] text-slate-700 dark:text-[#F4F4F6] transition-colors touch-manipulation shrink-0 cursor-pointer"
            >
              <Menu className="w-[18px] h-[18px]" />
            </button>
          )}
          {/* Dark Mode: New Transparent TieMAS Brand Logo */}
          <div className="hidden dark:flex items-center gap-2 sm:gap-2.5 min-w-0 overflow-hidden">
            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <img
                  src="/assets/aistudio/Generated_Image_December_25__2026_-_1_46PM_13d69df3.png"
                  alt="TieMAS"
                  className="h-7 sm:h-9 2xl:h-11 w-auto max-w-[110px] sm:max-w-[140px] 2xl:max-w-[165px] object-contain object-right shrink-0 select-none"
                />
                <span
                  dir="ltr"
                  className={`hidden 2xl:inline-flex font-mono text-xs px-2 py-0.5 rounded-full font-semibold shrink-0 whitespace-nowrap ${
                    isAdmin
                      ? 'bg-[#F5B301]/15 text-[#F1F5F9] border border-[#F5B301]/45'
                      : 'bg-blue-950/60 text-blue-300 border border-blue-800/70'
                  }`}
                >
                  DC DEPARTMENT
                </span>
              </div>
              <span
                dir="ltr"
                className={`2xl:hidden block font-mono text-[8.5px] sm:text-[10px] font-bold tracking-wide leading-tight truncate text-right -mt-0.5 ${
                  isAdmin ? 'text-[#E2E8F0]' : 'text-blue-300'
                }`}
              >
                DC DEPARTMENT
              </span>
              <p className="text-[11px] text-[#A1A1AA] hidden 2xl:block mt-0.5 font-medium truncate">
                منظومة متابعة المواقع وإدارة مراقبة الوثائق
              </p>
            </div>
          </div>

          {/* Light Mode: New Transparent TieMAS Brand Logo */}
          <div className="flex dark:hidden items-center gap-2 sm:gap-2.5 min-w-0 overflow-hidden">
            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <img
                  src="/assets/tiemas-logo-light.png"
                  alt="TieMAS"
                  className="h-7 sm:h-9 2xl:h-11 w-auto max-w-[110px] sm:max-w-[140px] 2xl:max-w-[165px] object-contain object-right shrink-0 select-none"
                />
                <span
                  dir="ltr"
                  className={`hidden 2xl:inline-flex font-mono text-xs px-2 py-0.5 rounded-full font-semibold shrink-0 whitespace-nowrap ${
                    isAdmin
                      ? 'bg-[#F5B301]/14 text-slate-900 border border-[#F5B301]/40'
                      : 'bg-blue-50 text-blue-700 border border-blue-200'
                  }`}
                >
                  DC DEPARTMENT
                </span>
              </div>
              <span
                dir="ltr"
                className={`2xl:hidden block font-mono text-[8.5px] sm:text-[10px] font-bold tracking-wide leading-tight truncate text-right -mt-0.5 ${
                  isAdmin ? 'text-slate-800' : 'text-blue-700'
                }`}
              >
                DC DEPARTMENT
              </span>
              <p className="text-[11px] text-slate-600 hidden 2xl:block mt-0.5 font-medium truncate">
                منظومة متابعة المواقع وإدارة مراقبة الوثائق
              </p>
            </div>
          </div>
        </div>

        {/* Global Search Slot (single mounted instance for desktop input + mobile trigger) */}
        {searchSlot}

        {/* Action Controls, Notifications & User Session */}
        <div className="flex items-center gap-0.5 sm:gap-1.5 shrink-0">
          {/* Quick Theme Color / Style Switcher */}
          {onSelectBrandColor && (
            <div
              className="hidden 2xl:flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-slate-100/90 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 shrink-0"
              role="group"
              aria-label="تبديل لون وستايل الواجهة"
              title="تبديل لون وستايل الواجهة"
            >
              {QUICK_HEADER_BRAND_SWATCHES.map((swatch) => {
                const isActive = normalizedBrand === swatch.hex;
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    onClick={() => onSelectBrandColor(swatch.hex)}
                    title={swatch.nameAr}
                    aria-label={swatch.nameAr}
                    aria-pressed={isActive}
                    className={`w-4 h-4 rounded-full transition-transform cursor-pointer shrink-0 ${
                      isActive
                        ? 'scale-115 ring-2 ring-offset-2 ring-slate-800 dark:ring-white dark:ring-offset-slate-800 shadow-xs'
                        : 'opacity-80 hover:opacity-100 hover:scale-110'
                    }`}
                    style={{ backgroundColor: swatch.hex }}
                  />
                );
              })}
            </div>
          )}

          {/* Notifications Bell */}
          <button
            type="button"
            onClick={onOpenNotifications}
            className="relative w-9 h-9 flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700 transition-colors touch-manipulation shrink-0 cursor-pointer"
            aria-label="التنبيهات"
            title="التنبيهات والإشعارات"
          >
            <Bell className="w-[18px] h-[18px] sm:w-5 sm:h-5" />
            {unreadCount > 0 && (
              <span
                dir="ltr"
                className="absolute -top-0.5 -left-0.5 min-w-[16px] h-[16px] sm:min-w-[18px] sm:h-[18px] px-1 bg-red-600 text-white text-[9px] sm:text-[10px] font-bold rounded-full flex items-center justify-center shadow-xs tabular-nums leading-none"
              >
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>

          {/* Dark / Light Mode Toggle */}
          <button
            type="button"
            onClick={onToggleDarkMode}
            className="w-9 h-9 flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700 transition-colors touch-manipulation shrink-0 cursor-pointer"
            aria-label={darkMode ? 'الوضع النهاري' : 'الوضع الليلي'}
            title={darkMode ? 'تفعيل الوضع النهاري' : 'تفعيل الوضع الليلي'}
          >
            {darkMode ? <Sun className="w-[18px] h-[18px] sm:w-5 sm:h-5 text-slate-200" /> : <Moon className="w-[18px] h-[18px] sm:w-5 sm:h-5" />}
          </button>

          {/* Desktop/Tablet Settings Trigger */}
          <button
            type="button"
            onClick={onOpenSettings}
            className="hidden sm:flex w-9 h-9 items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors touch-manipulation shrink-0 cursor-pointer"
            aria-label="الإعدادات وتفضيلات الإشعارات"
            title={isAdmin ? 'الإعدادات وتفضيلات الإشعارات' : 'تفضيلات الإشعارات'}
          >
            <SlidersHorizontal className="w-5 h-5" />
          </button>

          {/* Desktop/Tablet Share App URL Trigger */}
          {onOpenShare && (
            <button
              type="button"
              onClick={onOpenShare}
              className="hidden sm:flex w-9 h-9 items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors touch-manipulation cursor-pointer shrink-0"
              aria-label="رابط التطبيق والمشاركة"
              title="مشاركة رابط التطبيق مع مهندسي المواقع"
            >
              <Share2 className="w-4 h-4" />
            </button>
          )}

          <div className="h-6 w-px bg-slate-200 dark:bg-[#2A2B30] mx-0.5 hidden md:block" />

          {/* Current User Profile Button (Desktop/Tablet) */}
          <button
            type="button"
            onClick={() => onNavigateTab('profile')}
            className={`hidden md:flex items-center gap-2 py-1 px-2 rounded-xl border transition-all shrink-0 cursor-pointer touch-manipulation ${
              activeTab === 'profile'
                ? isAdmin
                  ? 'bg-[#F5B301]/14 dark:bg-[#F5B301]/15 border-[#F5B301]/50 dark:border-[#F5B301]/45 ring-1 ring-[#F5B301]/30'
                  : 'bg-blue-50 dark:bg-blue-950/50 border-blue-400 dark:border-blue-800/80 ring-1 ring-blue-500/30 dark:ring-blue-500/30'
                : 'bg-slate-50 dark:bg-[#13161C] border-slate-200 dark:border-[#252A35] hover:bg-slate-100 dark:hover:bg-[#1A1E26]'
            }`}
            title="فتح ملفي الشخصي وتعديل البيانات وكلمة المرور"
          >
            <div
              className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 overflow-hidden border ${
                isAdmin
                  ? 'bg-[#F5B301]/15 dark:bg-[#F5B301]/18 text-slate-900 dark:text-[#F1F5F9] border-[#F5B301]/40 dark:border-[#F5B301]/40'
                  : 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200/70 dark:border-blue-800/60'
              }`}
            >
              {currentUser.photoUrl ? (
                <img
                  src={currentUser.photoUrl}
                  alt={formattedDisplayName}
                  className="w-full h-full object-cover"
                />
              ) : (
                <UserCheck className="w-4 h-4" />
              )}
            </div>
            <div className="hidden xl:block text-right leading-tight">
              <div className="text-xs font-bold text-slate-800 dark:text-[#F4F4F6] truncate max-w-[130px] 2xl:max-w-[180px]">
                {formattedDisplayName}
              </div>
              <div className="text-[11px] text-slate-600 dark:text-[#A3A6B0] font-medium truncate max-w-[140px] 2xl:max-w-[200px] flex items-center gap-1.5">
                <span className="truncate">
                  {currentUser.jobTitle || (isAdmin ? 'مسؤول النظام (Admin)' : 'مهندس موقع')}
                </span>
                {isViewOnly && (
                  <span
                    dir="ltr"
                    className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-[#1E2027] text-slate-800 dark:text-[#D6D8DE] border border-slate-300 dark:border-[#363944] font-mono text-[9px] font-extrabold shrink-0"
                  >
                    VIEW
                  </span>
                )}
              </div>
            </div>
          </button>

          {/* Desktop/Tablet Logout Button */}
          <button
            type="button"
            onClick={onLogout}
            className="hidden sm:flex w-9 h-9 items-center justify-center rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/60 transition-colors shrink-0 cursor-pointer"
            title="تسجيل الخروج من الحساب"
            aria-label="تسجيل الخروج"
          >
            <LogOut className="w-4 h-4 shrink-0" />
          </button>

          {/* Mobile / Android Overflow Menu (Zero header crowding on 360px screens) */}
          <div ref={mobileMenuRef} className="relative sm:hidden">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              className={`w-9 h-9 flex items-center justify-center rounded-xl transition-colors touch-manipulation cursor-pointer ${
                mobileMenuOpen || activeTab === 'profile'
                  ? 'bg-blue-50 dark:bg-[#24262D] text-blue-600 dark:text-[#F8F9FA] dark:border dark:border-[#3F434F]'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700'
              }`}
              aria-label="قائمة الحساب والإعدادات"
              aria-expanded={mobileMenuOpen}
            >
              <MoreVertical className="w-[18px] h-[18px]" />
            </button>

            {mobileMenuOpen && (
              <div className="absolute left-0 mt-2 w-64 rounded-2xl bg-white dark:bg-[#131417] border border-slate-200 dark:border-[#2A2B30] shadow-2xl dark:shadow-none overflow-hidden z-50">
                {/* User Account Card (tappable to open profile) */}
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onNavigateTab('profile');
                  }}
                  className="w-full px-3.5 py-3 bg-slate-50 dark:bg-[#15161A] hover:bg-slate-100 dark:hover:bg-[#1A1B1F] border-b border-slate-100 dark:border-[#2A2B30] flex items-center gap-2.5 text-right transition-colors cursor-pointer"
                >
                  <div className="w-9 h-9 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 flex items-center justify-center shrink-0 overflow-hidden border border-blue-200/70 dark:border-blue-800/70">
                    {currentUser.photoUrl ? (
                      <img
                        src={currentUser.photoUrl}
                        alt={formattedDisplayName}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <UserCheck className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 text-right">
                    <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {formattedDisplayName}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate flex items-center gap-1.5">
                      <span className="truncate">
                        {currentUser.jobTitle || (isAdmin ? 'مسؤول النظام (Admin)' : 'مهندس موقع')}
                      </span>
                      {isViewOnly && (
                        <span
                          dir="ltr"
                          className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-mono text-[9px] font-extrabold shrink-0"
                        >
                          VIEW
                        </span>
                      )}
                    </div>
                  </div>
                </button>

                {/* Menu Actions */}
                <div className="p-1.5 space-y-0.5 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onNavigateTab('profile');
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl cursor-pointer ${
                      activeTab === 'profile'
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200'
                    }`}
                  >
                    <UserCircle2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span>ملفي الشخصي وكلمة المرور</span>
                  </button>

                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        onNavigateTab('users');
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 cursor-pointer"
                    >
                      <Users className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                      <span>إدارة المستخدمين</span>
                    </button>
                  )}

                  {onSelectBrandColor && (
                    <div className="px-3 py-2 border-y border-slate-100 dark:border-slate-800 my-1 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
                        لون الواجهة
                      </span>
                      <div className="flex items-center gap-1.5">
                        {QUICK_HEADER_BRAND_SWATCHES.map((swatch) => {
                          const isActive = normalizedBrand === swatch.hex;
                          return (
                            <button
                              key={`mob-${swatch.id}`}
                              type="button"
                              onClick={() => {
                                onSelectBrandColor(swatch.hex);
                              }}
                              title={swatch.nameAr}
                              aria-label={swatch.nameAr}
                              aria-pressed={isActive}
                              className={`w-4 h-4 rounded-full cursor-pointer ${
                                isActive
                                  ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-white dark:ring-offset-slate-900'
                                  : 'opacity-80'
                              }`}
                              style={{ backgroundColor: swatch.hex }}
                            />
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onOpenSettings();
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 cursor-pointer"
                  >
                    <SlidersHorizontal className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                    <span>{isAdmin ? 'الإعدادات وتفضيلات الإشعارات' : 'تفضيلات الإشعارات'}</span>
                  </button>

                  {onOpenShare && (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        onOpenShare();
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 cursor-pointer"
                    >
                      <Share2 className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                      <span>مشاركة رابط التطبيق</span>
                    </button>
                  )}

                  <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onLogout();
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 active:bg-rose-100 cursor-pointer"
                  >
                    <LogOut className="w-4 h-4 shrink-0" />
                    <span>تسجيل الخروج</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
