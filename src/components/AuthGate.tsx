import { useState } from 'react';
import {
  sendEmailVerification,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import { Eye, EyeOff, Lock, LogOut, MailCheck } from 'lucide-react';
import { ADMIN_EMAIL, auth } from '../lib/firebase';
import {
  bootstrapAdminMember,
  createMemberProfile,
  sanitizeUsername,
} from '../lib/socialService';
import { SCHEMA_LIMITS, type Member } from '../types/social';

interface AuthGateProps {
  firebaseUser: User | null;
  bootstrapping: boolean;
  permissionError?: string;
  onMemberJoined: (member: Member) => void;
}

export function AuthGate({
  firebaseUser,
  bootstrapping,
  permissionError,
  onMemberJoined,
}: AuthGateProps) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const defaultPrefix = firebaseUser?.email?.split('@')[0] || '';
  const [username, setUsername] = useState(
    defaultPrefix ? sanitizeUsername(defaultPrefix) : '',
  );
  const [displayName, setDisplayName] = useState(
    firebaseUser?.displayName || defaultPrefix || '',
  );
  const [bio, setBio] = useState('');
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handlePasswordSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfoMsg('');

    const raw = identifier.trim();
    if (!raw || !password) {
      setError('Introduce tu usuario/correo y contraseña.');
      return;
    }

    const emailToUse = raw.includes('@') ? raw : `${raw}@byoussama.app`;

    setSubmitting(true);
    try {
      const cred = await signInWithEmailAndPassword(auth, emailToUse, password);
      if (cred.user.email === ADMIN_EMAIL && cred.user.emailVerified) {
        const adminMember = await bootstrapAdminMember(cred.user);
        onMemberJoined(adminMember);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (
        msg.includes('invalid-credential') ||
        msg.includes('wrong-password') ||
        msg.includes('user-not-found')
      ) {
        setError('Usuario o contraseña incorrectos.');
      } else if (msg.includes('invalid-email')) {
        setError('Formato de correo inválido.');
      } else if (msg.includes('operation-not-allowed')) {
        setError(
          'Activa el proveedor "Correo electrónico/Contraseña" en Firebase Console -> Authentication.',
        );
      } else if (msg.includes('too-many-requests')) {
        setError('Demasiados intentos. Espera unos minutos e inténtalo de nuevo.');
      } else {
        setError('No se pudo iniciar sesión. Revisa tus credenciales.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompleteProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setError('');
    setInfoMsg('');
    setSubmitting(true);
    try {
      if (firebaseUser.email === ADMIN_EMAIL && firebaseUser.emailVerified) {
        const adminMember = await bootstrapAdminMember(firebaseUser);
        onMemberJoined(adminMember);
        return;
      }
      const member = await createMemberProfile(firebaseUser, {
        username: username || sanitizeUsername(firebaseUser.email?.split('@')[0] || 'amigo'),
        displayName: displayName || firebaseUser.email?.split('@')[0] || 'Amigo',
        bio,
      });
      onMemberJoined(member);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : '';
      if (
        rawMsg.includes('Missing or insufficient permissions') ||
        rawMsg.includes('permission-denied')
      ) {
        setError(
          'Firestore bloqueó el acceso. Ve a Firebase Console (insta-399f7) → Firestore → Reglas, pega las reglas que te pasé y pulsa Publicar.',
        );
      } else {
        setError(rawMsg || 'No se pudo crear tu perfil.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendAdminVerification = async () => {
    if (!firebaseUser) return;
    setError('');
    try {
      await sendEmailVerification(firebaseUser);
      setInfoMsg(
        `Correo de verificación enviado a ${firebaseUser.email}. Confírmalo y recarga la página.`,
      );
    } catch {
      setError('No se pudo enviar el correo de verificación.');
    }
  };

  if (bootstrapping) {
    return (
      <div className="min-h-screen bg-black flex flex-col items-center justify-center p-6">
        <div className="font-wordmark text-3xl font-bold italic text-white mb-3">
          By Oussama
        </div>
        <p className="text-sm text-[#A8A8A8]">Cargando tu círculo privado...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-black text-[#F5F5F5] flex items-center justify-center p-4">
      <div className="w-full max-w-[380px] space-y-4">
        <div className="bg-[#000000] border border-[#262626] rounded-lg px-8 py-9 space-y-6">
          <div className="text-center space-y-2">
            <h1 className="font-wordmark text-4xl font-bold italic tracking-tight text-white">
              By Oussama
            </h1>
            <p className="text-xs text-[#A8A8A8] leading-relaxed">
              Red privada solo para Oussama y sus amigos. Fotos, vídeos, reels, historias, chat, audios y llamadas.
            </p>
          </div>

          {!firebaseUser ? (
            <form onSubmit={handlePasswordSignIn} className="space-y-3.5">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#A8A8A8]">
                  Usuario o correo
                </label>
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="tu_usuario@correo.com"
                  className="w-full h-10 px-3 rounded-lg bg-[#121212] border border-[#262626] focus:border-[#A8A8A8] outline-none text-sm text-white"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#A8A8A8]">
                  Contraseña
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full h-10 pl-3 pr-10 rounded-lg bg-[#121212] border border-[#262626] focus:border-[#A8A8A8] outline-none text-sm text-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#737373] hover:text-white cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 rounded-lg bg-[#0095F6] hover:bg-[#1877F2] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {submitting ? 'Entrando...' : 'Iniciar sesión'}
              </button>

              <div className="flex items-center gap-2 text-xs text-[#737373] justify-center pt-1">
                <Lock className="w-3.5 h-3.5" />
                <span>Inicia con las credenciales que te dio Oussama</span>
              </div>
            </form>
          ) : (
            <form onSubmit={handleCompleteProfile} className="space-y-3.5">
              <div className="flex items-center justify-between text-xs text-[#A8A8A8] bg-[#121212] border border-[#262626] rounded-lg px-3 py-2">
                <span className="truncate">{firebaseUser.email}</span>
                <button
                  type="button"
                  onClick={() => void signOut(auth)}
                  className="text-[#0095F6] hover:text-white font-medium ml-2 shrink-0 flex items-center gap-1 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Salir
                </button>
              </div>

              {firebaseUser.email === ADMIN_EMAIL && !firebaseUser.emailVerified && (
                <div className="bg-[#121212] border border-[#262626] rounded-lg p-3 space-y-2">
                  <p className="text-xs text-[#A8A8A8]">
                    Verifica tu correo para activar permisos de administrador, o entra ahora como miembro:
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleSendAdminVerification()}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0095F6] hover:text-white cursor-pointer"
                  >
                    <MailCheck className="w-3.5 h-3.5" />
                    Enviar verificación a {firebaseUser.email}
                  </button>
                </div>
              )}

              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#A8A8A8]">
                  Nombre de usuario
                </label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  maxLength={SCHEMA_LIMITS.usernameMax}
                  placeholder="tu_usuario"
                  className="w-full h-10 px-3 rounded-lg bg-[#121212] border border-[#262626] focus:border-[#A8A8A8] outline-none text-sm text-white"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#A8A8A8]">
                  Nombre visible
                </label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  maxLength={SCHEMA_LIMITS.displayNameMax}
                  placeholder="Tu nombre"
                  className="w-full h-10 px-3 rounded-lg bg-[#121212] border border-[#262626] focus:border-[#A8A8A8] outline-none text-sm text-white"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#A8A8A8]">
                  Bio corta (opcional)
                </label>
                <input
                  type="text"
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  maxLength={SCHEMA_LIMITS.bioMax}
                  placeholder="De locos con los panas"
                  className="w-full h-10 px-3 rounded-lg bg-[#121212] border border-[#262626] focus:border-[#A8A8A8] outline-none text-sm text-white"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 rounded-lg bg-[#0095F6] hover:bg-[#1877F2] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {submitting ? 'Entrando...' : 'Entrar a By Oussama'}
              </button>
            </form>
          )}

          {infoMsg && (
            <p className="text-xs text-[#00BA7C] text-center leading-relaxed">{infoMsg}</p>
          )}
          {(error || permissionError) && (
            <p className="text-xs text-[#ED4956] text-center leading-relaxed">
              {error || permissionError}
            </p>
          )}
        </div>

        <p className="text-center text-xs text-[#737373]">
          By Oussama · Solo amigos autorizados
        </p>
      </div>
    </div>
  );
}
