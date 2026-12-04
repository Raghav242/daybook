import { useState } from 'react';

/**
 * Decorative artwork. Its box is reserved by width/height so loading never shifts the layout,
 * it is hidden from assistive technology, and a failed load simply leaves the space empty.
 */
export function Illustration({ src, width, height, className }: { src: string; width: number; height: number; className?: string }) {
  const [failed, setFailed] = useState(false);
  return <span className={'illustration ' + (className || '')} aria-hidden="true">
    {!failed && <img src={src} alt="" width={width} height={height} decoding="async" draggable={false} onError={() => setFailed(true)} />}
  </span>;
}
