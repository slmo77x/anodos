export const releaseVersion = '4.0.1';
export const minimumAndroid = '7.0';
export const repositoryUrl = 'https://github.com/slmo77x/anodos';
export const releaseUrl = `${repositoryUrl}/releases/tag/v${releaseVersion}`;
export const apkUrl = `${repositoryUrl}/releases/download/v${releaseVersion}/ANODOS-${releaseVersion}-21-Android-Universal.apk`;

export function verifiedReleaseBytes(value: string | undefined) {
  if (!value || !/^[1-9]\d{0,9}$/.test(value)) return null;
  return Number(value);
}
