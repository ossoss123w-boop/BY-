import { Bookmark, Film, Grid, Layers, MessageCircle, Phone, ShieldCheck, X } from 'lucide-react';
import { useState } from 'react';
import { updateMemberProfile, uploadFilesToServer } from '../lib/socialService';
import { SCHEMA_LIMITS, type Member, type Post } from '../types/social';
import { Avatar } from './Avatar';
import { MediaRenderer } from './MediaRenderer';

interface ProfileViewProps {
  member: Member;
  currentMember: Member;
  posts: Post[];
  savedPosts: Post[];
  isFollowing: boolean;
  onToggleFollow: () => void;
  onOpenPost: (post: Post) => void;
  onOpenCreate: () => void;
  onOpenInvites: () => void;
  onOpenChat?: (memberUid: string) => void;
  onStartCall?: (member: Member) => void;
}

export function ProfileView({
  member,
  currentMember,
  posts,
  savedPosts,
  isFollowing,
  onToggleFollow,
  onOpenPost,
  onOpenCreate,
  onOpenInvites,
  onOpenChat,
  onStartCall,
}: ProfileViewProps) {
  const isOwnProfile = member.uid === currentMember.uid;
  const [profileTab, setProfileTab] = useState<'posts' | 'reels' | 'saved'>('posts');
  const [editing, setEditing] = useState(false);

  const [username, setUsername] = useState(member.username);
  const [displayName, setDisplayName] = useState(member.displayName);
  const [bio, setBio] = useState(member.bio);
  const [photoURL, setPhotoURL] = useState(member.photoURL);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState('');

  const userPosts = posts.filter((p) => p.authorId === member.uid);
  const userReels = userPosts.filter((p) => p.kind === 'reel');

  const activeList =
    profileTab === 'reels'
      ? userReels
      : profileTab === 'saved'
      ? savedPosts
      : userPosts;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setEditError('');
    try {
      await updateMemberProfile(member.uid, {
        username,
        displayName,
        bio,
        photoURL,
      });
      setEditing(false);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'No se pudo actualizar el perfil.');
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarUpload = async (files: FileList | null) => {
    if (!files || !files[0]) return;
    setSaving(true);
    try {
      const uploaded = await uploadFilesToServer([files[0]]);
      if (uploaded[0]) {
        setPhotoURL(uploaded[0].url);
      }
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Error al subir foto.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-[935px] mx-auto px-4 md:px-6 py-6 md:py-10 space-y-8">
      {/* Instagram Profile Header */}
      <section className="flex flex-col sm:flex-row items-start sm:items-center gap-6 md:gap-14 pb-6 border-b border-[#262626]">
        <div className="mx-auto sm:mx-0">
          <Avatar src={member.photoURL} username={member.username} size="xl" />
        </div>

        <div className="flex-1 space-y-4 w-full">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-semibold text-white">{member.username}</h1>

            {isOwnProfile ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setUsername(member.username);
                    setDisplayName(member.displayName);
                    setBio(member.bio);
                    setPhotoURL(member.photoURL);
                    setEditing(true);
                  }}
                  className="px-4 py-1.5 rounded-lg bg-[#262626] hover:bg-[#363636] text-xs font-semibold text-white transition-colors cursor-pointer"
                >
                  Editar perfil
                </button>
                <button
                  type="button"
                  onClick={onOpenInvites}
                  className="px-4 py-1.5 rounded-lg bg-[#262626] hover:bg-[#363636] text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-[#0095F6]" />
                  Miembros
                </button>
              </>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={onToggleFollow}
                  className={`px-5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    isFollowing
                      ? 'bg-[#262626] hover:bg-[#363636] text-white'
                      : 'bg-[#0095F6] hover:bg-[#1877F2] text-white'
                  }`}
                >
                  {isFollowing ? 'Siguiendo' : 'Seguir'}
                </button>
                {onOpenChat && (
                  <button
                    type="button"
                    onClick={() => onOpenChat(member.uid)}
                    className="px-4 py-1.5 rounded-lg bg-[#262626] hover:bg-[#363636] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    Mensaje
                  </button>
                )}
                {onStartCall && (
                  <button
                    type="button"
                    onClick={() => onStartCall(member)}
                    className="px-3.5 py-1.5 rounded-lg bg-[#262626] hover:bg-[#363636] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Phone className="w-3.5 h-3.5 text-[#0095F6]" />
                    Llamar
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Stats row */}
          <div className="flex items-center gap-6 text-sm text-[#F5F5F5]">
            <span>
              <strong className="tabular-nums font-semibold">{userPosts.length}</strong>{' '}
              <span className="text-[#A8A8A8]">publicaciones</span>
            </span>
            <span>
              <strong className="tabular-nums font-semibold">{member.followersCount}</strong>{' '}
              <span className="text-[#A8A8A8]">seguidores</span>
            </span>
            <span>
              <strong className="tabular-nums font-semibold">{member.followingCount}</strong>{' '}
              <span className="text-[#A8A8A8]">seguidos</span>
            </span>
          </div>

          <div className="space-y-1 text-sm">
            <p className="font-semibold text-white">
              {member.displayName}
              {member.role === 'admin' && (
                <span className="text-xs font-normal text-[#A8A8A8] ml-2">
                  · Creador de By Oussama
                </span>
              )}
            </p>
            {member.bio && (
              <p className="text-[#F5F5F5] whitespace-pre-wrap break-words">{member.bio}</p>
            )}
          </div>
        </div>
      </section>

      {/* Profile Tabs */}
      <div className="flex items-center justify-center gap-8 border-b border-[#262626] -mt-8">
        <button
          type="button"
          onClick={() => setProfileTab('posts')}
          className={`py-3 flex items-center gap-2 text-xs font-semibold tracking-wider uppercase border-t transition-colors cursor-pointer ${
            profileTab === 'posts'
              ? 'border-white text-white'
              : 'border-transparent text-[#A8A8A8] hover:text-white'
          }`}
        >
          <Grid className="w-3.5 h-3.5" />
          Publicaciones
        </button>

        <button
          type="button"
          onClick={() => setProfileTab('reels')}
          className={`py-3 flex items-center gap-2 text-xs font-semibold tracking-wider uppercase border-t transition-colors cursor-pointer ${
            profileTab === 'reels'
              ? 'border-white text-white'
              : 'border-transparent text-[#A8A8A8] hover:text-white'
          }`}
        >
          <Film className="w-3.5 h-3.5" />
          Reels
        </button>

        {isOwnProfile && (
          <button
            type="button"
            onClick={() => setProfileTab('saved')}
            className={`py-3 flex items-center gap-2 text-xs font-semibold tracking-wider uppercase border-t transition-colors cursor-pointer ${
              profileTab === 'saved'
                ? 'border-white text-white'
                : 'border-transparent text-[#A8A8A8] hover:text-white'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5" />
            Guardados
          </button>
        )}
      </div>

      {/* Posts Grid */}
      {activeList.length === 0 ? (
        <div className="py-16 text-center space-y-3">
          <p className="text-base font-semibold text-white">
            {profileTab === 'saved'
              ? 'No tienes publicaciones guardadas'
              : profileTab === 'reels'
              ? 'Aún no hay Reels'
              : 'Aún no hay publicaciones'}
          </p>
          {isOwnProfile && profileTab !== 'saved' && (
            <button
              type="button"
              onClick={onOpenCreate}
              className="px-4 py-2 rounded-lg bg-[#0095F6] hover:bg-[#1877F2] text-xs font-semibold text-white cursor-pointer"
            >
              Subir tu primera publicación
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-1">
          {activeList.map((post) => {
            const first = post.mediaItems[0];
            return (
              <button
                key={post.id}
                type="button"
                onClick={() => onOpenPost(post)}
                className={`relative ${
                  profileTab === 'reels' ? 'aspect-[9/16]' : 'aspect-square'
                } bg-[#121212] overflow-hidden group cursor-pointer`}
              >
                {first && (
                  <MediaRenderer
                    item={first}
                    aspectClass={profileTab === 'reels' ? 'aspect-[9/16]' : 'aspect-square'}
                    autoPlay={false}
                    compact
                  />
                )}
                {post.mediaItems.length > 1 && (
                  <Layers className="w-4 h-4 text-white absolute top-2 right-2 drop-shadow" />
                )}
                <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-4 text-xs font-semibold text-white tabular-nums">
                  <span>♥ {post.likesCount}</span>
                  <span>💬 {post.commentsCount}</span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Edit Profile Modal */}
      {editing && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setEditing(false)}
        >
          <div
            className="w-full max-w-md bg-[#181818] border border-[#262626] rounded-xl p-6 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-white">Editar perfil</h2>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="text-[#A8A8A8] hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div className="flex items-center gap-4">
                <Avatar src={photoURL} username={username} size="lg" />
                <label className="text-xs font-semibold text-[#0095F6] hover:text-white cursor-pointer">
                  Cambiar foto de perfil
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => void handleAvatarUpload(e.target.files)}
                    className="hidden"
                  />
                </label>
              </div>

              <div className="space-y-1">
                <label className="text-xs text-[#A8A8A8]">Usuario</label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  maxLength={SCHEMA_LIMITS.usernameMax}
                  className="w-full h-10 px-3 rounded-lg bg-[#121212] border border-[#262626] text-sm text-white outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs text-[#A8A8A8]">Nombre</label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  maxLength={SCHEMA_LIMITS.displayNameMax}
                  className="w-full h-10 px-3 rounded-lg bg-[#121212] border border-[#262626] text-sm text-white outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs text-[#A8A8A8]">Biografía</label>
                <textarea
                  rows={3}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  maxLength={SCHEMA_LIMITS.bioMax}
                  className="w-full p-3 rounded-lg bg-[#121212] border border-[#262626] text-sm text-white outline-none resize-none"
                />
              </div>

              {editError && <p className="text-xs text-[#ED4956]">{editError}</p>}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="px-4 py-2 rounded-lg bg-[#262626] text-xs font-semibold text-white cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-[#0095F6] hover:bg-[#1877F2] text-xs font-semibold text-white cursor-pointer"
                >
                  {saving ? 'Guardando...' : 'Guardar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
