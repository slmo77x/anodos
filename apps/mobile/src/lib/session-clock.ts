import {androidDevice} from './android-device';
// elapsedRealtime includes sleep and is unaffected by wall-clock corrections.
const uptime = () => androidDevice?.elapsedMs?.() ?? Date.now();
const epoch = Date.now() - uptime();
export const sessionNow = () => Math.round(epoch + uptime());
