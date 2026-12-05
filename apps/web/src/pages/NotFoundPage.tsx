import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <div className="container-page flex min-h-[60vh] flex-col items-center justify-center py-16 text-center">
      <p className="eyebrow">404</p>
      <h1 className="display mt-3 text-5xl font-bold text-ink-900">这一页，书里没有。</h1>
      <p className="mt-4 text-sm text-ink-300">链接可能已失效，或者这本书还没有入库。</p>
      <div className="mt-8 flex gap-3">
        <Link to="/" className="btn-primary">返回首页</Link>
        <Link to="/search" className="btn-ghost">去搜索</Link>
      </div>
    </div>
  );
}
