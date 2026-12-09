import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

// What the sign-in sends along for Login History: the location (browser / phone "Allow location") and a random id for this browser / phone.
// Location is only a signal for the admin. A browser gives it on https (or localhost) only; on plain http it fails quietly -> 'insecure_context'.
const WAIT_MS = 10000;
const KEY = 'device_id';

const randomId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}`;

export async function getDevice() {
  let deviceId = null;
  try {
    deviceId = Platform.OS === 'web' ? window.localStorage.getItem(KEY) : await AsyncStorage.getItem(KEY);
    if (!deviceId) {
      deviceId = randomId();
      if (Platform.OS === 'web') window.localStorage.setItem(KEY, deviceId); else await AsyncStorage.setItem(KEY, deviceId);
    }
  } catch { /* storage blocked: the server just sees no device id */ }
  return { platform: Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'web', deviceId };
}

const timeout = (ms) => new Promise((resolve) => setTimeout(() => resolve({ status: 'timeout' }), ms));

function webLocation() {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { resolve({ status: 'unavailable' }); return; }
    if (typeof window !== 'undefined' && window.isSecureContext === false) { resolve({ status: 'insecure_context' }); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ status: 'granted', lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => resolve({ status: e && e.code === 1 ? 'denied' : (e && e.code === 3 ? 'timeout' : 'unavailable') }),
      { enableHighAccuracy: false, timeout: WAIT_MS, maximumAge: 60000 },
    );
  });
}

async function nativeLocation() {
  const Location = require('expo-location'); // eslint-disable-line global-require
  const perm = await Location.requestForegroundPermissionsAsync();
  if (perm.status !== 'granted') return { status: 'denied' };
  const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  return { status: 'granted', lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy };
}

// Call this straight from the Submit press (browsers only show the prompt for a user action). Never throws.
export async function captureLocation() {
  try {
    const run = Platform.OS === 'web' ? webLocation() : nativeLocation();
    return await Promise.race([run, timeout(WAIT_MS + 2000)]);
  } catch { return { status: 'unavailable' }; }
}
