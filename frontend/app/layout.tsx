import type { Metadata, Viewport } from 'next';
import { Manrope } from 'next/font/google';
import { Preloader } from '@/components/preloader';
import './globals.css';

const manrope = Manrope({ subsets: ['latin'], variable: '--font-manrope', display: 'swap' });

export const metadata: Metadata = { title: 'TrendzOne ERP', description: 'Trendz Comfortz ERP by VGM Software' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={manrope.variable}>
      <body>
        <Preloader />
        {children}
      </body>
    </html>
  );
}
