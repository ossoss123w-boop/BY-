import { Users, X } from 'lucide-react';
import type { Member } from '../types/social';
import { Avatar } from './Avatar';

interface FriendsAdminModalProps {
  currentMember: Member;
  members: Member[];
  onClose: () => void;
  onOpenProfile: (uid: string) => void;
}

export function FriendsAdminModal({
  currentMember,
  members,
  onClose,
  onOpenProfile,
}: FriendsAdminModalProps) {
  const isAdmin = currentMember.role === 'admin';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-[#181818] border border-[#262626] rounded-xl overflow-hidden shadow-2xl max-h-[88vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#262626] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-[#0095F6]" />
            <h2 className="text-base font-bold text-white">
              Miembros de By Oussama
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[#A8A8A8] hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {isAdmin && (
            <div className="p-3.5 rounded-lg bg-[#121212] border border-[#262626] text-xs text-[#A8A8A8] leading-relaxed">
              Para añadir a un amigo nuevo, créale su usuario y contraseña en{' '}
              <span className="text-white font-medium">
                Firebase Console → Authentication → Users
              </span>{' '}
              y pásale sus credenciales directamente.
            </div>
          )}

          <section className="space-y-3">
            <h3 className="text-xs font-semibold text-[#A8A8A8] uppercase tracking-wider">
              Amigos dentro del club ({members.length})
            </h3>
            <div className="space-y-2">
              {members.map((m) => (
                <button
                  key={m.uid}
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenProfile(m.uid);
                  }}
                  className="w-full flex items-center justify-between gap-3 p-2.5 rounded-lg hover:bg-[#262626] transition-colors text-left cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar src={m.photoURL} username={m.username} size="sm" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">
                        @{m.username}
                      </p>
                      <p className="text-xs text-[#A8A8A8] truncate">{m.displayName}</p>
                    </div>
                  </div>
                  <span className="text-xs text-[#737373]">
                    {m.role === 'admin' ? 'Oussama (Admin)' : 'Amigo'}
                  </span>
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
