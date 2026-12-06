import { Suspense, useEffect } from 'react';
import { Outlet, useLocation, useNavigationType } from 'react-router-dom';
import { LoadingBlock } from '../ui/State';
import { SiteHeader } from './SiteHeader';
import { SiteFooter } from './SiteFooter';

function ScrollToTop() {
  const location = useLocation();
  const navigationType = useNavigationType();
  useEffect(() => {
    // 浏览器前进/后退交给原生滚动恢复，避免返回列表时被强制拉回顶部。
    if (navigationType === 'POP') return;
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [location.pathname, navigationType]);
  return null;
}

export function PublicLayout() {
  return (
    <div className="flex min-h-screen flex-col">
      <ScrollToTop />
      <SiteHeader />
      <main className="flex-1">
        <Suspense
          fallback={
            <div className="grid min-h-[50vh] place-items-center">
              <LoadingBlock label="正在加载页面" />
            </div>
          }
        >
          <Outlet />
        </Suspense>
      </main>
      <SiteFooter />
    </div>
  );
}
