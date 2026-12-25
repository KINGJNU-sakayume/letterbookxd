import { useState } from 'react';

interface BookCoverProps {
  src?: string | null;
  alt: string;
  /** 표지가 없을 때 대신 적을 제목·저자 */
  title?: string;
  author?: string;
  className?: string;
  aspectRatio?: 'portrait' | 'square';
  loading?: 'lazy' | 'eager';
}

export function BookCover({
  src,
  alt,
  title,
  author,
  className = '',
  aspectRatio = 'portrait',
  loading = 'lazy',
}: BookCoverProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const aspectClass = aspectRatio === 'portrait' ? 'aspect-[2/3]' : 'aspect-square';
  const showImage = !!src && failedSrc !== src;
  const label = title ?? alt;

  return (
    <div className={`book-cover ${aspectClass} ${className}`}>
      {showImage ? (
        <img
          src={src}
          alt={alt}
          loading={loading}
          decoding="async"
          draggable={false}
          onLoad={() => setLoadedSrc(src)}
          onError={() => setFailedSrc(src)}
          className={`h-full w-full object-cover transition-opacity duration-300 ${loadedSrc === src ? 'opacity-100' : 'opacity-0'}`}
        />
      ) : (
        <div className="cover-fallback" role="img" aria-label={alt}>
          <span className="cover-fallback-title">{label}</span>
          {author && <span className="cover-fallback-author">{author}</span>}
        </div>
      )}
    </div>
  );
}
