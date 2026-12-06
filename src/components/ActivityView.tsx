import { Heart, MessageCircle, Repeat2, UserPlus } from 'lucide-react';
import { useEffect } from 'react';
import { useResolvedMediaUrl } from '../hooks/useResolvedMediaUrl';
import { formatRelativeTimeEs, markNotificationsRead } from '../lib/socialService';
import type { ActivityNotification, Post } from '../types/social';
import { Avatar } from './Avatar';

function NotificationThumb({ thumbUrl }: { thumbUrl: string }) {
  const resolved = useResolvedMediaUrl(thumbUrl);
  if (!resolved) {
    return (
      <span className="text-[10px] text-[#A8A8A8] flex items-center justify-center w-full h-full">
        Ver
      </span>
    );
  }
  return (
    <img
      src={resolved}
      alt="Publicación"
      referrerPolicy="no-referrer"
      className="w-full h-full object-cover"
    />
  );
}

interface ActivityViewProps {
  notifications: ActivityNotification[];
  posts: Post[];
  onOpenPost: (post: Post) => void;
  onOpenProfile: (uid: string) => void;
}

export function ActivityView({
  notifications,
  posts,
  onOpenPost,
  onOpenProfile,
}: ActivityViewProps) {
  useEffect(() => {
    void markNotificationsRead(notifications);
  }, [notifications]);

  const getIcon = (type: ActivityNotification['type']) => {
    switch (type) {
      case 'like':
        return <Heart className="w-4 h-4 text-[#FF3040] fill-[#FF3040]" />;
      case 'comment':
        return <MessageCircle className="w-4 h-4 text-[#0095F6]" />;
      case 'repost':
        return <Repeat2 className="w-4 h-4 text-[#00BA7C]" />;
      case 'follow':
        return <UserPlus className="w-4 h-4 text-white" />;
    }
  };

  return (
    <div className="max-w-[600px] mx-auto px-4 py-6 space-y-6">
      <div className="border-b border-[#262626] pb-3">
        <h2 className="text-xl font-bold text-white">Actividad</h2>
        <p className="text-xs text-[#A8A8A8]">
          Me gusta, comentarios, reposts y seguidores de tus amigos
        </p>
      </div>

      {notifications.length === 0 ? (
        <div className="py-16 text-center space-y-2 border border-[#262626] rounded-xl bg-[#0B0B0B]">
          <Heart className="w-10 h-10 text-[#737373] mx-auto" />
          <p className="text-sm font-semibold text-white">Sin actividad todavía</p>
          <p className="text-xs text-[#A8A8A8]">
            Cuando tus amigos den me gusta o comenten tus publicaciones aparecerá aquí.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-[#1A1A1A]">
          {notifications.map((n) => {
            const linkedPost = n.postId
              ? posts.find((p) => p.id === n.postId)
              : undefined;
            return (
              <div
                key={n.id}
                className="py-3.5 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar
                    src={n.actorPhotoURL}
                    username={n.actorUsername}
                    size="md"
                    onClick={() => onOpenProfile(n.actorId)}
                  />
                  <div className="min-w-0 text-sm">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => onOpenProfile(n.actorId)}
                        className="font-semibold text-white hover:underline cursor-pointer"
                      >
                        {n.actorUsername}
                      </button>
                      <span className="text-[#D4D4D4]">{n.previewText}</span>
                      <span className="text-xs text-[#737373]">
                        {formatRelativeTimeEs(n.createdAt)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  {getIcon(n.type)}
                  {linkedPost ? (
                    <button
                      type="button"
                      onClick={() => onOpenPost(linkedPost)}
                      className="w-11 h-11 rounded bg-[#262626] overflow-hidden border border-[#363636] cursor-pointer"
                    >
                      {n.postThumbUrl ? (
                        <NotificationThumb thumbUrl={n.postThumbUrl} />
                      ) : (
                        <span className="text-[10px] text-[#A8A8A8] flex items-center justify-center w-full h-full">
                          Ver
                        </span>
                      )}
                    </button>
                  ) : n.postThumbUrl ? (
                    <div className="w-11 h-11 rounded bg-[#262626] overflow-hidden border border-[#363636]">
                      <NotificationThumb thumbUrl={n.postThumbUrl} />
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
