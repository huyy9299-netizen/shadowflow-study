import type { Metadata, Viewport } from 'next';
import { JetBrains_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import type { ReactNode } from 'react';
import { AmbientBackdrop } from '@/components/AmbientBackdrop';
import { AppProviders } from '@/components/AppProviders';
import './globals.css';

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin', 'vietnamese'],
  variable: '--font-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'ShadowFlow — English Shadowing với YouTube & TinyASR',
  description:
    'Dán link YouTube tiếng Anh và luyện shadowing theo quy trình 3 bước với nhận diện giọng nói TinyASR chạy trực tiếp trên trình duyệt.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="vi"
      className={`dark ${plusJakartaSans.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <body className="min-h-dvh overflow-x-hidden antialiased">
        <AmbientBackdrop />
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
