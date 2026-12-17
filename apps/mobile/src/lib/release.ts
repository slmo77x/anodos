import Constants from 'expo-constants';
import tag from '../../release.json';

const version = Constants.nativeAppVersion ?? Constants.expoConfig?.version ?? tag.version;
const code = Constants.nativeBuildVersion ?? Constants.expoConfig?.android?.versionCode ?? tag.globalCode;
export const buildLabel = version + ' (' + code + ')';
export const globalCoach = Number(code) === tag.globalCode;
export const supportAddress = 'kallipolis.support@gmail.com';
