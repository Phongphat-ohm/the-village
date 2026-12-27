import type { BackgroundImageStyle } from "../../../types/couponCard";

/**
 * Renders the absolute background image + optional color tint overlay layers
 * behind container/box children. Works 100% identically in interactive preview & html-to-image PDF.
 */
export function BackgroundImageLayers({
  bg,
}: {
  bg?: BackgroundImageStyle | null;
}) {
  if (!bg || !bg.dataUrl) return null;

  const bgSize =
    bg.fit === "contain"
      ? "contain"
      : bg.fit === "fill"
        ? "100% 100%"
        : bg.fit === "custom"
          ? `${Math.max(10, Math.min(400, bg.scalePct ?? 100))}% auto`
          : "cover";

  const blurPx = Math.max(0, Math.min(24, bg.blurPx || 0));
  const opacity = Math.max(0, Math.min(100, bg.opacity ?? 100)) / 100;
  const overlayOpacity = Math.max(0, Math.min(95, bg.overlayOpacity ?? 0)) / 100;

  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0"
        style={{
          backgroundImage: `url("${bg.dataUrl}")`,
          backgroundSize: bgSize,
          backgroundPosition: `${bg.posX ?? 50}% ${bg.posY ?? 50}%`,
          backgroundRepeat: bg.repeat || "no-repeat",
          opacity,
          filter: blurPx > 0 ? `blur(${blurPx}px)` : undefined,
          transform: blurPx > 0 ? "scale(1.06)" : undefined,
        }}
      />
      {bg.overlayColor && overlayOpacity > 0 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0"
          style={{
            backgroundColor: bg.overlayColor,
            opacity: overlayOpacity,
          }}
        />
      )}
    </>
  );
}
