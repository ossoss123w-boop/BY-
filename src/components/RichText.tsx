import type { Member } from '../types/social';

interface RichTextProps {
  text: string;
  members?: Member[];
  onOpenProfile?: (uid: string) => void;
}

export function RichText({ text, members = [], onOpenProfile }: RichTextProps) {
  const parts = text.split(/(@[a-zA-Z0-9_.]+|#[a-zA-Z0-9_áéíóúñÁÉÍÓÚÑ]+)/g);

  return (
    <span className="whitespace-pre-wrap break-words">
      {parts.map((part, idx) => {
        if (part.startsWith('@') && part.length > 1) {
          const uname = part.slice(1).toLowerCase();
          const matched = members.find((m) => m.username.toLowerCase() === uname);
          if (matched && onOpenProfile) {
            return (
              <button
                key={idx}
                type="button"
                onClick={() => onOpenProfile(matched.uid)}
                className="text-[#0095F6] hover:underline font-medium cursor-pointer"
              >
                {part}
              </button>
            );
          }
          return (
            <span key={idx} className="text-[#E0F1FF]">
              {part}
            </span>
          );
        }

        if (part.startsWith('#') && part.length > 1) {
          return (
            <span key={idx} className="text-[#E0F1FF]">
              {part}
            </span>
          );
        }

        return <span key={idx}>{part}</span>;
      })}
    </span>
  );
}
