const firebaseConfig = {
  apiKey: "AIzaSyAQ-lyf43GXdlm4FnH6AZ8krv9hAZVYYU0",
  authDomain: "lokachelang.firebaseapp.com",
  projectId: "lokachelang",
  storageBucket: "lokachelang.firebasestorage.app",
  messagingSenderId: "855469324256",
  appId: "1:855469324256:web:4d5c146d4c0d5613db9d85",
};

import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signInWithPopup,
  GoogleAuthProvider, signOut, createUserWithEmailAndPassword, sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  initializeFirestore, collection, doc, getDoc, getDocs, setDoc, deleteDoc,
  query, where, Timestamp, limit, orderBy, startAfter, documentId, getCountFromServer
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const FILE = location.protocol === 'file:';
let auth, db, initError;

if (!FILE) {
  try {
    const app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = initializeFirestore(app, { ignoreUndefinedProperties: true });
  } catch (e) { initError = e; }
}

const FB = {
  blocked: FILE, initError,
  configured: Boolean(firebaseConfig.apiKey && !firebaseConfig.apiKey.startsWith('PASTE')),
  onAuth: cb => onAuthStateChanged(auth, cb),
  signIn: (e, p) => signInWithEmailAndPassword(auth, e, p),
  signInGoogle: () => {
    const p = new GoogleAuthProvider();
    p.setCustomParameters({ prompt: 'select_account' });
    return signInWithPopup(auth, p);
  },
  signOut: () => signOut(auth),
  busy: false,
  current: () => (auth ? auth.currentUser : null),
  async signUpOrResume(email, pass) {
    try {
      return (await createUserWithEmailAndPassword(auth, email, pass)).user.uid;
    } catch (e) {
      if (e.code !== 'auth/email-already-in-use') throw e;
      const id = (await signInWithEmailAndPassword(auth, email, pass)).user.uid;
      if (await FB.get('users', id)) throw { code: 'app/email-taken' };
      return id;
    }
  },
  resetPw: e => sendPasswordResetEmail(auth, e),
  async createAuthUser(email, pass) {
    const s = initializeApp(firebaseConfig, 'secondary-' + Date.now());
    const a = getAuth(s);
    try { return (await createUserWithEmailAndPassword(a, email, pass)).user.uid; }
    finally { await signOut(a).catch(() => {}); await deleteApp(s); }
  },
  newId: c => doc(collection(db, c)).id,
  async get(c, id) {
    const x = await getDoc(doc(db, c, id));
    return x.exists() ? x.data() : null;
  },
  async list(c, field, val) {
    const q = field ? query(collection(db, c), where(field, '==', val)) : collection(db, c);
    return (await getDocs(q)).docs.map(d => [d.id, d.data()]);
  },
  async page(c, { where: w = [], size = 20, after = null, random = false, order = null } = {}) {
    const cons = w.map(x => where(...x));
    if (random) cons.push(where(documentId(), '>=', doc(collection(db, c)).id));
    if (order) cons.push(orderBy(order[0], order[1] || 'desc'));
    if (after) cons.push(startAfter(after));
    const docs = (await getDocs(query(collection(db, c), ...cons, limit(size + 1)))).docs;
    const rows = docs.slice(0, size);
    return { rows: rows.map(d => [d.id, d.data()]), last: rows[rows.length - 1] || null, hasNext: docs.length > size };
  },
  async count(c, f, v) {
    const q = f ? query(collection(db, c), where(f, '==', v)) : collection(db, c);
    return (await getCountFromServer(q)).data().count;
  },
  set: (c, id, d) => setDoc(doc(db, c, id), d),
  del: (c, id) => deleteDoc(doc(db, c, id)),
  ts: s => Timestamp.fromDate(new Date((s || '2099-12-31') + 'T23:59:59'))
};

window.addEventListener('DOMContentLoaded', () => window.startApp && window.startApp(FB));
