import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = { title: 'TrendzOne ERP', description: 'Trendz Comfortz ERP by VGM Software' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
