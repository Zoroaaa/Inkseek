import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoadingBlock } from './components/ui/State';
import { PublicLayout } from './components/layout/PublicLayout';
import { AdminLayout } from './components/layout/AdminLayout';
import { useAuthStatus } from './hooks/useAuth';
import { HomePage } from './pages/HomePage';

const SearchPage = lazy(() => import('./pages/SearchPage').then(module => ({ default: module.SearchPage })));
const BookPage = lazy(() => import('./pages/BookPage').then(module => ({ default: module.BookPage })));
const ReaderPage = lazy(() => import('./pages/ReaderPage').then(module => ({ default: module.ReaderPage })));
const CategoryPage = lazy(() => import('./pages/CategoryPage').then(module => ({ default: module.CategoryPage })));
const TagPage = lazy(() => import('./pages/TagPage').then(module => ({ default: module.TagPage })));
const AuthorPage = lazy(() => import('./pages/AuthorPage').then(module => ({ default: module.AuthorPage })));
const RankPage = lazy(() => import('./pages/RankPage').then(module => ({ default: module.RankPage })));
const AboutPage = lazy(() => import('./pages/AboutPage').then(module => ({ default: module.AboutPage })));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage').then(module => ({ default: module.NotFoundPage })));
const ShelfPage = lazy(() => import('./pages/ShelfPage').then(module => ({ default: module.ShelfPage })));
const LoginPage = lazy(() => import('./pages/LoginPage').then(module => ({ default: module.LoginPage })));
const AccountPage = lazy(() => import('./pages/AccountPage').then(module => ({ default: module.AccountPage })));

const AdminLoginPage = lazy(() =>
  import('./pages/admin/AdminLoginPage').then(module => ({ default: module.AdminLoginPage }))
);
const AdminSetupPage = lazy(() =>
  import('./pages/admin/AdminSetupPage').then(module => ({ default: module.AdminSetupPage }))
);
const DashboardPage = lazy(() =>
  import('./pages/admin/DashboardPage').then(module => ({ default: module.DashboardPage }))
);
const ImportsPage = lazy(() =>
  import('./pages/admin/ImportsPage').then(module => ({ default: module.ImportsPage }))
);
const AdminBooksPage = lazy(() =>
  import('./pages/admin/AdminBooksPage').then(module => ({ default: module.AdminBooksPage }))
);
const AdminBookEditPage = lazy(() =>
  import('./pages/admin/AdminBookEditPage').then(module => ({ default: module.AdminBookEditPage }))
);
const ReviewPage = lazy(() =>
  import('./pages/admin/ReviewPage').then(module => ({ default: module.ReviewPage }))
);
const DataIssuesPage = lazy(() =>
  import('./pages/admin/DataIssuesPage').then(module => ({ default: module.DataIssuesPage }))
);
const TaxonomyPage = lazy(() =>
  import('./pages/admin/TaxonomyPage').then(module => ({ default: module.TaxonomyPage }))
);
const SourcesPage = lazy(() =>
  import('./pages/admin/SourcesPage').then(module => ({ default: module.SourcesPage }))
);
const JobsPage = lazy(() => import('./pages/admin/JobsPage').then(module => ({ default: module.JobsPage })));
const SettingsPage = lazy(() =>
  import('./pages/admin/SettingsPage').then(module => ({ default: module.SettingsPage }))
);
const AuditPage = lazy(() => import('./pages/admin/AuditPage').then(module => ({ default: module.AuditPage })));
const AiAuditPage = lazy(() =>
  import('./pages/admin/AiAuditPage').then(module => ({ default: module.AiAuditPage }))
);
const HelpPage = lazy(() => import('./pages/admin/HelpPage').then(module => ({ default: module.HelpPage })));
const AdminUsersPage = lazy(() => import('./pages/admin/UsersPage').then(module => ({ default: module.UsersPage })));

function Page({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="grid min-h-screen place-items-center">
          <LoadingBlock label="正在加载页面" />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

function Standalone({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="grid min-h-screen place-items-center">
          <LoadingBlock label="正在加载后台" />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

function AdminGuard({ children }: { children: ReactNode }) {
  const auth = useAuthStatus();
  if (auth.isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper-deep">
        <LoadingBlock label="正在验证登录状态" />
      </div>
    );
  }
  if (auth.data?.setupRequired) return <Navigate to="/admin/setup" replace />;
  if (!auth.data?.authenticated) return <Navigate to="/admin/login" replace />;
  if (auth.data.user?.role !== 'admin') return <Navigate to="/" replace />;
  return <>{children}</>;
}

const router = createBrowserRouter([
  {
    path: '/',
    element: <PublicLayout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'search', element: <SearchPage /> },
      { path: 'book/:id', element: <BookPage /> },
      { path: 'category/:slug', element: <CategoryPage /> },
      { path: 'tag/:slug', element: <TagPage /> },
      { path: 'author/:id', element: <AuthorPage /> },
      { path: 'rank', element: <RankPage /> },
      { path: 'shelf', element: <ShelfPage /> },
      { path: 'login', element: <LoginPage /> },
      { path: 'account', element: <AccountPage /> },
      { path: 'about', element: <AboutPage /> },
      { path: '*', element: <NotFoundPage /> }
    ]
  },
  // 阅读页使用独立布局，不显示站点页头与页脚
  {
    path: '/read/:id/:chapter',
    element: (
      <Page>
        <ReaderPage />
      </Page>
    )
  },
  { path: '/admin/login', element: <Standalone><AdminLoginPage /></Standalone> },
  { path: '/admin/setup', element: <Standalone><AdminSetupPage /></Standalone> },
  {
    path: '/admin',
    element: (
      <AdminGuard>
        <AdminLayout />
      </AdminGuard>
    ),
    children: [
      { index: true, element: <DashboardPage /> },
      { path: 'import', element: <ImportsPage /> },
      { path: 'books', element: <AdminBooksPage /> },
      { path: 'books/:id', element: <AdminBookEditPage /> },
      { path: 'review', element: <ReviewPage /> },
      { path: 'data-issues', element: <DataIssuesPage /> },
      { path: 'taxonomy', element: <TaxonomyPage /> },
      { path: 'sources', element: <SourcesPage /> },
      { path: 'jobs', element: <JobsPage /> },
      { path: 'ai-audit', element: <AiAuditPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: 'users', element: <AdminUsersPage /> },
      { path: 'help', element: <HelpPage /> },
      { path: 'audit', element: <AuditPage /> }
    ]
  }
]);

export function App() {
  return (
    <ErrorBoundary>
      <RouterProvider router={router} />
    </ErrorBoundary>
  );
}
