import { NativeModules, Platform } from 'react-native';

interface AndroidDevice {
  elapsedMs?(): number;
  isFirstInstall?(): Promise<boolean>;
  getAppearance(): Promise<'focus' | 'contest'>;
  setAppearance(json: string): Promise<boolean>;
  hasWidgets?(): Promise<boolean>;
  setWidget(json: string): Promise<boolean>;
  renderCard(json: string): Promise<string>;
  saveCard(uri: string): Promise<boolean>;
}

export const androidDevice: AndroidDevice | undefined = Platform.OS === 'android'
  ? NativeModules.AnodosDevice as AndroidDevice | undefined
  : undefined;
