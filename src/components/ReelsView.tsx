import {
  Bookmark,
  Download,
  Film,
  Heart,
  MessageCircle,
  Play,
  Plus,
  Repeat2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  formatRelativeTimeEs,
  toggleLike,
  toggleRepost,
  toggleSavePost,
} from '../lib/socialService';
import { useResolvedMediaUrl } from '../hooks/useResolvedMediaUrl';
import type { Member, Post } from '../types/social';
import { Avatar } from './Avatar';
import { RichText } from './RichText';

interface ReelsViewProps {
  reels: Post[];
  currentMember: Member;
  members: Member[];
  followingIds: Set<string>;
  savedPostIds: Set<string>;
  onToggleFollow: (targetUid: string) => void;
  onOpenComments: (post: Post) => void;
  onOpenLikes?: (post: Post) => void;
  onOpenProfile: (uid: string) => void;
  onOpenCreateReel: () => void;
}

function ReelItem({
  reel,
  currentMember,
  members,
  isFollowing,
  isSaved,
  onToggleFollow,
  onOpenComments,
  onOpenLikes,
  onOpenProfile,
}: {
  reel: Post;
  currentMember: Member;
  members: Member[];
  isFollowing: boolean;
  isSaved: boolean;
  onToggleFollow: () => void;
  onOpenComments: () => void;
  onOpenLikes?: () => void;
  onOpenProfile: (uid?: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastTapAtRef = useRef(0);
  const lastDoubleTapFiredAtRef = useRef(0);
  const likeInFlightRef = useRef(false);
  const [muted, setMuted] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [liked, setLiked] = useState(false);
  const [reposted, setReposted] = useState(false);
  const [showHeartPop, setShowHeartPop] = useState(false);

  useEffect(() => {
    const unsubLike = onSnapshot(
      doc(db, 'posts', reel.id, 'likes', currentMember.uid),
      (snap) => {
        if (!likeInFlightRef.current) {
          setLiked(snap.exists());
        }
      },
      () => {},
    );
    const unsubRepost = onSnapshot(
      doc(db, 'posts', reel.id, 'reposts', currentMember.uid),
      (snap) => setReposted(snap.exists()),
      () => {},
    );
    return () => {
      unsubLike();
      unsubRepost();
    };
  }, [currentMember.uid, reel.id]);

  const media = reel.mediaItems[0];
  const resolvedMediaUrl = useResolvedMediaUrl(media?.url);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !resolvedMediaUrl) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            void vid
              .play()
              .then(() => setPlaying(true))
              .catch(() => {
                vid.muted = true;
                setMuted(true);
                void vid.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
              });
          } else {
            vid.pause();
            setPlaying(false);
          }
        }
      },
      { threshold: 0.65 },
    );
    observer.observe(vid);
    return () => observer.disconnect();
  }, [resolvedMediaUrl]);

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

  const handleLikeToggle = async (forceLike = false) => {
    if (likeInFlightRef.current) return;
    if (forceLike && liked) return;
    likeInFlightRef.current = true;
    const prev = liked;
    setLiked(!prev);
    try {
      const next = await toggleLike(reel, currentMember, prev);
      setLiked(next);
    } catch {
      setLiked(prev);
    } finally {
      likeInFlightRef.current = false;
    }
  };

  const handleDoubleTap = () => {
    const now = Date.now();
    if (now - lastDoubleTapFiredAtRef.current < 420) return;
    lastDoubleTapFiredAtRef.current = now;
    setShowHeartPop(true);
    window.setTimeout(() => setShowHeartPop(false), 750);
    if (!liked) {
      void handleLikeToggle(true);
    }
  };

  const handleTouchTap = () => {
    const now = Date.now();
    if (now - lastTapAtRef.current < 320) {
      lastTapAtRef.current = 0;
      handleDoubleTap();
    } else {
      lastTapAtRef.current = now;
    }
  };

  return (
    <div className="snap-start h-[calc(100vh-112px)] md:h-[calc(100vh-36px)] flex items-center justify-center py-2">
      <div
        onDoubleClick={handleDoubleTap}
        onTouchEnd={handleTouchTap}
        className="relative h-full w-full max-w-[410px] rounded-xl overflow-hidden bg-[#0D0D0D] border border-[#262626] flex items-center justify-center select-none"
      >
        {!resolvedMediaUrl ? (
          <div className="w-full h-full bg-[#121212] animate-pulse" />
        ) : media?.mediaType === 'video' ? (
          <>
            <video
              ref={videoRef}
              src={resolvedMediaUrl}
              loop
              playsInline
              muted={muted}
              onClick={togglePlay}
              className="w-full h-full object-cover cursor-pointer"
            />
            {!playing && (
              <button
                type="button"
                onClick={togglePlay}
                aria-label="Reproducir reel"
                className="absolute inset-0 flex items-center justify-center bg-black/25 cursor-pointer"
              >
                <span className="w-16 h-16 rounded-full bg-black/60 flex items-center justify-center text-white">
                  <Play className="w-7 h-7 fill-white ml-0.5" />
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (videoRef.current) {
                  videoRef.current.muted = !muted;
                  setMuted(!muted);
                }
              }}
              aria-label={muted ? 'Activar sonido' : 'Silenciar'}
              className="absolute top-4 right-4 z-20 w-9 h-9 rounded-full bg-black/60 text-white flex items-center justify-center cursor-pointer"
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
          </>
        ) : media?.mediaType === 'image' ? (
          <img
            src={resolvedMediaUrl}
            alt={reel.caption || media.fileName}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="p-6 text-center space-y-3">
            <Film className="w-12 h-12 text-[#A8A8A8] mx-auto" />
            <p className="text-sm text-white">{media?.fileName}</p>
            {media && (
              <a
                href={resolvedMediaUrl}
                download={media.fileName}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#262626] text-xs font-semibold text-white"
              >
                <Download className="w-4 h-4" />
                Descargar
              </a>
            )}
          </div>
        )}

        {/* Double-tap heart burst */}
        {showHeartPop && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center z-30">
            <Heart className="w-24 h-24 text-white fill-white drop-shadow-2xl animate-ig-heart-pop" />
          </div>
        )}

        {/* Bottom Scrim & Author Info */}
        <div className="absolute inset-x-0 bottom-0 p-4 pr-16 bg-gradient-to-t from-black/85 via-black/40 to-transparent space-y-2 pointer-events-none">
          <div className="flex items-center gap-2.5 pointer-events-auto">
            <Avatar
              src={reel.authorPhotoURL}
              username={reel.authorUsername}
              size="sm"
              onClick={() => onOpenProfile()}
            />
            <button
              type="button"
              onClick={() => onOpenProfile()}
              className="text-sm font-semibold text-white hover:underline cursor-pointer"
            >
              {reel.authorUsername}
            </button>
            <span className="text-xs text-white/70">· {formatRelativeTimeEs(reel.createdAt)}</span>
            {reel.authorId !== currentMember.uid && (
              <button
                type="button"
                onClick={onToggleFollow}
                className="px-2.5 py-1 rounded-md border border-white/50 text-xs font-semibold text-white hover:bg-white/15 cursor-pointer"
              >
                {isFollowing ? 'Siguiendo' : 'Seguir'}
              </button>
            )}
          </div>
          {reel.caption && (
            <p className="text-sm text-white/95 line-clamp-3 leading-snug pointer-events-auto">
              <RichText
                text={reel.caption}
                members={members}
                onOpenProfile={(uid) => onOpenProfile(uid)}
              />
            </p>
          )}
        </div>

        {/* Right Vertical Action Rail */}
        <div className="absolute right-3 bottom-5 z-20 flex flex-col items-center gap-4">
          <div className="flex flex-col items-center gap-1 text-white">
            <button
              type="button"
              onClick={() => void handleLikeToggle(false)}
              className="cursor-pointer"
              aria-label={liked ? 'Quitar me gusta' : 'Me gusta'}
            >
              <Heart
                className={`w-7 h-7 drop-shadow ${
                  liked ? 'fill-[#FF3040] text-[#FF3040]' : ''
                }`}
              />
            </button>
            <button
              type="button"
              onClick={() => onOpenLikes?.()}
              className="text-xs font-semibold tabular-nums hover:underline cursor-pointer"
            >
              {reel.likesCount}
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenComments}
            className="flex flex-col items-center gap-1 text-white cursor-pointer"
          >
            <MessageCircle className="w-7 h-7 drop-shadow" />
            <span className="text-xs font-semibold tabular-nums">{reel.commentsCount}</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              const prev = reposted;
              setReposted(!prev);
              await toggleRepost(reel, currentMember, prev).catch(() => setReposted(prev));
            }}
            className={`flex flex-col items-center gap-1 cursor-pointer ${
              reposted ? 'text-[#00BA7C]' : 'text-white'
            }`}
          >
            <Repeat2 className="w-7 h-7 drop-shadow" />
            <span className="text-xs font-semibold tabular-nums">{reel.repostsCount}</span>
          </button>

          <button
            type="button"
            onClick={() => void toggleSavePost(reel.id, currentMember.uid, isSaved)}
            className="text-white cursor-pointer"
            aria-label="Guardar reel"
          >
            <Bookmark className={`w-6 h-6 drop-shadow ${isSaved ? 'fill-white' : ''}`} />
          </button>

          {media && resolvedMediaUrl && (
            <a
              href={resolvedMediaUrl}
              download={media.fileName}
              aria-label="Descargar reel"
              className="text-white/90 hover:text-white"
            >
              <Download className="w-5 h-5 drop-shadow" />
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

export function ReelsView({
  reels,
  currentMember,
  members,
  followingIds,
  savedPostIds,
  onToggleFollow,
  onOpenComments,
  onOpenLikes,
  onOpenProfile,
  onOpenCreateReel,
}: ReelsViewProps) {
  return (
    <div className="relative w-full h-[calc(100vh-112px)] md:h-[calc(100vh-20px)]">
      <div className="flex items-center justify-between max-w-[410px] mx-auto px-2 pt-2 pb-1 md:pt-4">
        <h2 className="text-lg font-bold text-white">Reels</h2>
        <button
          type="button"
          onClick={onOpenCreateReel}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#262626] hover:bg-[#363636] text-xs font-semibold text-white transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Subir Reel
        </button>
      </div>

      {reels.length === 0 ? (
        <div className="max-w-[410px] mx-auto h-[70vh] border border-[#262626] rounded-xl bg-[#0B0B0B] flex flex-col items-center justify-center p-8 text-center space-y-4 mt-2">
          <div className="w-16 h-16 rounded-full border border-[#363636] flex items-center justify-center text-white">
            <Film className="w-7 h-7" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-semibold text-white">Aún no hay Reels</h3>
            <p className="text-xs text-[#A8A8A8]">
              Sube el primer vídeo corto o clip gracioso con tus amigos.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenCreateReel}
            className="px-4 py-2 rounded-lg bg-[#0095F6] hover:bg-[#1877F2] text-xs font-semibold text-white cursor-pointer"
          >
            Subir primer Reel
          </button>
        </div>
      ) : (
        <div className="h-[calc(100%-48px)] overflow-y-scroll snap-y snap-mandatory no-scrollbar">
          {reels.map((reel) => (
            <ReelItem
              key={reel.id}
              reel={reel}
              currentMember={currentMember}
              members={members}
              isFollowing={followingIds.has(reel.authorId)}
              isSaved={savedPostIds.has(reel.id)}
              onToggleFollow={() => onToggleFollow(reel.authorId)}
              onOpenComments={() => onOpenComments(reel)}
              onOpenLikes={onOpenLikes ? () => onOpenLikes(reel) : undefined}
              onOpenProfile={(uid) => onOpenProfile(uid || reel.authorId)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
