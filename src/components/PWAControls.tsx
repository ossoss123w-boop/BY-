import { Bell, BellOff, Download, Share, WifiOff, X } from 'lucide-react';
import { useState } from 'react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { usePWAInstall } from '../hooks/usePWAInstall';
import {
  enableMobileNotifications,
  getNotificationPermission,
} from '../lib/pushService';

export function OfflineIndicator() {
  const online = useOnlineStatus();
  if (online) return null;

  return (
    <div
      role="status"
      className="fixed top-14 md:top-3 left-1/2 -translate-x-1/2 z-50 px-3.5 py-2 rounded-lg bg-[#262626] border border-[#ED4956]/60 text-xs text-white flex items-center gap-2 shadow-xl"
    >
      <WifiOff className="w-3.5 h-3.5 text-[#ED4956]" />
      <span>Sin conexión · Mostrando datos guardados</span>
    </div>
  );
}

export function PWAInstallButton() {
  const { canInstallNatively, isIOS, isInstalled, triggerInstall } = usePWAInstall();
  const [iosGuideOpen, setIosGuideOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  if (isInstalled || dismissed || (!canInstallNatively && !isIOS)) {
    return null;
  }

  return (
    <>
      <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[#121212] border border-[#262626] mb-3 max-w-[470px] mx-auto">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-white">Instalar By Oussama en tu móvil</p>
          <p className="text-[11px] text-[#A8A8A8]">
            Ábrela como app y recibe avisos al instante.
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (canInstallNatively) {
                void triggerInstall();
              } else if (isIOS) {
                setIosGuideOpen(true);
              }
            }}
            className="px-3 py-1.5 rounded-lg bg-[#0095F6] hover:bg-[#1877F2] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Instalar
          </button>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label="Ocultar aviso de instalación"
            className="p-1.5 text-[#737373] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {iosGuideOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setIosGuideOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-[#181818] border border-[#262626] rounded-xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Instalar en iPhone / iPad</h3>
              <button
                type="button"
                onClick={() => setIosGuideOpen(false)}
                className="text-[#A8A8A8] hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <ol className="text-xs text-[#E5E5E5] space-y-2.5 list-decimal pl-4">
              <li>
                Abre esta web en <strong>Safari</strong>.
              </li>
              <li className="flex items-center gap-1.5">
                Toca el botón Compartir <Share className="w-3.5 h-3.5 text-[#0095F6] inline" /> abajo.
              </li>
              <li>
                Elige <strong>&quot;Añadir a pantalla de inicio&quot;</strong> y pulsa{' '}
                <strong>Añadir</strong>.
              </li>
              <li>Ábrela desde el icono en tu pantalla y activa las notificaciones.</li>
            </ol>
          </div>
        </div>
      )}
    </>
  );
}

interface NotificationBannerProps {
  uid: string;
}

export function NotificationPermissionBanner({ uid }: NotificationBannerProps) {
  const [permission, setPermission] = useState(getNotificationPermission);
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  if (permission === 'unsupported' || permission === 'granted' || dismissed) {
    return null;
  }

  const handleEnable = async () => {
    setBusy(true);
    try {
      const res = await enableMobileNotifications(uid);
      setPermission(res.permission);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[#121212] border border-[#262626] mb-3 max-w-[470px] mx-auto">
      <div className="flex items-center gap-2.5 min-w-0">
        {permission === 'denied' ? (
          <BellOff className="w-4 h-4 text-[#ED4956] shrink-0" />
        ) : (
          <Bell className="w-4 h-4 text-[#0095F6] shrink-0" />
        )}
        <div className="min-w-0">
          <p className="text-xs font-semibold text-white">
            {permission === 'denied'
              ? 'Notificaciones bloqueadas en tu navegador'
              : 'Activar notificaciones en el móvil'}
          </p>
          <p className="text-[11px] text-[#A8A8A8]">
            {permission === 'denied'
              ? 'Permítelas en los ajustes del navegador para recibir avisos de publicaciones, chats y llamadas.'
              : 'Recibe alertas cuando alguien suba algo, envíe audios o te llame.'}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {permission !== 'denied' && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleEnable()}
            className="px-3 py-1.5 rounded-lg bg-[#0095F6] hover:bg-[#1877F2] text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
          >
            {busy ? 'Activando...' : 'Activar'}
          </button>
        )}
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Cerrar"
          className="p-1.5 text-[#737373] hover:text-white cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
