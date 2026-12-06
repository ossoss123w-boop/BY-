import { useEffect, useRef, useState } from 'react';
import { Download, FileText, Music, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { useResolvedMediaUrl } from '../hooks/useResolvedMediaUrl';
import type { MediaItem } from '../types/social';

interface MediaRendererProps {
  item: MediaItem;
  aspectClass?: string;
  autoPlay?: boolean;
  onDoubleTap?: () => void;
  showHeartPop?: boolean;
  compact?: boolean;
  priority?: boolean;
}

export function MediaRenderer({
  item,
  aspectClass = 'aspect-[4/5]',
  autoPlay = false,
  onDoubleTap,
  showHeartPop = false,
  compact = false,
  priority = false,
}: MediaRendererProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastTapAtRef = useRef(0);
  const lastDoubleTapFiredAtRef = useRef(0);
  const [muted, setMuted] = useState(true);
  const [playing, setPlaying] = useState(autoPlay);
  const [imgFailed, setImgFailed] = useState(false);
  const resolvedUrl = useResolvedMediaUrl(item.url);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !resolvedUrl) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && autoPlay) {
            void vid.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
          } else if (!entry.isIntersecting) {
            vid.pause();
            setPlaying(false);
          }
        }
      },
      { threshold: 0.55 },
    );

    observer.observe(vid);
    return () => observer.disconnect();
  }, [autoPlay, resolvedUrl]);

  const togglePlay = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      void vid.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    } else {
      vid.pause();
      setPlaying(false);
    }
  };

  const toggleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    const vid = videoRef.current;
    if (!vid) return;
    vid.muted = !vid.muted;
    setMuted(vid.muted);
  };

  const triggerDoubleTap = () => {
    if (!onDoubleTap) return;
    const now = Date.now();
    if (now - lastDoubleTapFiredAtRef.current < 420) return;
    lastDoubleTapFiredAtRef.current = now;
    onDoubleTap();
  };

  const handlePointerTap = () => {
    if (!onDoubleTap) return;
    const now = Date.now();
    if (now - lastTapAtRef.current < 320) {
      lastTapAtRef.current = 0;
      triggerDoubleTap();
    } else {
      lastTapAtRef.current = now;
    }
  };

  return (
    <div
      className={`relative w-full ${aspectClass} bg-[#0A0A0A] overflow-hidden select-none flex items-center justify-center`}
      onDoubleClick={triggerDoubleTap}
      onTouchEnd={handlePointerTap}
    >
      {!resolvedUrl ? (
        <div className="w-full h-full bg-[#121212] animate-pulse" />
      ) : item.mediaType === 'image' && !imgFailed ? (
        <img
          src={resolvedUrl}
          alt={item.fileName}
          referrerPolicy="no-referrer"
          decoding="async"
          fetchPriority={priority ? 'high' : 'auto'}
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
          loading={priority ? 'eager' : 'lazy'}
        />
      ) : item.mediaType === 'video' ? (
        <>
          <video
            ref={videoRef}
            src={resolvedUrl}
            loop
            playsInline
            preload={priority ? 'auto' : 'metadata'}
            muted={muted}
            onClick={togglePlay}
            className="w-full h-full object-cover cursor-pointer"
          />
          {!playing && !compact && (
            <button
              type="button"
              onClick={togglePlay}
              aria-label="Reproducir vídeo"
              className="absolute inset-0 flex items-center justify-center bg-black/20 transition-opacity"
            >
              <span className="w-16 h-16 rounded-full bg-black/60 backdrop-blur-sm flex items-center justify-center text-white">
                <Play className="w-7 h-7 fill-white ml-0.5" />
              </span>
            </button>
          )}
          {!compact && (
            <div className="absolute bottom-3 right-3 flex items-center gap-2 z-10">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={playing ? 'Pausar' : 'Reproducir'}
                className="w-8 h-8 rounded-full bg-black/70 hover:bg-black/90 text-white flex items-center justify-center transition-colors"
              >
                {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
              </button>
              <button
                type="button"
                onClick={toggleMute}
                aria-label={muted ? 'Activar sonido' : 'Silenciar'}
                className="w-8 h-8 rounded-full bg-black/70 hover:bg-black/90 text-white flex items-center justify-center transition-colors"
              >
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
            </div>
          )}
        </>
      ) : item.mediaType === 'audio' ? (
        <div className="w-full h-full flex flex-col items-center justify-center p-6 bg-gradient-to-b from-[#1A1A1A] to-[#0B0B0B] text-center gap-4">
          <div className="w-16 h-16 rounded-full bg-[#262626] flex items-center justify-center text-[#F5F5F5]">
            <Music className="w-7 h-7" />
          </div>
          <p className="text-sm font-medium text-[#F5F5F5] max-w-xs truncate">{item.fileName}</p>
          {!compact && (
            <audio
              controls
              src={resolvedUrl}
              className="w-full max-w-xs accent-[#0095F6]"
            />
          )}
        </div>
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center p-6 bg-gradient-to-b from-[#161616] to-[#0A0A0A] text-center gap-4">
          <div className="w-16 h-16 rounded-2xl bg-[#262626] flex items-center justify-center text-[#F5F5F5]">
            <FileText className="w-7 h-7" />
          </div>
          <div className="space-y-1 max-w-xs">
            <p className="text-sm font-semibold text-[#F5F5F5] truncate">{item.fileName}</p>
            <p className="text-xs text-[#A8A8A8] truncate">{item.mimeType || 'Archivo compartido'}</p>
          </div>
          {!compact && (
            <a
              href={resolvedUrl}
              download={item.fileName}
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#262626] hover:bg-[#363636] text-xs font-semibold text-white transition-colors"
            >
              <Download className="w-4 h-4" />
              Descargar archivo
            </a>
          )}
        </div>
      )}

      {showHeartPop && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center z-20">
          <svg
            viewBox="0 0 24 24"
            className="w-24 h-24 text-white fill-white drop-shadow-2xl animate-ig-heart-pop"
          >
            <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
          </svg>
        </div>
      )}
    </div>
  );
}
