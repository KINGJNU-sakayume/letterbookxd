import { Link, useLocation } from 'react-router-dom';
import { BarChart3, CalendarDays, Compass, Library, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { GlobalSearch } from './GlobalSearch';
import { SettingsLink } from './SettingsLink';

type Section = 'browse' | 'shelf' | 'log' | 'stats' | 'admin' | 'settings';

interface NavItem {
  section: Section;
  to: string;
  label: string;
  short: string;
  icon: LucideIcon;
}

const NAV: NavItem[] = [
  { section: 'browse', to: '/', label: '둘러보기', short: '둘러보기', icon: Compass },
  { section: 'shelf', to: '/bookshelf', label: '내 책장', short: '내 책장', icon: Library },
  { section: 'log', to: '/reading-log', label: '독서 기록', short: '기록', icon: CalendarDays },
  { section: 'stats', to: '/stats', label: '통계', short: '통계', icon: BarChart3 },
  // 이 기기 = 소유자이므로 관리 메뉴를 늘 보여 준다
  { section: 'admin', to: '/admin', label: '관리', short: '관리', icon: SlidersHorizontal },
];

/** 작품·시리즈·작가 상세는 '둘러보기' 아래에 있는 것으로 본다 */
function sectionOf(pathname: string): Section | null {
  if (pathname === '/' || /^\/(book|series|author)\//.test(pathname)) return 'browse';
  if (pathname.startsWith('/bookshelf')) return 'shelf';
  if (pathname.startsWith('/reading-log')) return 'log';
  if (pathname.startsWith('/stats')) return 'stats';
  if (pathname.startsWith('/admin')) return 'admin';
  if (pathname.startsWith('/settings')) return 'settings';
  return null;
}

export function Navbar() {
  const { pathname } = useLocation();
  const section = sectionOf(pathname);

  return (
    <>
      <a
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('main')?.focus({ preventScroll: false });
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-[100] focus:rounded focus:bg-ink focus:px-3 focus:py-2 focus:text-paper-raised"
      >
        본문으로 건너뛰기
      </a>
      <header className="sticky top-0 z-40 border-b border-line bg-paper">
        <div className="page-x flex h-14 items-center gap-8">
          <Link to="/" className="flex shrink-0 items-center text-[17px] font-semibold tracking-[-0.02em] text-ink coarse:min-h-11" aria-label="letterbookxd 처음으로">
            letterbookxd
          </Link>

          <nav aria-label="주요 메뉴" className="hidden h-full items-stretch gap-1 md:flex">
            {NAV.map((item) => {
              const active = section === item.section;
              return (
                <Link
                  key={item.section}
                  to={item.to}
                  aria-current={active ? 'page' : undefined}
                  className={`relative flex items-center px-3 text-[14px] transition-colors ${
                    active ? 'font-semibold text-ink' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {item.label}
                  {active && <span aria-hidden className="absolute bottom-[9px] left-1/2 h-[3px] w-[3px] -translate-x-1/2 rounded-full bg-ink" />}
                </Link>
              );
            })}
          </nav>

          <div className="ml-auto flex items-center gap-1">
            <GlobalSearch />
            <span aria-hidden className="mx-1 h-4 w-px bg-line max-md:hidden" />
            <SettingsLink current={section === 'settings'} />
          </div>
        </div>
      </header>

      <nav
        aria-label="주요 메뉴"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-paper pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <div className="grid grid-cols-5">
          {NAV.map((item) => {
            const active = section === item.section;
            const Icon = item.icon;
            return (
              <Link
                key={item.section}
                to={item.to}
                aria-current={active ? 'page' : undefined}
                className={`flex flex-col items-center gap-1 pb-2 pt-2.5 text-[11.5px] transition-colors ${
                  active ? 'font-semibold text-ink' : 'text-ink-faint'
                }`}
              >
                <Icon size={20} strokeWidth={active ? 2 : 1.6} aria-hidden />
                {item.short}
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
