interface AppLogoProps {
  size?: number;
  className?: string;
}

export function AppLogo({ size = 32, className = "" }: AppLogoProps) {
  return (
    <img
      src="/logo-sm.png"
      alt="The Village"
      width={size}
      height={size}
      draggable={false}
      style={{ width: size, height: size }}
      className={`inline-block shrink-0 select-none object-contain drop-shadow-2xs ${className}`}
    />
  );
}
