import { Heart, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import type { Member } from '../types/social';
import { Avatar } from './Avatar';

interface LikesModalProps {
  postId: string;
  members: Member[];
  currentMember: Member;
  followingIds: Set<string>;
  onToggleFollow: (targetUid: string) => void;
  onOpenProfile: (uid: string) => void;
  onClose: () => void;
}

export function LikesModal({
  postId,
  members,
  currentMember,
  followingIds,
  onToggleFollow,
  onOpenProfile,
  onClose,
}: LikesModalProps) {
  const [likerIds, setLikerIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const snap = await getDocs(
          query(
            collection(db, 'posts', postId, 'likes'),
            where('visibility', '==', 'circle'),
            limit(100),
          ),
        );
        if (active) {
          setLikerIds(snap.docs.map((d) => d.id));
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [postId]);

  const likerMembers = likerIds
    .map((uid) => members.find((m) => m.uid === uid))
    .filter((m): m is Member => Boolean(m));

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm bg-[#181818] border border-[#262626] rounded-xl overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[#262626] flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Heart className="w-4 h-4 fill-[#FF3040] text-[#FF3040]" />
            <span>Me gusta ({likerIds.length})</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="text-[#A8A8A8] hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto p-3 space-y-2.5">
          {loading ? (
            <p className="text-xs text-[#A8A8A8] text-center py-6">Cargando...</p>
          ) : likerMembers.length === 0 ? (
            <p className="text-xs text-[#A8A8A8] text-center py-6">
              Nadie ha dado me gusta todavía.
            </p>
          ) : (
            likerMembers.map((m) => {
              const isSelf = m.uid === currentMember.uid;
              const isFollowing = followingIds.has(m.uid);
              return (
                <div
                  key={m.uid}
                  className="flex items-center justify-between gap-3 py-1"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenProfile(m.uid);
                    }}
                    className="flex items-center gap-2.5 min-w-0 cursor-pointer"
                  >
                    <Avatar src={m.photoURL} username={m.username} size="sm" />
                    <div className="text-left min-w-0">
                      <span className="text-xs font-semibold text-white block truncate hover:underline">
                        {m.username}
                      </span>
                      <span className="text-[11px] text-[#A8A8A8] block truncate">
                        {m.displayName}
                      </span>
                    </div>
                  </button>

                  {!isSelf && (
                    <button
                      type="button"
                      onClick={() => onToggleFollow(m.uid)}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold shrink-0 cursor-pointer ${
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
            })
          )}
        </div>
      </div>
    </div>
  );
}
