import { Loader2 } from 'lucide-react';
import { BrandLogo } from './BrandLogo';

/** Shown while the app opens, before any page can be drawn. */
export function LoadingScreen({ children }: { children: string }) {
  return <div role="status" className="flex min-h-screen min-h-dvh flex-col items-center justify-center gap-5 bg-[#09090b] px-6 text-center text-zinc-300">
    <BrandLogo className="h-20 w-20"/>
    <span className="flex items-center gap-2.5 text-sm font-semibold"><Loader2 className="h-5 w-5 shrink-0 animate-spin text-indigo-400" aria-hidden="true"/>{children}</span>
  </div>;
}

/** Shown in place of one tab while its code loads. */
export function LoadingSection({ children }: { children: string }) {
  return <p role="status" className="flex items-center justify-center gap-2.5 py-16 text-sm font-semibold text-zinc-400">
    <Loader2 className="h-5 w-5 shrink-0 animate-spin text-indigo-400" aria-hidden="true"/>{children}</p>;
}
