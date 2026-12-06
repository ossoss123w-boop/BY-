import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Download,
  Heart,
  Link2,
  MapPin,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Repeat2,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  addComment,
  deletePost,
  formatRelativeTimeEs,
  prefetchMediaUrls,
  toggleLike,
  toggleRepost,
  toggleSavePost,
  updatePost,
} from '../lib/socialService';
import { useResolvedMediaUrl } from '../hooks/useResolvedMediaUrl';
import { SCHEMA_LIMITS, type Member, type Post } from '../types/social';
import { Avatar } from './Avatar';
import { MediaRenderer } from './MediaRenderer';
import { RichText } from './RichText';

interface PostCardProps {
  post: Post;
  currentMember: Member;
  members: Member[];
  isFollowingAuthor: boolean;
  isSaved: boolean;
  hasAuthorStory: boolean;
  onToggleFollowAuthor: () => void;
  onOpenComments: (post: Post) => void;
  onOpenLikes: (post: Post) => void;
  onOpenAuthorProfile: (uid: string) => void;
  onOpenAuthorStory: (uid: string) => void;
  priority?: boolean;
}

export function PostCard({
  post,
  currentMember,
  members,
  isFollowingAuthor,
  isSaved,
  hasAuthorStory,
  onToggleFollowAuthor,
  onOpenComments,
  onOpenLikes,
  onOpenAuthorProfile,
  onOpenAuthorStory,
  priority = false,
}: PostCardProps) {
  const [slideIndex, setSlideIndex] = useState(0);
  const [liked, setLiked] = useState(false);
  const [reposted, setReposted] = useState(false);
  const [showHeartPop, setShowHeartPop] = useState(false);
  const [expandedCaption, setExpandedCaption] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [sendingComment, setSendingComment] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editCaption, setEditCaption] = useState(post.caption);
  const [editLocation, setEditLocation] = useState(post.location);
  const [savingEdit, setSavingEdit] = useState(false);
  const [likeError, setLikeError] = useState('');
  const likeInFlightRef = useRef(false);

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
    const nextSlide = post.mediaItems[slideIndex + 1];
    if (nextSlide && nextSlide.mediaType === 'image') {
      prefetchMediaUrls([nextSlide.url], 1);
    }
  }, [post.mediaItems, slideIndex]);

  const handleLike = async () => {
    if (likeInFlightRef.current) return;
    likeInFlightRef.current = true;
    setLikeError('');
    const prev = liked;
    setLiked(!prev);
    try {
      const next = await toggleLike(post, currentMember, prev);
      setLiked(next);
    } catch (err) {
      setLiked(prev);
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('Missing or insufficient permissions') || msg.includes('permission-denied')) {
        setLikeError('Falta publicar firestore.rules en Firebase Console para guardar likes.');
      } else {
        setLikeError('No se pudo guardar el me gusta.');
      }
      window.setTimeout(() => setLikeError(''), 4000);
    } finally {
      likeInFlightRef.current = false;
    }
  };

  const handleDoubleTap = () => {
    setShowHeartPop(true);
    window.setTimeout(() => setShowHeartPop(false), 750);
    if (!liked) {
      void handleLike();
    }
  };

  const handleRepost = async () => {
    const prev = reposted;
    setReposted(!prev);
    try {
      const next = await toggleRepost(post, currentMember, prev);
      setReposted(next);
    } catch {
      setReposted(prev);
    }
  };

  const handleSave = async () => {
    await toggleSavePost(post.id, currentMember.uid, isSaved);
  };

  const handleCommentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim() || sendingComment) return;
    setSendingComment(true);
    try {
      await addComment(post, currentMember, commentText);
      setCommentText('');
    } finally {
      setSendingComment(false);
    }
  };

  const handleCopyLink = async () => {
    const url = `${window.location.origin}/?post=${post.id}`;
    await navigator.clipboard?.writeText(url).catch(() => undefined);
    setCopiedMsg(true);
    setMenuOpen(false);
    window.setTimeout(() => setCopiedMsg(false), 2000);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingEdit) return;
    setSavingEdit(true);
    try {
      await updatePost(post.id, { caption: editCaption, location: editLocation });
      setEditing(false);
    } finally {
      setSavingEdit(false);
    }
  };

  const canDelete =
    post.authorId === currentMember.uid || currentMember.role === 'admin';
  const currentMedia = post.mediaItems[slideIndex] || post.mediaItems[0];
  const resolvedDownloadUrl = useResolvedMediaUrl(currentMedia?.url);
  const isLongCaption = post.caption.length > 120;

  return (
    <article className="w-full max-w-[470px] mx-auto border-b border-[#262626] pb-4 mb-4">
      {/* Header matching screenshot */}
      <div className="flex items-center justify-between py-2.5 px-1">
        <div className="flex items-center gap-2.5 min-w-0">
          <Avatar
            src={post.authorPhotoURL}
            username={post.authorUsername}
            size="sm"
            hasStory={hasAuthorStory}
            onClick={() =>
              hasAuthorStory
                ? onOpenAuthorStory(post.authorId)
                : onOpenAuthorProfile(post.authorId)
            }
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-sm">
              <button
                type="button"
                onClick={() => onOpenAuthorProfile(post.authorId)}
                className="font-semibold text-[#F5F5F5] hover:text-[#A8A8A8] transition-colors truncate cursor-pointer"
              >
                {post.authorUsername}
              </button>
              <span className="text-[#A8A8A8]" aria-hidden="true">
                ·
              </span>
              <span className="text-[#A8A8A8] text-xs whitespace-nowrap">
                {formatRelativeTimeEs(post.createdAt)}
              </span>
              {post.kind === 'reel' && (
                <>
                  <span className="text-[#A8A8A8]" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-[#A8A8A8] text-xs">Reel</span>
                </>
              )}
            </div>
            {post.location && (
              <p className="text-[11px] text-[#A8A8A8] truncate">{post.location}</p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 relative">
          {post.authorId !== currentMember.uid && (
            <button
              type="button"
              onClick={onToggleFollowAuthor}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                isFollowingAuthor
                  ? 'bg-[#262626] text-[#F5F5F5] hover:bg-[#363636]'
                  : 'bg-[#262626] text-[#F5F5F5] hover:bg-[#363636]'
              }`}
            >
              {isFollowingAuthor ? 'Siguiendo' : 'Seguir'}
            </button>
          )}

          <button
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            aria-label="Opciones de publicación"
            className="p-1.5 text-[#F5F5F5] hover:text-[#A8A8A8] cursor-pointer"
          >
            <MoreHorizontal className="w-5 h-5" />
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-9 w-48 bg-[#262626] border border-[#363636] rounded-xl shadow-2xl py-1 z-20">
              <button
                type="button"
                onClick={() => void handleCopyLink()}
                className="w-full px-3.5 py-2.5 text-left text-xs text-[#F5F5F5] hover:bg-[#363636] flex items-center gap-2.5 cursor-pointer"
              >
                <Link2 className="w-4 h-4" />
                <span>Copiar enlace</span>
              </button>
              {currentMedia && resolvedDownloadUrl && (
                <a
                  href={resolvedDownloadUrl}
                  download={currentMedia.fileName}
                  onClick={() => setMenuOpen(false)}
                  className="w-full px-3.5 py-2.5 text-left text-xs text-[#F5F5F5] hover:bg-[#363636] flex items-center gap-2.5"
                >
                  <Download className="w-4 h-4" />
                  <span>Descargar archivo</span>
                </a>
              )}
              {canDelete && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setEditCaption(post.caption);
                      setEditLocation(post.location);
                      setMenuOpen(false);
                      setEditing(true);
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-xs text-[#F5F5F5] hover:bg-[#363636] flex items-center gap-2.5 cursor-pointer"
                  >
                    <Pencil className="w-4 h-4" />
                    <span>Editar publicación</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      void deletePost(post);
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-xs text-[#ED4956] hover:bg-[#363636] flex items-center gap-2.5 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Eliminar publicación</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Media container with carousel arrows */}
      <div className="relative rounded-[4px] overflow-hidden border border-[#262626] bg-black">
        {currentMedia && (
          <MediaRenderer
            item={currentMedia}
            aspectClass={post.kind === 'reel' ? 'aspect-[4/5]' : 'aspect-square md:aspect-[4/5]'}
            autoPlay={currentMedia.mediaType === 'video'}
            onDoubleTap={handleDoubleTap}
            showHeartPop={showHeartPop}
            priority={priority}
          />
        )}

        {post.mediaItems.length > 1 && (
          <>
            {slideIndex > 0 && (
              <button
                type="button"
                onClick={() => setSlideIndex((i) => i - 1)}
                aria-label="Imagen anterior"
                className="absolute left-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-black/70 text-white flex items-center justify-center hover:bg-black cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            )}
            {slideIndex < post.mediaItems.length - 1 && (
              <button
                type="button"
                onClick={() => setSlideIndex((i) => i + 1)}
                aria-label="Siguiente imagen"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-black/70 text-white flex items-center justify-center hover:bg-black cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            )}
            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5">
              {post.mediaItems.map((_, idx) => (
                <span
                  key={idx}
                  className={`w-1.5 h-1.5 rounded-full transition-colors ${
                    idx === slideIndex ? 'bg-[#0095F6]' : 'bg-white/50'
                  }`}
                />
              ))}
            </div>
          </>
        )}
      </div>

      {/* Action Bar matching screenshot */}
      <div className="flex items-center justify-between pt-3 pb-2 px-0.5">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => void handleLike()}
            aria-label={liked ? 'Quitar me gusta' : 'Me gusta'}
            className="flex items-center gap-1.5 text-sm font-semibold text-[#F5F5F5] hover:opacity-80 transition-opacity cursor-pointer"
          >
            <Heart
              className={`w-6 h-6 transition-transform active:scale-125 ${
                liked ? 'fill-[#FF3040] text-[#FF3040]' : 'text-[#F5F5F5]'
              }`}
            />
            <span className="tabular-nums text-[13px]">{post.likesCount}</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenComments(post)}
            aria-label="Comentarios"
            className="flex items-center gap-1.5 text-sm font-semibold text-[#F5F5F5] hover:opacity-80 transition-opacity cursor-pointer"
          >
            <MessageCircle className="w-6 h-6" />
            <span className="tabular-nums text-[13px]">{post.commentsCount}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleRepost()}
            aria-label="Repostear"
            className={`flex items-center gap-1.5 text-sm font-semibold hover:opacity-80 transition-opacity cursor-pointer ${
              reposted ? 'text-[#00BA7C]' : 'text-[#F5F5F5]'
            }`}
          >
            <Repeat2 className="w-6 h-6" />
            <span className="tabular-nums text-[13px]">{post.repostsCount}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopyLink()}
            aria-label="Copiar enlace"
            className="flex items-center gap-1.5 text-sm font-semibold text-[#F5F5F5] hover:opacity-80 transition-opacity cursor-pointer"
          >
            <Send className="w-5 h-5" />
            {copiedMsg && <span className="text-[11px] text-[#0095F6]">Copiado</span>}
          </button>
        </div>

        <button
          type="button"
          onClick={() => void handleSave()}
          aria-label={isSaved ? 'Quitar de guardados' : 'Guardar'}
          className="text-[#F5F5F5] hover:opacity-80 transition-opacity cursor-pointer"
        >
          <Bookmark className={`w-6 h-6 ${isSaved ? 'fill-white text-white' : ''}`} />
        </button>
      </div>

      {likeError && (
        <p className="text-[11px] text-[#ED4956] px-0.5 mb-1">{likeError}</p>
      )}

      {post.likesCount > 0 && (
        <button
          type="button"
          onClick={() => onOpenLikes(post)}
          className="text-xs font-semibold text-[#F5F5F5] hover:text-[#A8A8A8] px-0.5 mb-1 block cursor-pointer tabular-nums"
        >
          {post.likesCount === 1 ? '1 me gusta' : `${post.likesCount} me gusta`}
        </button>
      )}

      {/* Caption */}
      {post.caption && (
        <div className="text-sm leading-relaxed text-[#F5F5F5] px-0.5 mb-1.5">
          <button
            type="button"
            onClick={() => onOpenAuthorProfile(post.authorId)}
            className="font-semibold mr-1.5 hover:text-[#A8A8A8] cursor-pointer"
          >
            {post.authorUsername}
          </button>
          <RichText
            text={
              isLongCaption && !expandedCaption
                ? `${post.caption.slice(0, 120)}... `
                : post.caption
            }
            members={members}
            onOpenProfile={onOpenAuthorProfile}
          />
          {isLongCaption && !expandedCaption && (
            <button
              type="button"
              onClick={() => setExpandedCaption(true)}
              className="text-[#A8A8A8] hover:text-white text-xs ml-1 cursor-pointer"
            >
              más
            </button>
          )}
        </div>
      )}

      {/* View all comments trigger */}
      {post.commentsCount > 0 && (
        <button
          type="button"
          onClick={() => onOpenComments(post)}
          className="text-xs text-[#A8A8A8] hover:text-[#F5F5F5] px-0.5 mb-1.5 block cursor-pointer"
        >
          Ver los {post.commentsCount} comentarios
        </button>
      )}

      {/* Quick inline comment form */}
      <form onSubmit={handleCommentSubmit} className="flex items-center gap-2 px-0.5 pt-1">
        <input
          type="text"
          value={commentText}
          onChange={(e) => setCommentText(e.target.value)}
          maxLength={SCHEMA_LIMITS.commentMax}
          placeholder="Añade un comentario..."
          className="flex-1 bg-transparent text-xs text-[#F5F5F5] placeholder-[#737373] outline-none py-1"
        />
        {commentText.trim() && (
          <button
            type="submit"
            disabled={sendingComment}
            className="text-xs font-semibold text-[#0095F6] hover:text-white disabled:opacity-50 cursor-pointer"
          >
            Publicar
          </button>
        )}
      </form>

      {/* Edit Post Modal */}
      {editing && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setEditing(false)}
        >
          <div
            className="w-full max-w-md bg-[#181818] border border-[#262626] rounded-xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Editar publicación</h3>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="text-[#A8A8A8] hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="space-y-3">
              <textarea
                rows={4}
                value={editCaption}
                onChange={(e) => setEditCaption(e.target.value)}
                maxLength={SCHEMA_LIMITS.captionMax}
                placeholder="Descripción..."
                className="w-full bg-[#121212] border border-[#262626] focus:border-[#A8A8A8] rounded-lg p-3 text-sm text-white outline-none resize-none"
              />
              <div className="relative">
                <MapPin className="w-4 h-4 text-[#737373] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={editLocation}
                  onChange={(e) => setEditLocation(e.target.value)}
                  maxLength={SCHEMA_LIMITS.locationMax}
                  placeholder="Ubicación (opcional)"
                  className="w-full h-10 pl-9 pr-3 rounded-lg bg-[#121212] border border-[#262626] focus:border-[#A8A8A8] text-xs text-white outline-none"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="px-4 py-2 rounded-lg bg-[#262626] text-xs font-semibold text-white cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 rounded-lg bg-[#0095F6] hover:bg-[#1877F2] disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
                >
                  {savingEdit ? 'Guardando...' : 'Guardar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </article>
  );
}
