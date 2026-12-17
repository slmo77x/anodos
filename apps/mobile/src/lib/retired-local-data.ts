import { Platform } from 'react-native';
import { deleteItemAsync } from 'expo-secure-store';

/** Delete the retired Android counter state without opening or modifying user databases. */
export async function purgeRetiredLocalData() {
  if (Platform.OS === 'android') await deleteItemAsync('anodos.installation-registration.v1');
}
