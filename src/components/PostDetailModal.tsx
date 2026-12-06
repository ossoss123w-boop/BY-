import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Download,
  Heart,
  MessageCircle,
  Repeat2,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  addComment,
  deleteComment,
  deletePost,
  formatRelativeTimeEs,
  toggleLike,
  toggleRepost,
  toggleSavePost,
} from '../lib/socialService';
import { useResolvedMediaUrl } from '../hooks/useResolvedMediaUrl';
import { SCHEMA_LIMITS, type Comment, type Member, type Post } from '../types/social';
import { Avatar } from './Avatar';
import { MediaRenderer } from './MediaRenderer';
import { RichText } from './RichText';

interface PostDetailModalProps {
  post: Post;
  currentMember: Member;
  members: Member[];
  isSaved: boolean;
  onClose: () => void;
  onOpenLikes: (post: Post) => void;
  onOpenAuthorProfile: (uid: string) => void;
}

export function PostDetailModal({
  post,
  currentMember,
  members,
  isSaved,
  onClose,
  onOpenLikes,
  onOpenAuthorProfile,
}: PostDetailModalProps) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [commentText, setCommentText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [slideIndex, setSlideIndex] = useState(0);
  const [liked, setLiked] = useState(false);
  const [reposted, setReposted] = useState(false);
  const [livePost, setLivePost] = useState<Post>(post);
  const [likeError, setLikeError] = useState('');
  const likeInFlightRef = useRef(false);

  useEffect(() => {
    const unsubPost = onSnapshot(
      doc(db, 'posts', post.id),
      (snap) => {
        if (snap.exists()) {
          setLivePost(snap.data() as Post);
        } else {
          onClose();
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `posts/${post.id}`),
    );

    const commentsQuery = query(
      collection(db, 'posts', post.id, 'comments'),
      where('visibility', '==', 'circle'),
      limit(150),
    );

    const unsubComments = onSnapshot(
      commentsQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as Comment)
          .sort((a, b) => (a.createdAt?.toMillis?.() ?? 0) - (b.createdAt?.toMillis?.() ?? 0));
        setComments(list);
      },
      (err) =>
        handleFirestoreError(err, OperationType.LIST, `posts/${post.id}/comments`),
    );

    return () => {
      unsubPost();
      unsubComments();
    };
  }, [onClose, post.id]);

  useEffect(() => {
    const unsubLike = onSnapshot(
      doc(db, 'posts', post.id, 'likes', currentMember.uid),
      (snap) => {
        if (!likeInFlightRef.current) {
          setLiked(snap.exists());
        }
      },
      () => {},
    );
    const unsubRepost = onSnapshot(
      doc(db, 'posts', post.id, 'reposts', currentMember.uid),
      (snap) => setReposted(snap.exists()),
      () => {},
    );
    return () => {
      unsubLike();
      unsubRepost();
    };
  }, [currentMember.uid, post.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim() || submitting) return;
    setSubmitting(true);
    try {
      await addComment(livePost, currentMember, commentText);
      setCommentText('');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLike = async () => {
    if (likeInFlightRef.current) return;
    likeInFlightRef.current = true;
    setLikeError('');
    const prev = liked;
    setLiked(!prev);
    try {
      const next = await toggleLike(livePost, currentMember, prev);
      setLiked(next);
    } catch (err) {
      setLiked(prev);
      const msg = err instanceof Error ? err.message : '';
      setLikeError(
        msg.includes('Missing or insufficient permissions') || msg.includes('permission-denied')
          ? 'Falta publicar firestore.rules en Firebase Console para guardar likes.'
          : 'No se pudo guardar el me gusta.',
      );
      window.setTimeout(() => setLikeError(''), 4000);
    } finally {
      likeInFlightRef.current = false;
    }
  };

  const handleRepost = async () => {
    const prev = reposted;
    setReposted(!prev);
    try {
      const next = await toggleRepost(livePost, currentMember, prev);
      setReposted(next);
    } catch {
      setReposted(prev);
    }
  };

  const currentMedia = livePost.mediaItems[slideIndex] || livePost.mediaItems[0];
  const resolvedDownloadUrl = useResolvedMediaUrl(currentMedia?.url);
  const canDeletePost =
    livePost.authorId === currentMember.uid || currentMember.role === 'admin';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 md:p-6"
      onClick={onClose}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Cerrar publicación"
        className="fixed top-4 right-4 z-50 w-10 h-10 rounded-full bg-[#262626] hover:bg-[#363636] text-white flex items-center justify-center cursor-pointer"
      >
        <X className="w-5 h-5" />
      </button>

      <div
        className="w-full max-w-5xl max-h-[92vh] bg-black border border-[#262626] rounded-lg overflow-hidden flex flex-col md:flex-row"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left: Media Pane */}
        <div className="relative md:w-[58%] bg-[#050505] flex items-center justify-center min-h-[300px] md:min-h-[540px]">
          {currentMedia && (
            <MediaRenderer
              item={currentMedia}
              aspectClass="aspect-square md:aspect-auto md:h-full"
              autoPlay={currentMedia.mediaType === 'video'}
            />
          )}

          {livePost.mediaItems.length > 1 && (
            <>
              {slideIndex > 0 && (
                <button
                  type="button"
                  onClick={() => setSlideIndex((i) => i - 1)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}
              {slideIndex < livePost.mediaItems.length - 1 && (
                <button
                  type="button"
                  onClick={() => setSlideIndex((i) => i + 1)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </>
          )}
        </div>

        {/* Right: Comments & Interactions Pane */}
        <div className="md:w-[42%] flex flex-col max-h-[50vh] md:max-h-[92vh] border-t md:border-t-0 md:border-l border-[#262626]">
          {/* Author Header */}
          <div className="px-4 py-3 border-b border-[#262626] flex items-center justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <Avatar
                src={livePost.authorPhotoURL}
                username={livePost.authorUsername}
                size="sm"
                onClick={() => {
                  onClose();
                  onOpenAuthorProfile(livePost.authorId);
                }}
              />
              <div className="min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAuthorProfile(livePost.authorId);
                  }}
                  className="text-sm font-semibold text-[#F5F5F5] hover:text-[#A8A8A8] truncate block cursor-pointer"
                >
                  {livePost.authorUsername}
                </button>
                {livePost.location && (
                  <p className="text-[11px] text-[#A8A8A8] truncate">{livePost.location}</p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {currentMedia && resolvedDownloadUrl && (
                <a
                  href={resolvedDownloadUrl}
                  download={currentMedia.fileName}
                  aria-label="Descargar archivo"
                  className="p-2 text-[#A8A8A8] hover:text-white"
                >
                  <Download className="w-4 h-4" />
                </a>
              )}
              {canDeletePost && (
                <button
                  type="button"
                  onClick={() => void deletePost(livePost)}
                  aria-label="Eliminar publicación"
                  className="p-2 text-[#A8A8A8] hover:text-[#ED4956] cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Caption & Comments scroll area */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {livePost.caption && (
              <div className="flex items-start gap-3">
                <Avatar
                  src={livePost.authorPhotoURL}
                  username={livePost.authorUsername}
                  size="sm"
                />
                <div className="text-sm leading-relaxed flex-1">
                  <span className="font-semibold text-[#F5F5F5] mr-1.5">
                    {livePost.authorUsername}
                  </span>
                  <span className="text-[#F5F5F5]">
                    <RichText
                      text={livePost.caption}
                      members={members}
                      onOpenProfile={(uid) => {
                        onClose();
                        onOpenAuthorProfile(uid);
                      }}
                    />
                  </span>
                  <p className="text-[11px] text-[#737373] mt-1">
                    {formatRelativeTimeEs(livePost.createdAt)}
                  </p>
                </div>
              </div>
            )}

            {comments.length === 0 ? (
              <div className="py-10 text-center space-y-1">
                <p className="text-sm font-semibold text-[#F5F5F5]">Todavía no hay comentarios</p>
                <p className="text-xs text-[#A8A8A8]">Sé el primero en comentar abajo.</p>
              </div>
            ) : (
              comments.map((cmt) => {
                const canDeleteCmt =
                  cmt.authorId === currentMember.uid ||
                  livePost.authorId === currentMember.uid ||
                  currentMember.role === 'admin';
                return (
                  <div key={cmt.id} className="flex items-start gap-3 group">
                    <Avatar
                      src={cmt.authorPhotoURL}
                      username={cmt.authorUsername}
                      size="sm"
                      onClick={() => {
                        onClose();
                        onOpenAuthorProfile(cmt.authorId);
                      }}
                    />
                    <div className="flex-1 min-w-0 text-sm">
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenAuthorProfile(cmt.authorId);
                        }}
                        className="font-semibold text-[#F5F5F5] mr-1.5 hover:text-[#A8A8A8] cursor-pointer"
                      >
                        {cmt.authorUsername}
                      </button>
                      <span className="text-[#F5F5F5]">
                        <RichText
                          text={cmt.text}
                          members={members}
                          onOpenProfile={(uid) => {
                            onClose();
                            onOpenAuthorProfile(uid);
                          }}
                        />
                      </span>
                      <div className="flex items-center gap-3 mt-1 text-[11px] text-[#737373]">
                        <span>{formatRelativeTimeEs(cmt.createdAt)}</span>
                        {canDeleteCmt && (
                          <button
                            type="button"
                            onClick={() => void deleteComment(livePost.id, cmt.id)}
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

          {/* Action Summary */}
          <div className="border-t border-[#262626] px-4 py-2.5 space-y-1">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => void handleLike()}
                  className="flex items-center gap-1.5 text-sm text-[#F5F5F5] cursor-pointer"
                >
                  <Heart
                    className={`w-6 h-6 ${
                      liked ? 'fill-[#FF3040] text-[#FF3040]' : 'text-[#F5F5F5]'
                    }`}
                  />
                  <span className="tabular-nums text-xs font-semibold">
                    {livePost.likesCount}
                  </span>
                </button>
                <span className="flex items-center gap-1.5 text-sm text-[#F5F5F5]">
                  <MessageCircle className="w-6 h-6" />
                  <span className="tabular-nums text-xs font-semibold">
                    {livePost.commentsCount}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => void handleRepost()}
                  className={`flex items-center gap-1.5 text-sm cursor-pointer ${
                    reposted ? 'text-[#00BA7C]' : 'text-[#F5F5F5]'
                  }`}
                >
                  <Repeat2 className="w-6 h-6" />
                  <span className="tabular-nums text-xs font-semibold">
                    {livePost.repostsCount}
                  </span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => void toggleSavePost(livePost.id, currentMember.uid, isSaved)}
                className="text-[#F5F5F5] cursor-pointer"
              >
                <Bookmark className={`w-6 h-6 ${isSaved ? 'fill-white text-white' : ''}`} />
              </button>
            </div>
            {likeError && (
              <p className="text-[11px] text-[#ED4956]">{likeError}</p>
            )}
            {livePost.likesCount > 0 && (
              <button
                type="button"
                onClick={() => onOpenLikes(livePost)}
                className="text-xs font-semibold text-[#F5F5F5] hover:text-[#A8A8A8] cursor-pointer tabular-nums"
              >
                {livePost.likesCount === 1
                  ? 'Le gusta a 1 persona'
                  : `Le gusta a ${livePost.likesCount} personas`}
              </button>
            )}
          </div>

          {/* Add Comment Form */}
          <form
            onSubmit={handleSubmitComment}
            className="border-t border-[#262626] px-4 py-3 flex items-center gap-3"
          >
            <input
              type="text"
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              maxLength={SCHEMA_LIMITS.commentMax}
              placeholder="Añade un comentario..."
              className="flex-1 bg-transparent text-sm text-[#F5F5F5] placeholder-[#737373] outline-none"
            />
            <button
              type="submit"
              disabled={!commentText.trim() || submitting}
              className="text-sm font-semibold text-[#0095F6] hover:text-white disabled:opacity-40 cursor-pointer"
            >
              Publicar
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
