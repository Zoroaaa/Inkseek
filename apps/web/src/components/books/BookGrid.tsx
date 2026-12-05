import type { BookSummary } from '@inkseek/shared';
import { BookCard } from './BookCard';
import { cn } from '../../lib/cn';

export function BookGrid({
  books,
  className,
  showStatus = false
}: {
  books: BookSummary[];
  className?: string;
  showStatus?: boolean;
}) {
  return (
    <div className={cn('grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6', className)}>
      {books.map(book => (
        <BookCard key={book.id} book={book} showStatus={showStatus} />
      ))}
    </div>
  );
}
