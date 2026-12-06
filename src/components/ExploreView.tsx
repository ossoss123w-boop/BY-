import { Film, FileText, Layers, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Member, Post } from '../types/social';
import { Avatar } from './Avatar';
import { MediaRenderer } from './MediaRenderer';

interface ExploreViewProps {
  posts: Post[];
  members: Member[];
  followingIds: Set<string>;
  currentMember: Member;
  onToggleFollow: (targetMember: Member) => void;
  onOpenPost: (post: Post) => void;
  onOpenProfile: (uid: string) => void;
}

export function ExploreView({
  posts,
  members,
  followingIds,
  currentMember,
  onToggleFollow,
  onOpenPost,
  onOpenProfile,
}: ExploreViewProps) {
  const [queryText, setQueryText] = useState('');
  const [mediaFilter, setMediaFilter] = useState<'all' | 'image' | 'video' | 'audio' | 'file'>('all');

  const q = queryText.trim().toLowerCase();

  const filteredMembers = useMemo(() => {
    if (!q) return members;
    return members.filter(
      (m) =>
        m.username.toLowerCase().includes(q) ||
        m.displayName.toLowerCase().includes(q),
    );
  }, [members, q]);

  const filteredPosts = useMemo(() => {
    return posts.filter((p) => {
      const firstType = p.mediaItems[0]?.mediaType;
      if (mediaFilter === 'video' && p.kind !== 'reel' && firstType !== 'video') {
        return false;
      }
      if (mediaFilter !== 'all' && mediaFilter !== 'video' && firstType !== mediaFilter) {
        return false;
      }
      if (!q) return true;
      return (
        p.caption.toLowerCase().includes(q) ||
        p.authorUsername.toLowerCase().includes(q) ||
        p.location.toLowerCase().includes(q)
      );
    });
  }, [mediaFilter, posts, q]);

  return (
    <div className="max-w-[935px] mx-auto px-3 md:px-6 py-4 md:py-8 space-y-6">
      {/* Search Bar */}
      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-[#A8A8A8] absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={queryText}
          onChange={(e) => setQueryText(e.target.value)}
          placeholder="Buscar amigos, publicaciones o lugares..."
          className="w-full h-10 pl-10 pr-4 rounded-lg bg-[#262626] text-sm text-[#F5F5F5] placeholder-[#A8A8A8] outline-none focus:ring-1 focus:ring-[#363636]"
        />
      </div>

      {/* Circle Friends Strip */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[#A8A8A8]">
          Amigos en By Oussama ({filteredMembers.length})
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {filteredMembers.map((friend) => {
            const isSelf = friend.uid === currentMember.uid;
            const isFollowing = followingIds.has(friend.uid);
            return (
              <div
                key={friend.uid}
                className="flex items-center justify-between gap-3 p-3 rounded-lg bg-[#121212] border border-[#262626]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar
                    src={friend.photoURL}
                    username={friend.username}
                    size="md"
                    onClick={() => onOpenProfile(friend.uid)}
                  />
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenProfile(friend.uid)}
                      className="text-sm font-semibold text-[#F5F5F5] truncate block hover:underline cursor-pointer"
                    >
                      {friend.username}
                    </button>
                    <p className="text-xs text-[#A8A8A8] truncate">{friend.displayName}</p>
                  </div>
                </div>
                {!isSelf && (
                  <button
                    type="button"
                    onClick={() => onToggleFollow(friend)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 cursor-pointer ${
                      isFollowing
                        ? 'bg-[#262626] text-white hover:bg-[#363636]'
                        : 'bg-[#0095F6] text-white hover:bg-[#1877F2]'
                    }`}
                  >
                    {isFollowing ? 'Siguiendo' : 'Seguir'}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Explore Media Grid */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#A8A8A8]">Explorar contenido</h2>
          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                ['all', 'Todo'],
                ['image', 'Fotos'],
                ['video', 'Vídeos'],
                ['audio', 'Audios'],
                ['file', 'Archivos'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setMediaFilter(key)}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  mediaFilter === key
                    ? 'bg-white text-black'
                    : 'bg-[#181818] text-[#A8A8A8] hover:text-white border border-[#262626]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {filteredPosts.length === 0 ? (
          <div className="py-16 text-center border border-[#262626] rounded-lg bg-[#0B0B0B]">
            <p className="text-sm text-[#A8A8A8]">
              No hay publicaciones que coincidan con tu búsqueda.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-1">
            {filteredPosts.map((post) => {
              const first = post.mediaItems[0];
              return (
                <button
                  key={post.id}
                  type="button"
                  onClick={() => onOpenPost(post)}
                  className="relative aspect-square bg-[#121212] overflow-hidden group cursor-pointer"
                >
                  {first && (
                    <MediaRenderer
                      item={first}
                      aspectClass="aspect-square"
                      autoPlay={false}
                      compact
                    />
                  )}
                  <div className="absolute top-2 right-2 text-white drop-shadow">
                    {post.kind === 'reel' || first?.mediaType === 'video' ? (
                      <Film className="w-4 h-4" />
                    ) : post.mediaItems.length > 1 ? (
                      <Layers className="w-4 h-4" />
                    ) : first?.mediaType === 'file' ? (
                      <FileText className="w-4 h-4" />
                    ) : null}
                  </div>
                  <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-4 text-xs font-semibold text-white tabular-nums">
                    <span>♥ {post.likesCount}</span>
                    <span>💬 {post.commentsCount}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
