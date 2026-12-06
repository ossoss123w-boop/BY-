import {
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileText,
  Heart,
  MessageCircle,
  Pause,
  Play,
  Send,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { useResolvedMediaUrl } from '../hooks/useResolvedMediaUrl';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  addStoryComment,
  deleteStory,
  deleteStoryComment,
  formatRelativeTimeEs,
  recordStoryView,
  sendStoryReaction,
  toggleStoryLike,
} from '../lib/socialService';
import {
  SCHEMA_LIMITS,
  type Member,
  type StoryComment,
  type StoryLike,
  type StoryView,
} from '../types/social';
import { Avatar } from './Avatar';
import type { StoryGroup } from './StoriesTray';

const QUICK_EMOJIS = ['🔥', '😂', '😍', '👏', '💀'];

interface StoryViewerModalProps {
  groups: StoryGroup[];
  initialGroupIndex: number;
  currentMember: Member;
  onMarkSeen: (storyId: string) => void;
  onOpenProfile?: (uid: string) => void;
  onClose: () => void;
}

export function StoryViewerModal({
  groups,
  initialGroupIndex,
  currentMember,
  onMarkSeen,
  onOpenProfile,
  onClose,
}: StoryViewerModalProps) {
  const [groupIndex, setGroupIndex] = useState(initialGroupIndex);
  const [storyIndex, setStoryIndex] = useState(0);
  const [muted, setMuted] = useState(false);
  const [manualPaused, setManualPaused] = useState(false);
  const [holdPaused, setHoldPaused] = useState(false);
  const [typingFocused, setTypingFocused] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [viewersOpen, setViewersOpen] = useState(false);
  const [progress, setProgress] = useState(0);

  const [comments, setComments] = useState<StoryComment[]>([]);
  const [views, setViews] = useState<StoryView[]>([]);
  const [likes, setLikes] = useState<StoryLike[]>([]);
  const [commentText, setCommentText] = useState('');
  const [sendingComment, setSendingComment] = useState(false);
  const [burstEmoji, setBurstEmoji] = useState<string | null>(null);

  const currentGroup = groups[groupIndex];
  const currentStory = currentGroup?.stories[storyIndex];
  const resolvedMediaUrl = useResolvedMediaUrl(currentStory?.mediaUrl);

  const isPaused =
    manualPaused || holdPaused || typingFocused || commentsOpen || viewersOpen;

  useEffect(() => {
    if (currentStory) {
      onMarkSeen(currentStory.id);
      void recordStoryView(currentStory, currentMember);
    }
  }, [currentMember, currentStory, onMarkSeen]);

  useEffect(() => {
    if (!currentStory?.id) return;
    const storyId = currentStory.id;

    const unsubComments = onSnapshot(
      query(
        collection(db, 'stories', storyId, 'comments'),
        where('visibility', '==', 'circle'),
        limit(100),
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as StoryComment)
          .sort((a, b) => (a.createdAt?.toMillis?.() ?? 0) - (b.createdAt?.toMillis?.() ?? 0));
        setComments(list);
      },
      (err) =>
        handleFirestoreError(err, OperationType.LIST, `stories/${storyId}/comments`),
    );

    const unsubViews = onSnapshot(
      query(
        collection(db, 'stories', storyId, 'views'),
        where('visibility', '==', 'circle'),
        limit(100),
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as StoryView)
          .sort((a, b) => (b.viewedAt?.toMillis?.() ?? 0) - (a.viewedAt?.toMillis?.() ?? 0));
        setViews(list);
      },
      () => {
        // Ignore if rules haven't been republished yet
      },
    );

    const unsubLikes = onSnapshot(
      query(
        collection(db, 'stories', storyId, 'likes'),
        where('visibility', '==', 'circle'),
        limit(100),
      ),
      (snap) => {
        setLikes(snap.docs.map((d) => d.data() as StoryLike));
      },
      () => {
        // Ignore if rules haven't been republished yet
      },
    );

    return () => {
      unsubComments();
      unsubViews();
      unsubLikes();
    };
  }, [currentStory?.id]);

  const goNext = useCallback(() => {
    setCommentsOpen(false);
    setViewersOpen(false);
    setCommentText('');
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
    setCommentsOpen(false);
    setViewersOpen(false);
    setCommentText('');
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
    if (!currentStory || isPaused || currentStory.mediaType === 'video') return;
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
  }, [currentStory, goNext, isPaused]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (commentsOpen) setCommentsOpen(false);
        else if (viewersOpen) setViewersOpen(false);
        else onClose();
        return;
      }
      if (typingFocused || commentsOpen || viewersOpen) return;
      if (e.key === 'ArrowRight') goNext();
      if (e.key === 'ArrowLeft') goPrev();
      if (e.key === ' ') {
        e.preventDefault();
        setManualPaused((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [commentsOpen, goNext, goPrev, onClose, typingFocused, viewersOpen]);

  if (!currentGroup || !currentStory) return null;

  const isAuthor = currentStory.authorId === currentMember.uid;
  const canSeeViewers = isAuthor || currentMember.role === 'admin';
  const canDelete = isAuthor || currentMember.role === 'admin';
  const likedByMe = likes.some((l) => l.userId === currentMember.uid);
  const likerIds = new Set(likes.map((l) => l.userId));

  const handleDelete = async () => {
    setManualPaused(true);
    await deleteStory(currentStory.id);
    if (currentGroup.stories.length <= 1 && groups.length <= 1) {
      onClose();
    } else {
      goNext();
    }
  };

  const handleToggleLike = async () => {
    if (!likedByMe) {
      setBurstEmoji('❤️');
      window.setTimeout(() => setBurstEmoji(null), 850);
    }
    await toggleStoryLike(currentStory, currentMember, likedByMe).catch(() => undefined);
  };

  const handleQuickEmoji = async (emoji: string) => {
    setBurstEmoji(emoji);
    window.setTimeout(() => setBurstEmoji(null), 850);
    await sendStoryReaction(currentStory, currentMember, emoji).catch(() => undefined);
  };

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim() || sendingComment) return;
    setSendingComment(true);
    try {
      await addStoryComment(currentStory, currentMember, commentText);
      setCommentText('');
      setViewersOpen(false);
      setCommentsOpen(true);
    } finally {
      setSendingComment(false);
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
        className="relative w-full h-full md:w-[420px] md:h-[760px] md:max-h-[92vh] md:rounded-xl overflow-hidden bg-black shadow-2xl flex flex-col justify-between"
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
            <button
              type="button"
              onClick={() => {
                if (onOpenProfile) {
                  onClose();
                  onOpenProfile(currentGroup.authorId);
                }
              }}
              className="flex items-center gap-2.5 min-w-0 cursor-pointer"
            >
              <Avatar
                src={currentGroup.authorPhotoURL}
                username={currentGroup.authorUsername}
                size="sm"
              />
              <span className="text-sm font-semibold text-white truncate hover:underline">
                {currentGroup.authorUsername}
              </span>
              <span className="text-xs text-white/70 shrink-0">
                {formatRelativeTimeEs(currentStory.createdAt)}
              </span>
            </button>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setManualPaused((p) => !p)}
                aria-label={manualPaused ? 'Reanudar' : 'Pausar'}
                className="w-8 h-8 rounded-full bg-black/40 text-white flex items-center justify-center cursor-pointer"
              >
                {manualPaused ? (
                  <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                ) : (
                  <Pause className="w-3.5 h-3.5" />
                )}
              </button>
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

        {/* Floating Reaction Burst */}
        {burstEmoji && (
          <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center">
            <span className="text-7xl drop-shadow-2xl animate-ig-heart-pop">
              {burstEmoji}
            </span>
          </div>
        )}

        {/* Tap zones for previous/next */}
        <div className="absolute inset-x-0 top-20 bottom-36 z-10 flex">
          <button
            type="button"
            onClick={goPrev}
            onMouseDown={() => setHoldPaused(true)}
            onMouseUp={() => setHoldPaused(false)}
            aria-label="Anterior"
            className="w-1/3 h-full cursor-pointer"
          />
          <div
            className="w-1/3 h-full"
            onMouseDown={() => setHoldPaused(true)}
            onMouseUp={() => setHoldPaused(false)}
          />
          <button
            type="button"
            onClick={goNext}
            onMouseDown={() => setHoldPaused(true)}
            onMouseUp={() => setHoldPaused(false)}
            aria-label="Siguiente"
            className="w-1/3 h-full cursor-pointer"
          />
        </div>

        {/* Viewers Drawer (for Story Author / Admin) */}
        {viewersOpen && canSeeViewers && (
          <div className="absolute inset-x-0 bottom-[74px] z-30 max-h-[58%] bg-[#121212]/95 backdrop-blur-md border-t border-[#262626] rounded-t-2xl flex flex-col">
            <div className="px-4 py-3 border-b border-[#262626] flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Eye className="w-4 h-4 text-[#0095F6]" />
                <span>Visto por {views.length}</span>
                {likes.length > 0 && (
                  <span className="text-[#A8A8A8] font-normal">
                    · {likes.length} me gusta
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setViewersOpen(false)}
                className="text-xs text-[#A8A8A8] hover:text-white cursor-pointer"
              >
                Cerrar
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
              {views.length === 0 ? (
                <p className="text-xs text-[#A8A8A8] text-center py-6">
                  Todavía nadie ha visto esta historia.
                </p>
              ) : (
                views.map((v) => (
                  <div
                    key={v.userId}
                    className="flex items-center justify-between gap-3 py-1"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (onOpenProfile) {
                          onClose();
                          onOpenProfile(v.userId);
                        }
                      }}
                      className="flex items-center gap-2.5 min-w-0 cursor-pointer"
                    >
                      <Avatar src={v.photoURL} username={v.username} size="sm" />
                      <div className="text-left min-w-0">
                        <span className="text-xs font-semibold text-white block truncate hover:underline">
                          {v.username}
                        </span>
                        <span className="text-[11px] text-[#737373]">
                          {formatRelativeTimeEs(v.viewedAt)}
                        </span>
                      </div>
                    </button>
                    {likerIds.has(v.userId) && (
                      <Heart className="w-4 h-4 fill-[#FF3040] text-[#FF3040] shrink-0" />
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Comments Drawer inside Story */}
        {commentsOpen && (
          <div className="absolute inset-x-0 bottom-[74px] z-30 max-h-[58%] bg-[#121212]/95 backdrop-blur-md border-t border-[#262626] rounded-t-2xl flex flex-col">
            <div className="px-4 py-3 border-b border-[#262626] flex items-center justify-between">
              <span className="text-xs font-semibold text-white">
                Comentarios ({comments.length})
              </span>
              <button
                type="button"
                onClick={() => setCommentsOpen(false)}
                className="text-xs text-[#A8A8A8] hover:text-white cursor-pointer"
              >
                Cerrar
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-3">
              {comments.length === 0 ? (
                <p className="text-xs text-[#A8A8A8] text-center py-6">
                  Todavía no hay comentarios en esta historia.
                </p>
              ) : (
                comments.map((cmt) => {
                  const canDeleteCmt =
                    cmt.authorId === currentMember.uid ||
                    currentStory.authorId === currentMember.uid ||
                    currentMember.role === 'admin';
                  return (
                    <div key={cmt.id} className="flex items-start gap-2.5 text-xs">
                      <Avatar
                        src={cmt.authorPhotoURL}
                        username={cmt.authorUsername}
                        size="sm"
                      />
                      <div className="flex-1 min-w-0">
                        <span className="font-semibold text-white mr-1.5">
                          {cmt.authorUsername}
                        </span>
                        <span className="text-[#F5F5F5] break-words">{cmt.text}</span>
                        <div className="flex items-center gap-3 mt-0.5 text-[11px] text-[#737373]">
                          <span>{formatRelativeTimeEs(cmt.createdAt)}</span>
                          {canDeleteCmt && (
                            <button
                              type="button"
                              onClick={() => void deleteStoryComment(currentStory.id, cmt.id)}
                              className="hover:text-[#ED4956] cursor-pointer"
                            >
                              Eliminar
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Bottom Caption + Quick Reactions + Viewers/Comments/Like Bar */}
        <div className="relative z-30 px-3 pt-4 pb-3 bg-gradient-to-t from-black/95 via-black/70 to-transparent space-y-2.5">
          {currentStory.caption && !commentsOpen && !viewersOpen && (
            <p className="text-sm text-white text-center leading-relaxed px-2">
              {currentStory.caption}
            </p>
          )}

          {!isAuthor && !commentsOpen && !viewersOpen && (
            <div className="flex items-center justify-center gap-2">
              {QUICK_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => void handleQuickEmoji(emoji)}
                  className="w-9 h-9 rounded-full bg-black/55 hover:bg-white/15 border border-white/15 flex items-center justify-center text-base transition-transform active:scale-125 cursor-pointer"
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}

          <form onSubmit={handleSubmitComment} className="flex items-center gap-2">
            {canSeeViewers && (
              <button
                type="button"
                onClick={() => {
                  setCommentsOpen(false);
                  setViewersOpen((o) => !o);
                }}
                aria-label="Ver quién vio la historia"
                className={`h-10 px-3 rounded-full border text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer ${
                  viewersOpen
                    ? 'bg-[#0095F6] border-[#0095F6]'
                    : 'bg-black/60 border-white/25 hover:bg-white/10'
                }`}
              >
                <Eye className="w-4 h-4" />
                <span className="tabular-nums">{views.length}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setViewersOpen(false);
                setCommentsOpen((o) => !o);
              }}
              aria-label="Ver comentarios de la historia"
              className={`h-10 px-3 rounded-full border text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer ${
                commentsOpen
                  ? 'bg-[#0095F6] border-[#0095F6]'
                  : 'bg-black/60 border-white/25 hover:bg-white/10'
              }`}
            >
              <MessageCircle className="w-4 h-4" />
              <span className="tabular-nums">{comments.length}</span>
            </button>

            <div className="flex-1 h-10 rounded-full bg-black/60 border border-white/25 px-3.5 flex items-center gap-2 min-w-0">
              <input
                type="text"
                value={commentText}
                onFocus={() => setTypingFocused(true)}
                onBlur={() => setTypingFocused(false)}
                onChange={(e) => setCommentText(e.target.value)}
                maxLength={SCHEMA_LIMITS.commentMax}
                placeholder="Comenta..."
                className="flex-1 min-w-0 bg-transparent text-xs text-white placeholder-white/60 outline-none"
              />
              {commentText.trim() && (
                <button
                  type="submit"
                  disabled={sendingComment}
                  aria-label="Enviar comentario"
                  className="text-[#0095F6] hover:text-white disabled:opacity-50 cursor-pointer shrink-0"
                >
                  <Send className="w-4 h-4" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => void handleToggleLike()}
              aria-label={likedByMe ? 'Quitar me gusta' : 'Dar me gusta'}
              className="h-10 px-2.5 rounded-full bg-black/60 border border-white/25 text-white flex items-center gap-1 shrink-0 hover:bg-white/10 cursor-pointer"
            >
              <Heart
                className={`w-4 h-4 transition-transform active:scale-125 ${
                  likedByMe ? 'fill-[#FF3040] text-[#FF3040]' : 'text-white'
                }`}
              />
              {likes.length > 0 && (
                <span className="text-[11px] font-semibold tabular-nums">{likes.length}</span>
              )}
            </button>
          </form>
        </div>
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
