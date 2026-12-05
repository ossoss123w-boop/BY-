import type { Member } from '../types/social';
import { Avatar } from './Avatar';

interface RightSidebarProps {
  currentMember: Member;
  members: Member[];
  followingIds: Set<string>;
  onToggleFollow: (targetMember: Member) => void;
  onOpenProfile: (uid: string) => void;
  onOpenExplore: () => void;
  onOpenMembersModal: () => void;
}

export function RightSidebar({
  currentMember,
  members,
  followingIds,
  onToggleFollow,
  onOpenProfile,
  onOpenExplore,
  onOpenMembersModal,
}: RightSidebarProps) {
  const otherMembers = members.filter((m) => m.uid !== currentMember.uid).slice(0, 5);

  return (
    <aside className="hidden lg:block w-[320px] shrink-0 pt-6 pl-8">
      {/* Current user row */}
      <div className="flex items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-3 min-w-0">
          <Avatar
            src={currentMember.photoURL}
            username={currentMember.username}
            size="md"
            onClick={() => onOpenProfile(currentMember.uid)}
          />
          <div className="min-w-0">
            <button
              type="button"
              onClick={() => onOpenProfile(currentMember.uid)}
              className="text-sm font-semibold text-[#F5F5F5] truncate block hover:text-[#A8A8A8] cursor-pointer"
            >
              {currentMember.username}
            </button>
            <p className="text-xs text-[#A8A8A8] truncate">{currentMember.displayName}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onOpenProfile(currentMember.uid)}
          className="text-xs font-semibold text-[#0095F6] hover:text-white shrink-0 cursor-pointer"
        >
          Perfil
        </button>
      </div>

      {/* Friends Suggestions Header */}
      <div className="flex items-center justify-between mb-3">
        <span className="text-sm font-semibold text-[#A8A8A8]">
          Amigos en el grupo
        </span>
        <button
          type="button"
          onClick={onOpenExplore}
          className="text-xs font-semibold text-[#F5F5F5] hover:text-[#A8A8A8] cursor-pointer"
        >
          Ver todo
        </button>
      </div>

      {/* Friends list */}
      <div className="space-y-3.5 mb-6">
        {otherMembers.length === 0 ? (
          <div className="bg-[#121212] border border-[#262626] rounded-lg p-4 space-y-2.5">
            <p className="text-xs text-[#F5F5F5] font-medium">
              Aún no hay otros amigos conectados
            </p>
            <p className="text-xs text-[#A8A8A8] leading-relaxed">
              Crea las cuentas de tus amigos en Firebase Authentication y pásales su usuario y contraseña para que entren.
            </p>
          </div>
        ) : (
          otherMembers.map((friend) => {
            const isFollowing = followingIds.has(friend.uid);
            return (
              <div key={friend.uid} className="flex items-center justify-between gap-3">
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
                      className="text-sm font-semibold text-[#F5F5F5] truncate block hover:text-[#A8A8A8] cursor-pointer"
                    >
                      {friend.username}
                    </button>
                    <p className="text-xs text-[#737373] truncate">
                      {friend.role === 'admin' ? 'Creador · By Oussama' : friend.displayName}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onToggleFollow(friend)}
                  className={`text-xs font-semibold shrink-0 cursor-pointer ${
                    isFollowing
                      ? 'text-[#A8A8A8] hover:text-white'
                      : 'text-[#0095F6] hover:text-white'
                  }`}
                >
                  {isFollowing ? 'Siguiendo' : 'Seguir'}
                </button>
              </div>
            );
          })
        )}
      </div>

      <div className="mb-6">
        <button
          type="button"
          onClick={onOpenMembersModal}
          className="text-xs font-medium text-[#0095F6] hover:text-white cursor-pointer"
        >
          Ver miembros del grupo
        </button>
      </div>

      {/* Quiet Footer */}
      <footer className="text-[11px] text-[#737373] space-y-2 leading-relaxed">
        <p>By Oussama · Privado · Fotos · Vídeos · Reels · Historias</p>
        <p>© 2026 BY OUSSAMA — SOLO PARA AMIGOS</p>
      </footer>
    </aside>
  );
}
