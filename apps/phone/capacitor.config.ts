import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.github.standon99.agentverse',
  appName: 'AgentVerse',
  webDir: 'dist',
  ios: {
    // The page reads the safe areas itself (viewport-fit=cover), so the village fills the screen.
    contentInset: 'never',
    scrollEnabled: false,
    backgroundColor: '#2f5d2a',
  },
};

export default config;
