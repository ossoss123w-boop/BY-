import {
  Bell,
  Compass,
  Film,
  Heart,
  Home,
  LogOut,
  Menu,
  MessageCircle,
  PlusSquare,
  Radio,
  User as UserIcon,
  Users,
} from 'lucide-react';
import { useState } from 'react';
import { enableMobileNotifications } from '../lib/pushService';
import type { Member, NavTab } from '../types/social';
import { Avatar } from './Avatar';

interface LeftSidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onOpenCreate: () => void;
  onOpenLive: () => void;
  onOpenMembersModal: () => void;
  onSignOut: () => void;
  currentMember: Member;
  unreadCount: number;
  unreadMessagesCount: number;
  activeLivesCount: number;
}

export function LeftSidebar({
  activeTab,
  onSelectTab,
  onOpenCreate,
  onOpenLive,
  onOpenMembersModal,
  onSignOut,
  currentMember,
  unreadCount,
  unreadMessagesCount,
  activeLivesCount,
}: LeftSidebarProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'home', label: 'Inicio', icon: Home },
    { id: 'reels', label: 'Reels', icon: Film },
    { id: 'explore', label: 'Explorar', icon: Compass },
    { id: 'messages', label: 'Mensajes', icon: MessageCircle, badge: unreadMessagesCount },
    { id: 'activity', label: 'Actividad', icon: Heart, badge: unreadCount },
  ];

  return (
    <aside className="hidden md:flex fixed top-0 left-0 bottom-0 z-30 w-[72px] xl:w-[244px] bg-black border-r border-[#262626] flex-col justify-between px-3 py-6">
      <div className="space-y-6">
        {/* Clean By Oussama wordmark (without Instagram icon) */}
        <button
          type="button"
          onClick={() => onSelectTab('home')}
          className="w-full flex items-center px-3 py-2 rounded-lg hover:bg-[#121212] transition-colors cursor-pointer"
          aria-label="By Oussama Inicio"
        >
          <span className="xl:hidden font-wordmark text-xl font-bold italic text-white tracking-tight">
            BO
          </span>
          <span className="hidden xl:inline font-wordmark text-2xl font-bold italic text-white tracking-tight whitespace-nowrap">
            By Oussama
          </span>
        </button>

        <nav className="space-y-1.5" aria-label="Navegación principal">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full h-12 px-3 rounded-lg flex items-center gap-4 transition-colors cursor-pointer group ${
                  isActive ? 'text-white font-bold' : 'text-[#F5F5F5] hover:bg-[#121212]'
                }`}
                aria-label={item.label}
              >
                <div className="relative shrink-0">
                  <Icon
                    className={`w-6 h-6 transition-transform group-hover:scale-105 ${
                      isActive ? 'stroke-[2.5]' : 'stroke-[1.9]'
                    }`}
                  />
                  {item.badge && item.badge > 0 ? (
                    <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#FF3040] border-2 border-black" />
                  ) : null}
                </div>
                <span className="hidden xl:inline text-[15px] whitespace-nowrap">
                  {item.label}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={onOpenCreate}
            className="w-full h-12 px-3 rounded-lg flex items-center gap-4 text-[#F5F5F5] hover:bg-[#121212] transition-colors cursor-pointer group"
            aria-label="Crear publicación"
          >
            <PlusSquare className="w-6 h-6 shrink-0 stroke-[1.9] group-hover:scale-105 transition-transform" />
            <span className="hidden xl:inline text-[15px] whitespace-nowrap">Crear</span>
          </button>

          <button
            type="button"
            onClick={onOpenLive}
            className="w-full h-12 px-3 rounded-lg flex items-center gap-4 text-[#F5F5F5] hover:bg-[#121212] transition-colors cursor-pointer group"
            aria-label="Directo en vivo"
          >
            <div className="relative shrink-0">
              <Radio className="w-6 h-6 text-[#FF3040] stroke-[2.1] group-hover:scale-105 transition-transform" />
              {activeLivesCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#FF3040] animate-ping" />
              )}
            </div>
            <span className="hidden xl:inline text-[15px] whitespace-nowrap">
              Directo
            </span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('profile')}
            className={`w-full h-12 px-3 rounded-lg flex items-center gap-4 transition-colors cursor-pointer group ${
              activeTab === 'profile'
                ? 'text-white font-bold'
                : 'text-[#F5F5F5] hover:bg-[#121212]'
            }`}
            aria-label="Perfil"
          >
            <div
              className={`rounded-full p-[1.5px] shrink-0 ${
                activeTab === 'profile' ? 'ring-2 ring-white' : ''
              }`}
            >
              {currentMember.photoURL ? (
                <Avatar src={currentMember.photoURL} username={currentMember.username} size="xs" />
              ) : (
                <UserIcon className="w-6 h-6" />
              )}
            </div>
            <span className="hidden xl:inline text-[15px] whitespace-nowrap">Perfil</span>
          </button>
        </nav>
      </div>

      {/* Bottom menu */}
      <div className="relative">
        {menuOpen && (
          <div className="absolute bottom-14 left-0 w-60 bg-[#262626] border border-[#363636] rounded-xl shadow-2xl overflow-hidden py-1.5 z-50">
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                void enableMobileNotifications(currentMember.uid);
              }}
              className="w-full px-4 py-3 text-left text-sm text-[#F5F5F5] hover:bg-[#363636] flex items-center gap-3 cursor-pointer"
            >
              <Bell className="w-4 h-4 text-[#0095F6]" />
              <span>Activar notificaciones</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onOpenMembersModal();
              }}
              className="w-full px-4 py-3 text-left text-sm text-[#F5F5F5] hover:bg-[#363636] flex items-center gap-3 cursor-pointer"
            >
              <Users className="w-4 h-4 text-[#0095F6]" />
              <span>Miembros del grupo</span>
            </button>
            <div className="h-px bg-[#363636] my-1" />
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onSignOut();
              }}
              className="w-full px-4 py-3 text-left text-sm text-[#ED4956] hover:bg-[#363636] flex items-center gap-3 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Cerrar sesión</span>
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => setMenuOpen((prev) => !prev)}
          className="w-full h-12 px-3 rounded-lg flex items-center gap-4 text-[#F5F5F5] hover:bg-[#121212] transition-colors cursor-pointer"
          aria-label="Más opciones"
        >
          <Menu className="w-6 h-6 shrink-0" />
          <span className="hidden xl:inline text-[15px] whitespace-nowrap">Más</span>
        </button>
      </div>
    </aside>
  );
}
