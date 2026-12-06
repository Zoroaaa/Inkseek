import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { History, Search, Trash2, X } from 'lucide-react';
import { api } from '../../lib/api';
import { useReaderStore } from '../../stores/reader';
import { cn } from '../../lib/cn';

interface Suggestion {
  type: 'book' | 'author';
  text: string;
  slug: string;
}

export function SearchBar({
  defaultValue = '',
  size = 'md',
  autoFocus = false,
  className
}: {
  defaultValue?: string;
  size?: 'md' | 'lg';
  autoFocus?: boolean;
  className?: string;
}) {
  const navigate = useNavigate();
  const [value, setValue] = useState(defaultValue);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const requestId = useRef(0);
  const searchHistory = useReaderStore(state => state.searchHistory);
  const addSearchHistory = useReaderStore(state => state.addSearchHistory);
  const removeSearchHistory = useReaderStore(state => state.removeSearchHistory);
  const clearSearchHistory = useReaderStore(state => state.clearSearchHistory);

  useEffect(() => setValue(defaultValue), [defaultValue]);

  useEffect(() => {
    const keyword = value.trim();
    if (!keyword) {
      setSuggestions([]);
      return;
    }
    const current = ++requestId.current;
    const timer = setTimeout(async () => {
      try {
        const list = await api<Suggestion[]>(`/api/suggest?q=${encodeURIComponent(keyword)}`);
        if (requestId.current === current) {
          setSuggestions(list);
          setOpen(true);
        }
      } catch {
        if (requestId.current === current) setSuggestions([]);
      }
    }, 260);
    return () => clearTimeout(timer);
  }, [value]);

  function submit(override?: string) {
    const keyword = (override ?? value).trim();
    setOpen(false);
    if (keyword) addSearchHistory(keyword);
    navigate(keyword ? `/search?q=${encodeURIComponent(keyword)}` : '/search');
  }

  function choose(item: Suggestion) {
    setOpen(false);
    setValue(item.text);
    addSearchHistory(item.text);
    navigate(item.type === 'book' ? `/book/${item.slug}` : `/author/${item.slug}`);
  }

  const showHistory = open && !value.trim() && searchHistory.length > 0;
  const showSuggestions = open && Boolean(value.trim()) && suggestions.length > 0;

  return (
    <div className={cn('relative w-full', className)}>
      <div
        className={cn(
          'flex items-center gap-2 rounded-full border border-ink-900/15 bg-white/80 shadow-paper backdrop-blur transition focus-within:border-ink-700 focus-within:bg-white',
          size === 'lg' ? 'h-14 pl-5 pr-2' : 'h-11 pl-4 pr-1.5'
        )}
      >
        <Search className={cn('shrink-0 text-ink-300', size === 'lg' ? 'h-5 w-5' : 'h-4 w-4')} />
        <input
          value={value}
          autoFocus={autoFocus}
          onChange={event => setValue(event.target.value)}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={event => {
            if (event.key === 'Enter') submit();
            if (event.key === 'Escape') setOpen(false);
          }}
          placeholder="搜索书名、作者，例如：斗破苍穹"
          className={cn(
            'min-w-0 flex-1 bg-transparent outline-none placeholder:text-ink-300',
            size === 'lg' ? 'text-base' : 'text-sm'
          )}
          aria-label="搜索书名或作者"
        />
        {value ? (
          <button
            type="button"
            onClick={() => {
              setValue('');
              setSuggestions([]);
            }}
            className="rounded-full p-1 text-ink-300 hover:text-ink-700"
            aria-label="清空"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => submit()}
          className={cn('btn-primary shrink-0', size === 'lg' ? 'px-6 py-3' : 'btn-sm px-4')}
        >
          搜索
        </button>
      </div>

      {showSuggestions ? (
        <div className="absolute inset-x-0 top-[calc(100%+8px)] z-50 overflow-hidden rounded-2xl border border-ink-900/10 bg-paper shadow-lift">
          {suggestions.map(item => (
            <button
              key={`${item.type}-${item.slug}-${item.text}`}
              type="button"
              onMouseDown={event => event.preventDefault()}
              onClick={() => choose(item)}
              className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm transition hover:bg-white/70"
            >
              <span className="line-clamp-1 text-ink-900">{item.text}</span>
              <span className="shrink-0 text-[10px] uppercase tracking-wider text-ink-300">
                {item.type === 'book' ? '书名' : '作者'}
              </span>
            </button>
          ))}
        </div>
      ) : null}

      {showHistory ? (
        <div className="absolute inset-x-0 top-[calc(100%+8px)] z-50 overflow-hidden rounded-2xl border border-ink-900/10 bg-paper p-3 shadow-lift">
          <div className="mb-2 flex items-center justify-between px-1 text-[11px] text-ink-300">
            <span className="flex items-center gap-1">
              <History className="h-3 w-3" /> 最近搜索
            </span>
            <button
              type="button"
              onMouseDown={event => event.preventDefault()}
              onClick={clearSearchHistory}
              className="flex items-center gap-1 hover:text-ink-700"
            >
              <Trash2 className="h-3 w-3" /> 清空
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {searchHistory.map(item => (
              <span
                key={item}
                className="inline-flex items-center gap-1 rounded-full border border-ink-900/10 bg-white/60 pl-3 pr-1.5 py-1 text-xs text-ink-700"
              >
                <button
                  type="button"
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => {
                    setValue(item);
                    submit(item);
                  }}
                  className="hover:text-vermilion"
                >
                  {item}
                </button>
                <button
                  type="button"
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => removeSearchHistory(item)}
                  className="rounded-full p-0.5 text-ink-300 hover:text-ink-700"
                  aria-label={`删除历史 ${item}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
