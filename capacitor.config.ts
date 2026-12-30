import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.smartpyramids.lab',
  appName: 'SPX Lab',
  webDir: 'dist',
  server: {
    url: process.env.CAPACITOR_SERVER_URL || 'https://visible-blue-stork-25.hostingersite.com',
    cleartext: false,
    allowNavigation: [
      'visible-blue-stork-25.hostingersite.com',
      '*.smartpyramids.com',
      '*.firebaseapp.com',
      '*.googleapis.com',
      'accounts.google.com',
    ],
  },
  android: {
    backgroundColor: '#070D19',
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
