import { useState, type ImgHTMLAttributes, type ReactNode } from "react";

export interface FallbackImageProps
  extends Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> {
  src: string | null | undefined;
  fallback?: ReactNode;
}

/**
 * Pure image component that tracks the last failed `src` so load errors render
 * `fallback` and automatically recover when `src` changes.
 */
export function FallbackImage({
  src,
  fallback = null,
  decoding = "async",
  onError,
  ...rest
}: FallbackImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const hasError = !src || failedSrc === src;

  if (hasError) {
    return <>{fallback}</>;
  }

  return (
    <img
      {...rest}
      decoding={decoding}
      src={src}
      onError={(event) => {
        setFailedSrc(src);
        onError?.(event);
      }}
    />
  );
}
