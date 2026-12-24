import type { ReactNode } from 'react';
import { BrandMark } from '../../shared/components/BrandHeader';

export interface AuthLayoutProps {
  readonly children: ReactNode;
  readonly onNavigate?: (path: string) => void;
  readonly headerRight?: ReactNode;
  readonly maxWidthClass?: string;
}

/**
 * AuthLab sade yerleşim kabuğu:
 * - Masaüstünde sol üstte AuthLab markası
 * - Ortada en fazla 400 px genişliğinde form (veya profilde genişletilebilir)
 * - Mobilde 20 px (px-5) kenar boşluğu
 * - Ağır kart, neon efekt, gereksiz slogan ve sahte yasal bağlantı içermez
 */
export function AuthLayout({
  children,
  onNavigate,
  headerRight,
  maxWidthClass = 'max-w-[400px]',
}: AuthLayoutProps) {
  return (
    <div className="flex min-h-dvh flex-col bg-[var(--al-bg-canvas)] text-[var(--al-text-primary)]">
      <header className="flex items-center justify-between px-5 pt-4 sm:px-8 sm:pt-6">
        <BrandMark href="/" {...(onNavigate ? { onNavigate } : {})} />
        {headerRight ? <div>{headerRight}</div> : null}
      </header>

      <main className="flex flex-1 flex-col justify-center px-5 py-10 sm:py-14">
        <div className={`mx-auto w-full ${maxWidthClass}`}>{children}</div>
      </main>
    </div>
  );
}
