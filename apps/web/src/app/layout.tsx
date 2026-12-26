import type { Metadata, Viewport } from 'next';
import { I18nProvider } from '../lib/i18n';
import { Inter, Space_Grotesk } from 'next/font/google';
import './globals.css';
import './first-run-theme.css';
import './workspace.css';
import './global-interactions.css';
import { AuthProvider } from '../lib/auth';
import { ConfirmationProvider, ToastHost } from '@hive/ui';
import Nav from '../components/nav';
import { GlobalCallDock } from '../components/call/global-call-dock';
import { SearchPalette } from '../components/search/search-palette';
import { AuthGate } from '../components/auth-gate';
import { PwaSetup } from '../components/pwa-setup';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });

const spaceGrotesk = Space_Grotesk({ subsets: ['latin'], variable: '--font-space-grotesk', display: 'swap' });

export const metadata: Metadata = {
  title: 'Hive',
  description: 'Chat, communities and calls in one place.',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/favicon.ico?v=blue-h', sizes: '16x16 32x32 48x48 64x64', type: 'image/x-icon' },
      { url: '/favicon-32.png?v=blue-h', sizes: '32x32', type: 'image/png' },
      { url: '/icon.svg?v=blue-h', sizes: 'any', type: 'image/svg+xml' },
    ],
    apple: '/apple-touch-icon.png?v=blue-h',
  },
  appleWebApp: { capable: true, title: 'Hive', statusBarStyle: 'default' },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f4f8fc' },
    { media: '(prefers-color-scheme: dark)', color: '#061e37' },
  ],
};

// Runs before the first paint so the saved theme (light, dark or system) never flashes.
const themeScript = `try{var t=localStorage.getItem('hive:theme')||'system';var d=t==='dark'||(t==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d)}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${spaceGrotesk.variable}`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body className="min-h-screen font-sans antialiased">
        <I18nProvider><AuthProvider><PwaSetup /><GlobalCallDock /><Nav /><SearchPalette /><AuthGate>{children}</AuthGate><ConfirmationProvider /><ToastHost /></AuthProvider></I18nProvider>
      </body>
    </html>
  );
}
