// A pretend Firebase. It keeps everything in window.__fake and never talks to the internet.
// The three real Firebase files (app, auth, firestore) are all replaced by this one file.
const W = window.__fake = window.__fake || { docs: {}, user: null, authCbs: [], snaps: [], fail: false, writes: 0 };
const copy = x => JSON.parse(JSON.stringify(x));
const err = code => Object.assign(new Error(code), { code });
const online = () => { if (W.fail) throw err('unavailable'); };

// app
export const initializeApp = () => ({});

// auth
export const getAuth = () => ({});
export const onAuthStateChanged = (a, cb) => { W.authCbs.push(cb); setTimeout(() => cb(W.user), 0); };
W.signIn = u => { W.user = u; W.authCbs.forEach(cb => cb(u)); };
export class GoogleAuthProvider {}
export const signInWithPopup = async () => W.signIn(W.nextUser);
export const signInWithRedirect = signInWithPopup;
export const signInWithEmailAndPassword = async () => { throw err('auth/invalid-credential'); };
export const createUserWithEmailAndPassword = signInWithEmailAndPassword;
export const sendPasswordResetEmail = async () => {};
export const signOut = async () => W.signIn(null);
export const deleteUser = async () => W.signIn(null);

// firestore
const auto = () => 'auto' + Math.random().toString(36).slice(2);
export const getFirestore = () => ({});
export const doc = (base, ...p) => { const path = [base.path, ...p].filter(Boolean).join('/'); return { path, id: path.split('/').pop() }; };
export const collection = (base, ...p) => ({ path: [base.path, ...p].filter(Boolean).join('/'), rules: [] });
export const query = (c, ...rules) => ({ path: c.path, rules: [...c.rules, ...rules] });
export const orderBy = (k, dir) => l => l.sort((a, b) => (a.data()[k] > b.data()[k] ? 1 : -1) * (dir == 'desc' ? -1 : 1));
export const limit = n => l => l.slice(0, n);
export const where = (k, op, v) => l => l.filter(d => { if (op != '==') throw err('fake-where-' + op); return d.data()[k] === v; });
const snap = path => ({ id: path.split('/').pop(), ref: { path, id: path.split('/').pop() }, metadata: { hasPendingWrites: false }, exists: () => path in W.docs, data: () => path in W.docs ? copy(W.docs[path]) : undefined });
const inside = c => Object.keys(W.docs).filter(p => p.startsWith(c + '/') && !p.slice(c.length + 1).includes('/')).sort();
const read = q => { const docs = (q.rules || []).reduce((l, f) => f(l), inside(q.path).map(snap)); return { docs, size: docs.length, empty: !docs.length, forEach: f => docs.forEach(f) }; };
const tell = path => { const c = path.split('/').slice(0, -1).join('/');
  W.snaps.filter(s => s.q.path == c).forEach(s => setTimeout(() => s.cb({ ...read(s.q), docChanges: () => [{ type: path in W.docs ? 'modified' : 'removed', doc: snap(path) }] }), 0)); };
W.put = (path, x, merge) => { W.docs[path] = copy(merge ? { ...W.docs[path], ...x } : x); W.writes++; tell(path); };
W.del = path => { delete W.docs[path]; W.writes++; tell(path); };
W.list = c => inside(c).map(p => W.docs[p]);
export const setDoc = async (r, x, o) => { online(); W.put(r.path, x, o && o.merge); };
export const addDoc = async (c, x) => { online(); W.put(c.path + '/' + auto(), x); };
export const updateDoc = async (r, x) => { online(); W.put(r.path, x, true); };
export const deleteDoc = async r => { online(); W.del(r.path); };
export const getDoc = async r => { online(); return snap(r.path); };
export const getDocFromServer = getDoc;
export const getDocs = async q => { online(); return read(q); };
export const onSnapshot = (q, cb) => { const s = { q, cb }; W.snaps.push(s); setTimeout(() => cb({ ...read(q), docChanges: () => [] }), 0); return () => { W.snaps = W.snaps.filter(x => x != s); }; };
export const writeBatch = () => { const ops = []; return { set: (r, x, o) => ops.push(() => W.put(r.path, x, o && o.merge)), delete: r => ops.push(() => W.del(r.path)), commit: async () => { online(); ops.forEach(f => f()); } }; };
