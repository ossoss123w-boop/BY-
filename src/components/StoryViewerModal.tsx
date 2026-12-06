import { ChevronLeft, ChevronRight, Download, FileText, Trash2, Volume2, VolumeX, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useResolvedMediaUrl } from '../hooks/useResolvedMediaUrl';
import { deleteStory, formatRelativeTimeEs } from '../lib/socialService';
import type { Member } from '../types/social';
import { Avatar } from './Avatar';
import type { StoryGroup } from './StoriesTray';

interface StoryViewerModalProps {
  groups: StoryGroup[];
  initialGroupIndex: number;
  currentMember: Member;
  onMarkSeen: (storyId: string) => void;
  onClose: () => void;
}

export function StoryViewerModal({
  groups,
  initialGroupIndex,
  currentMember,
  onMarkSeen,
  onClose,
}: StoryViewerModalProps) {
  const [groupIndex, setGroupIndex] = useState(initialGroupIndex);
  const [storyIndex, setStoryIndex] = useState(0);
  const [muted, setMuted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState(0);

  const currentGroup = groups[groupIndex];
  const currentStory = currentGroup?.stories[storyIndex];
  const resolvedMediaUrl = useResolvedMediaUrl(currentStory?.mediaUrl);

  useEffect(() => {
    if (currentStory) {
      onMarkSeen(currentStory.id);
    }
  }, [currentStory, onMarkSeen]);

  const goNext = useCallback(() => {
    if (!currentGroup) {
      onClose();
      return;
    }
    if (storyIndex + 1 < currentGroup.stories.length) {
      setStoryIndex((i) => i + 1);
      setProgress(0);
    } else if (groupIndex + 1 < groups.length) {
      setGroupIndex((g) => g + 1);
      setStoryIndex(0);
      setProgress(0);
    } else {
      onClose();
    }
  }, [currentGroup, groupIndex, groups.length, onClose, storyIndex]);

  const goPrev = useCallback(() => {
    if (storyIndex > 0) {
      setStoryIndex((i) => i - 1);
      setProgress(0);
    } else if (groupIndex > 0) {
      const prevGroup = groups[groupIndex - 1];
      setGroupIndex((g) => g - 1);
      setStoryIndex(Math.max(0, prevGroup.stories.length - 1));
      setProgress(0);
    }
  }, [groupIndex, groups, storyIndex]);

  useEffect(() => {
    if (!currentStory || paused || currentStory.mediaType === 'video') return;
    const durationMs = 5500;
    const intervalMs = 50;
    const step = (intervalMs / durationMs) * 100;

    const timer = window.setInterval(() => {
      setProgress((prev) => {
        if (prev + step >= 100) {
          window.clearInterval(timer);
          goNext();
          return 100;
        }
        return prev + step;
      });
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [currentStory, goNext, paused]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') goNext();
      if (e.key === 'ArrowLeft') goPrev();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goNext, goPrev, onClose]);

  if (!currentGroup || !currentStory) return null;

  const canDelete =
    currentStory.authorId === currentMember.uid || currentMember.role === 'admin';

  const handleDelete = async () => {
    setPaused(true);
    await deleteStory(currentStory.id);
    if (currentGroup.stories.length <= 1 && groups.length <= 1) {
      onClose();
    } else {
      goNext();
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#1A1A1A]/95 backdrop-blur-md flex items-center justify-center">
      {/* Top-left wordmark */}
      <div className="hidden md:block fixed top-5 left-6 font-wordmark text-2xl font-bold italic text-white">
        By Oussama
      </div>

      {/* Close button */}
      <button
        type="button"
        onClick={onClose}
        aria-label="Cerrar historia"
        className="fixed top-4 right-4 z-50 w-10 h-10 rounded-full bg-black/50 hover:bg-black/80 text-white flex items-center justify-center cursor-pointer"
      >
        <X className="w-6 h-6" />
      </button>

      {/* Desktop prev group arrow */}
      {groupIndex > 0 && (
        <button
          type="button"
          onClick={goPrev}
          aria-label="Historia anterior"
          className="hidden md:flex w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white items-center justify-center mr-4 cursor-pointer"
        >
          <ChevronLeft className="w-6 h-6" />
        </button>
      )}

      {/* Story Canvas */}
      <div
        className="relative w-full h-full md:w-[420px] md:h-[750px] md:max-h-[92vh] md:rounded-xl overflow-hidden bg-black shadow-2xl flex flex-col justify-between"
        style={{ backgroundColor: currentStory.bgColor || '#000000' }}
      >
        {/* Top segmented progress + header */}
        <div className="relative z-20 pt-3 px-3 pb-6 bg-gradient-to-b from-black/75 via-black/35 to-transparent space-y-2.5">
          <div className="flex items-center gap-1">
            {currentGroup.stories.map((st, idx) => (
              <div
                key={st.id}
                className="flex-1 h-[2.5px] bg-white/30 rounded-full overflow-hidden"
              >
                <div
                  className="h-full bg-white transition-all duration-75"
                  style={{
                    width:
                      idx < storyIndex
                        ? '100%'
                        : idx === storyIndex
                        ? `${progress}%`
                        : '0%',
                  }}
                />
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Avatar
                src={currentGroup.authorPhotoURL}
                username={currentGroup.authorUsername}
                size="sm"
              />
              <span className="text-sm font-semibold text-white truncate">
                {currentGroup.authorUsername}
              </span>
              <span className="text-xs text-white/70 shrink-0">
                {formatRelativeTimeEs(currentStory.createdAt)}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {currentStory.mediaType === 'video' && (
                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  aria-label={muted ? 'Activar sonido' : 'Silenciar'}
                  className="w-8 h-8 rounded-full bg-black/40 text-white flex items-center justify-center cursor-pointer"
                >
                  {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
              )}
              {canDelete && (
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  aria-label="Eliminar historia"
                  className="w-8 h-8 rounded-full bg-black/40 hover:bg-[#ED4956] text-white flex items-center justify-center transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Story Media Layer */}
        <div className="absolute inset-0 flex items-center justify-center">
          {!resolvedMediaUrl ? (
            <div className="w-full h-full bg-[#121212] animate-pulse" />
          ) : currentStory.mediaType === 'image' ? (
            <img
              src={resolvedMediaUrl}
              alt={currentStory.caption || 'Historia'}
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
            />
          ) : currentStory.mediaType === 'video' ? (
            <video
              src={resolvedMediaUrl}
              autoPlay
              playsInline
              muted={muted}
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                if (v.duration) setProgress((v.currentTime / v.duration) * 100);
              }}
              onEnded={goNext}
              className="w-full h-full object-contain"
            />
          ) : currentStory.mediaType === 'audio' ? (
            <div className="p-8 text-center space-y-4 z-20">
              <p className="text-sm font-medium text-white">Nota de audio</p>
              <audio src={resolvedMediaUrl} controls autoPlay className="w-64" />
            </div>
          ) : (
            <div className="p-8 text-center space-y-4 z-20">
              <FileText className="w-12 h-12 text-white mx-auto" />
              <a
                href={resolvedMediaUrl}
                download
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white text-black text-sm font-semibold"
              >
                <Download className="w-4 h-4" />
                Descargar archivo
              </a>
            </div>
          )}
        </div>

        {/* Tap zones for previous/next */}
        <div className="absolute inset-x-0 top-20 bottom-24 z-10 flex">
          <button
            type="button"
            onClick={goPrev}
            onMouseDown={() => setPaused(true)}
            onMouseUp={() => setPaused(false)}
            aria-label="Anterior"
            className="w-1/3 h-full cursor-pointer"
          />
          <div
            className="w-1/3 h-full"
            onMouseDown={() => setPaused(true)}
            onMouseUp={() => setPaused(false)}
          />
          <button
            type="button"
            onClick={goNext}
            onMouseDown={() => setPaused(true)}
            onMouseUp={() => setPaused(false)}
            aria-label="Siguiente"
            className="w-1/3 h-full cursor-pointer"
          />
        </div>

        {/* Bottom Caption Scrim */}
        {currentStory.caption && (
          <div className="relative z-20 px-5 py-6 bg-gradient-to-t from-black/85 via-black/45 to-transparent">
            <p className="text-sm text-white text-center leading-relaxed">
              {currentStory.caption}
            </p>
          </div>
        )}
      </div>

      {/* Desktop next group arrow */}
      {groupIndex + 1 < groups.length && (
        <button
          type="button"
          onClick={goNext}
          aria-label="Siguiente historia"
          className="hidden md:flex w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white items-center justify-center ml-4 cursor-pointer"
        >
          <ChevronRight className="w-6 h-6" />
        </button>
      )}
    </div>
  );
}
