import { Home } from "lucide-react";

interface AppLogoProps {
  size?: number;
  className?: string;
}

export function AppLogo({ size = 32, className = "" }: AppLogoProps) {
  const iconSize = Math.max(12, Math.round(size * 0.56));
  const radius = Math.max(6, Math.round(size * 0.28));

  return (
    <div
      style={{ width: size, height: size, borderRadius: radius }}
      className={`inline-flex shrink-0 select-none items-center justify-center bg-gradient-to-br from-blue-700 to-blue-900 text-white shadow-xs ${className}`}
      aria-hidden="true"
    >
      <Home style={{ width: iconSize, height: iconSize }} strokeWidth={2.25} />
    </div>
  );
}
