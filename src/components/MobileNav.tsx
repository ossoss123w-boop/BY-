import { Compass, Film, Heart, Home, MessageCircle, PlusSquare, Radio } from 'lucide-react';
import type { Member, NavTab } from '../types/social';
import { Avatar } from './Avatar';

interface MobileNavProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onOpenCreate: () => void;
  onOpenLive?: () => void;
  currentMember: Member;
  unreadCount: number;
  unreadMessagesCount: number;
  activeLivesCount?: number;
}

export function MobileTopBar({
  activeTab,
  onSelectTab,
  onOpenCreate,
  onOpenLive,
  unreadCount,
  unreadMessagesCount,
  activeLivesCount = 0,
}: Omit<MobileNavProps, 'currentMember'>) {
  return (
    <header className="md:hidden sticky top-0 z-30 h-[52px] bg-black/95 backdrop-blur-md border-b border-[#262626] px-4 flex items-center justify-between">
      <button
        type="button"
        onClick={() => onSelectTab('home')}
        className="font-wordmark text-2xl font-bold italic text-white whitespace-nowrap shrink-0"
      >
        By Oussama
      </button>
      <div className="flex items-center gap-1 shrink-0">
        {onOpenLive && (
          <button
            type="button"
            onClick={onOpenLive}
            className="relative min-w-[44px] min-h-[44px] flex items-center justify-center text-[#FF3040]"
            aria-label="Hacer directo"
          >
            <Radio className="w-6 h-6" />
            {activeLivesCount > 0 && (
              <span className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full bg-[#FF3040] animate-ping" />
            )}
          </button>
        )}
        <button
          type="button"
          onClick={onOpenCreate}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#F5F5F5]"
          aria-label="Crear"
        >
          <PlusSquare className="w-6 h-6" />
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('activity')}
          className="relative min-w-[44px] min-h-[44px] flex items-center justify-center text-[#F5F5F5]"
          aria-label="Actividad"
        >
          <Heart className={`w-6 h-6 ${activeTab === 'activity' ? 'fill-white' : ''}`} />
          {unreadCount > 0 && (
            <span className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full bg-[#FF3040]" />
          )}
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('messages')}
          className="relative min-w-[44px] min-h-[44px] flex items-center justify-center text-[#F5F5F5]"
          aria-label="Mensajes"
        >
          <MessageCircle className={`w-6 h-6 ${activeTab === 'messages' ? 'fill-white' : ''}`} />
          {unreadMessagesCount > 0 && (
            <span className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full bg-[#0095F6]" />
          )}
        </button>
      </div>
    </header>
  );
}

export function MobileBottomBar({
  activeTab,
  onSelectTab,
  currentMember,
  unreadMessagesCount,
}: Omit<MobileNavProps, 'unreadCount' | 'onOpenCreate'>) {
  return (
    <nav
      className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-14 bg-black/95 backdrop-blur-md border-t border-[#262626] grid grid-cols-5 items-center"
      aria-label="Navegación móvil"
    >
      <button
        type="button"
        onClick={() => onSelectTab('home')}
        className="min-h-[44px] flex items-center justify-center text-white"
        aria-label="Inicio"
      >
        <Home className={`w-6 h-6 ${activeTab === 'home' ? 'stroke-[2.6]' : 'stroke-[1.8]'}`} />
      </button>

      <button
        type="button"
        onClick={() => onSelectTab('explore')}
        className="min-h-[44px] flex items-center justify-center text-white"
        aria-label="Explorar"
      >
        <Compass className={`w-6 h-6 ${activeTab === 'explore' ? 'stroke-[2.6]' : 'stroke-[1.8]'}`} />
      </button>

      <button
        type="button"
        onClick={() => onSelectTab('reels')}
        className="min-h-[44px] flex items-center justify-center text-white"
        aria-label="Reels"
      >
        <Film className={`w-6 h-6 ${activeTab === 'reels' ? 'stroke-[2.6]' : 'stroke-[1.8]'}`} />
      </button>

      <button
        type="button"
        onClick={() => onSelectTab('messages')}
        className="relative min-h-[44px] flex items-center justify-center text-white"
        aria-label="Mensajes"
      >
        <MessageCircle
          className={`w-6 h-6 ${activeTab === 'messages' ? 'stroke-[2.6]' : 'stroke-[1.8]'}`}
        />
        {unreadMessagesCount > 0 && (
          <span className="absolute top-2.5 right-4 w-2 h-2 rounded-full bg-[#0095F6]" />
        )}
      </button>

      <button
        type="button"
        onClick={() => onSelectTab('profile')}
        className="min-h-[44px] flex items-center justify-center"
        aria-label="Perfil"
      >
        <div className={activeTab === 'profile' ? 'ring-2 ring-white rounded-full p-[1px]' : ''}>
          <Avatar src={currentMember.photoURL} username={currentMember.username} size="xs" />
        </div>
      </button>
    </nav>
  );
}
