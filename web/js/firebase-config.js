/**
 * The Firebase web app's config (Firebase console → Project settings → Your apps → Web app).
 * These values are not secrets: every web page that uses Firebase shows them. What protects
 * the data is the Firestore rules (firestore.rules) and the sign-in with a school account.
 * null = the page works with the public layer only and offers no sign-in.
 */
export const firebaseConfig = {
  apiKey: 'AIzaSyDoKB4tgCo_eTzJDCcgDmDEF46jGIqhXfI',
  authDomain: 'aloney-navigation.firebaseapp.com',
  projectId: 'aloney-navigation',
  storageBucket: 'aloney-navigation.firebasestorage.app',
  messagingSenderId: '1089040544359',
  appId: '1:1089040544359:web:101a12e860231e18e71ac2',
};
