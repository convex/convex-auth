import { Html } from "@react-three/drei";
import type { ReactNode } from "react";

/**
 * A caption that keeps one size on screen whatever the distance: for what
 * moves or happens (a traveller, a warning), which must read from anywhere.
 */
export function Tag({
  position,
  color,
  className,
  children,
}: {
  position?: [number, number, number];
  color?: string;
  /** A kind of caption, styled beside `.tag` (`styles.css`). */
  className?: string;
  children: ReactNode;
}) {
  return (
    <Html
      position={position}
      center
      zIndexRange={[20, 0]}
      style={{ pointerEvents: "none" }}
    >
      <div className={className ? `tag ${className}` : "tag"} style={{ color }}>
        {children}
      </div>
    </Html>
  );
}
