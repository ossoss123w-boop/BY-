import { useState } from 'react';
import { useResolvedMediaUrl } from '../hooks/useResolvedMediaUrl';

interface AvatarProps {
  src?: string;
  username: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  hasStory?: boolean;
  storySeen?: boolean;
  onClick?: () => void;
  className?: string;
}

const SIZE_MAP = {
  xs: 'w-6 h-6 text-[10px]',
  sm: 'w-8 h-8 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-16 h-16 text-lg',
  xl: 'w-20 h-20 md:w-36 md:h-36 text-2xl md:text-4xl',
};

export function Avatar({
  src,
  username,
  size = 'sm',
  hasStory = false,
  storySeen = false,
  onClick,
  className = '',
}: AvatarProps) {
  const [imgError, setImgError] = useState(false);
  const resolvedSrc = useResolvedMediaUrl(src);
  const initial = (username || 'O').charAt(0).toUpperCase();

  const inner = (
    <div
      className={`${SIZE_MAP[size]} rounded-full overflow-hidden bg-[#262626] flex items-center justify-center font-semibold text-[#F5F5F5] shrink-0 select-none ${className}`}
    >
      {resolvedSrc && !imgError ? (
        <img
          src={resolvedSrc}
          alt={username}
          loading="eager"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span className="bg-gradient-to-br from-[#262626] to-[#121212] w-full h-full flex items-center justify-center">
          {initial}
        </span>
      )}
    </div>
  );

  if (hasStory) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`rounded-full p-[2.5px] shrink-0 transition-transform active:scale-95 ${
          storySeen ? 'bg-[#363636]' : 'ig-story-ring'
        }`}
        aria-label={`Ver historia de ${username}`}
      >
        <div className="rounded-full p-[2px] bg-black">{inner}</div>
      </button>
    );
  }

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="rounded-full shrink-0 transition-opacity hover:opacity-90"
        aria-label={`Ver perfil de ${username}`}
      >
        {inner}
      </button>
    );
  }

  return inner;
}
