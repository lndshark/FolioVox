import React, { useState } from 'react';
import { BookOpen } from 'lucide-react';
import type { Book } from '../types.ts';

interface BookCoverProps {
  book: Pick<Book, 'title' | 'author' | 'coverUrl' | 'fallbackCover'>;
  className?: string;
  compact?: boolean;
}

const PALETTES = [
  'from-teal-900 via-teal-800 to-slate-900',
  'from-slate-800 via-slate-700 to-slate-950',
  'from-cyan-950 via-teal-900 to-slate-900',
  'from-zinc-800 via-stone-700 to-neutral-900',
];

function hashTitle(title: string): number {
  let h = 0;
  for (let i = 0; i < title.length; i++) {
    h = (h * 31 + title.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

export const BookCover: React.FC<BookCoverProps> = ({ book, className = '', compact = false }) => {
  const [failed, setFailed] = useState(false);
  const src = book.coverUrl || book.fallbackCover;
  const palette = PALETTES[hashTitle(book.title) % PALETTES.length];

  if (src && !failed) {
    return (
      <div className={`relative overflow-hidden bg-slate-200 dark:bg-slate-800 ${className}`}>
        <img
          src={src}
          alt={`Cover of ${book.title}`}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden bg-gradient-to-br ${palette} text-slate-100 flex flex-col justify-between ${
        compact ? 'p-2 items-center justify-center' : 'p-4'
      } ${className}`}
    >
      {compact ? (
        <BookOpen className="w-4 h-4 text-teal-200/80" />
      ) : (
        <>
          <div className="flex items-center justify-between text-[10px] tracking-wider text-teal-100/70">
            <span>EPUB</span>
            <BookOpen className="w-3.5 h-3.5" />
          </div>
          <div>
            <p className="font-serif text-base font-semibold leading-snug line-clamp-3 text-white">
              {book.title}
            </p>
            <p className="mt-1.5 text-xs text-teal-100/80 truncate">{book.author}</p>
          </div>
        </>
      )}
    </div>
  );
};
