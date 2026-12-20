const SUPPORT_EMAIL = 'ronghangcomputer@gmail.com';
    const THEMES = {
      navy: { label: 'Lokachelang Royal Navy', sidebar: '#0c2454', dark: '#071433', royal: '#1649c9', canvas: '#eef3fa' },
      emerald: { label: 'Emerald Academy', sidebar: '#064e3b', dark: '#022c22', royal: '#059669', canvas: '#ecfdf5' },
      indigo: { label: 'Saffron & Indigo', sidebar: '#1e1b4b', dark: '#0f0d2e', royal: '#d97706', canvas: '#f5f3ff' },
      crimson: { label: 'Crimson Scholar', sidebar: '#1e293b', dark: '#0f172a', royal: '#dc2626', canvas: '#fef2f2' }
    };

    const COL = {
      users: 'users', cats: 'exams', tests: 'exams', qs: 'questions',
      attempts: 'attempts', materials: 'materials', ca: 'current_affairs',
      doubts: 'doubts', notifs: 'notifications'
    };
    const R = {
      users: { login: 'email' },
      qs: { tid: 'testId' },
      attempts: { uid: 'studentId', tid: 'testId', ans: 'selectedAnswers', at: 'timestamp' }
    };
    const TYPE = { cats: 'category', tests: 'test' };

    const $ = s => document.querySelector(s);
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
    const today = () => new Date().toISOString().slice(0, 10);
    const fmt = s => String(Math.floor(Math.max(0, s) / 60)).padStart(2, '0') + ':' + String(Math.max(0, s) % 60).padStart(2, '0');
    const opts = (it, v) => it.map(([a, b]) => `<option value="${esc(a)}" ${a === v ? 'selected' : ''}>${esc(b)}</option>`).join('');

    /* Automatically turns Google Drive /view links into embeddable /preview links */
    function normalizePdfUrl(url) {
      const u = String(url || '').trim();
      const driveMatch = u.match(/drive\.google\.com\/file\/d\/([^/]+)/);
      if (driveMatch) return `https://drive.google.com/file/d/${driveMatch[1]}/preview`;
      return u;
    }

    /* Compresses uploaded images in-browser so they fit 100% free inside Firestore (no Storage billing!) */
    function compressImageToDataUrl(file, maxW = 1280, quality = 0.78) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = reject;
        reader.onload = ev => {
          const img = new Image();
          img.onerror = reject;
          img.onload = () => {
            const scale = Math.min(1, maxW / img.width);
            const w = Math.round(img.width * scale);
            const h = Math.round(img.height * scale);
            const canvas = document.createElement('canvas');
            canvas.width = w; canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, w, h);
            const dataUrl = canvas.toDataURL('image/webp', quality);
            if (dataUrl.length > 650000) reject(new Error('Image too large even after compression. Use a smaller image or paste an image URL.'));
            else resolve(dataUrl);
          };
          img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
      });
    }

    const ren = (o, m, rev) => {
      const r = {};
      for (const k in o) {
        const nk = rev ? (Object.keys(m).find(x => m[x] === k) || k) : (m[k] || k);
        r[nk] = o[k];
      }
      return r;
    };

    function toDoc(c, d) {
      const { id, pass, status, ...x } = d;
      const o = ren(x, R[c] || {});
      if (TYPE[c]) o.type = TYPE[c];
      if (c === 'users') o.isActive = status !== 'Suspended';
      if (c === 'attempts') o.accuracy = (d.correct + d.wrong) ? Math.round((d.correct / (d.correct + d.wrong)) * 100) : 0;
      return o;
    }

    function fromDoc(c, id, o) {
      const { type, isActive, accuracy, ...x } = o;
      const d = { id, ...ren(x, R[c] || {}, true) };
      if (c === 'users') {
        d.status = isActive === false ? 'Suspended' : 'Active';
        d.role = d.role || 'student';
        d.name = d.name || (d.login ? d.login.split('@')[0] : 'Aspirant');
        d.plan = 'Free Forever';
      }
      if (c === 'attempts' && !d.at) d.at = today();
      return d;
    }

    const Svc = {
      cache: { users: [], cats: [], tests: [], qs: [], attempts: [], materials: [], ca: [], doubts: [], notifs: [], allAttempts: [] },
      portal: {
        portalName: 'Lokachelang',
        supportEmail: SUPPORT_EMAIL,
        signupOpen: true,
        themeKey: 'navy',
        sidebarColor: '#0c2454',
        darkColor: '#071433',
        royalColor: '#1649c9',
        canvasColor: '#eef3fa',
        logoUrl: '',
        wallpaperUrl: ''
      },
      async loadPortalSettings() {
        try {
          const docData = await F.get('settings', 'portal');
          if (docData) this.portal = { ...this.portal, ...docData, supportEmail: docData.supportEmail || SUPPORT_EMAIL };
        } catch (_) {}
        applyTheme();
      },
      async savePortalSettings(next) {
        this.portal = { ...this.portal, ...next, supportEmail: SUPPORT_EMAIL };
        await F.set('settings', 'portal', this.portal);
        applyTheme();
      },
      async load(u) {
        const C = this.cache = { users: [], cats: [], tests: [], qs: [], attempts: [], materials: [], ca: [], doubts: [], notifs: [], allAttempts: [] };
        this.board = null; this.sd = null; this.boardAt = 0; this.qMem = {}; this.qAll = false; this.qCount = 0;
        const adm = u.role === 'admin';
        const safe = async (col, f, v) => { try { return await F.list(col, f, v); } catch (_) { return []; } };
        const add = (c, l) => l.forEach(([id, o]) => C[c].push(fromDoc(c, id, o)));
        let ver = 0;
        try { ver = ((await F.get('settings', 'version')) || {}).v || 0; } catch (_) {}
        this.ver = ver;
        let pack = null;
        try { pack = JSON.parse(localStorage.getItem('lk3_pack')); } catch (_) {}
        if (adm || !ver || !pack || pack.v !== ver) {
          pack = { v: ver, exams: await safe('exams'), materials: await safe('materials'), ca: await safe('current_affairs'), notifs: await safe('notifications') };
          if (!adm) try { localStorage.setItem('lk3_pack', JSON.stringify(pack)); } catch (_) {}
        }
        pack.exams.forEach(([id, o]) => { const c = o.type === 'category' ? 'cats' : 'tests'; C[c].push(fromDoc(c, id, o)); });
        add('materials', pack.materials); add('ca', pack.ca); add('notifs', pack.notifs);
        if (adm) {
          if (!ver) this.bump();
          try { this.qCount = await F.count('questions'); } catch (_) {}
          add('doubts', await safe('doubts'));
          add('users', await safe('users'));
        } else {
          add('doubts', await safe('doubts', 'studentId', u.id));
          (await safe('attempts', 'studentId', u.id)).forEach(([id, o]) => C.attempts.push(fromDoc('attempts', id, o)));
          C.allAttempts = C.attempts;
          C.users = [u];
        }
      },
      bump() { clearTimeout(this._bt); this._bt = setTimeout(() => F.set('settings', 'version', { v: Date.now() }).catch(() => {}), 2000); },
      async testQs(tid) {
        if (this.qMem[tid]) return this.qMem[tid];
        const key = 'lk3_q_' + tid;
        try { const h = JSON.parse(localStorage.getItem(key)); if (h && this.ver && h.v === this.ver) return this.qMem[tid] = h.q; } catch (_) {}
        const q = (await F.list('questions', 'testId', tid)).map(([id, o]) => fromDoc('qs', id, o));
        this.qMem[tid] = q;
        try { localStorage.setItem(key, JSON.stringify({ v: this.ver, q })); } catch (_) {}
        return q;
      },
      async loadAllQs() {
        this.qAll = true;
        this.cache.qs = (await F.list('questions')).map(([id, o]) => fromDoc('qs', id, o));
      },
      boardStale() { return !this.board || Date.now() - this.boardAt > 600000; },
      async loadBoard() {
        this.boardAt = Date.now();
        try { this.board = (await F.page('leaderboard', { order: ['total', 'desc'], size: 200 })).rows.map(([id, o]) => ({ id, ...o })); }
        catch (_) { this.board = this.board || []; }
        if (me && me.role === 'student' && this.cache.attempts.length && !this.board.find(x => x.id === me.id)) { this.board.push({ id: me.id, ...this.selfDoc() }); this.writeBoard().catch(() => {}); }
      },
      selfDoc() {
        const best = {}; let accSum = 0, accN = 0;
        for (const a of this.cache.attempts) {
          const sc = Number(a.score) || 0;
          if (best[a.tid] === undefined || sc > best[a.tid]) best[a.tid] = sc;
          const dn = (a.correct || 0) + (a.wrong || 0);
          if (dn) { accSum += a.correct / dn * 100; accN++; }
        }
        const total = Number(Object.values(best).reduce((x, y) => x + y, 0).toFixed(2));
        return { name: me.name, targetExam: me.targetExam || 'RRB NTPC UG', status: stat(me), best, accSum, accN, total };
      },
      async writeBoard() { await F.set('leaderboard', me.id, this.selfDoc()); this.boardAt = 0; },
      async fillQn() { for (const t of this.cache.tests) if (t.qn === undefined) { try { t.qn = await F.count('questions', 'testId', t.id); } catch (_) { t.qn = 0; } } },
      async loadSD() {
        if (this.sd) return;
        const o = await F.get('studentData', me.id).catch(() => null);
        this.sd = { mistakes: {}, bm: {}, ...(o || {}) };
      },
      async saveSD() {
        for (const k of ['mistakes', 'bm']) { const ids = Object.keys(this.sd[k]); if (ids.length > 300) ids.slice(0, ids.length - 300).forEach(i => delete this.sd[k][i]); }
        await F.set('studentData', me.id, this.sd);
      },
      async rebuildStats() {
        const att = await F.list('attempts'), users = new Map((await F.list('users')).map(([id, o]) => [id, fromDoc('users', id, o)]));
        const per = {};
        att.forEach(([, o]) => { const u = users.get(o.studentId); if (!u || u.role !== 'student') return; const p = per[u.id] || (per[u.id] = { u, best: {}, accSum: 0, accN: 0 }); const s = Number(o.score) || 0; if (p.best[o.testId] === undefined || s > p.best[o.testId]) p.best[o.testId] = s; const dn = (o.correct || 0) + (o.wrong || 0); if (dn) { p.accSum += o.correct / dn * 100; p.accN++; } });
        for (const p of Object.values(per)) await F.set('leaderboard', p.u.id, { name: p.u.name, targetExam: p.u.targetExam || 'RRB NTPC UG', status: stat(p.u), best: p.best, accSum: p.accSum, accN: p.accN, total: Number(Object.values(p.best).reduce((s, v) => s + v, 0).toFixed(2)) });
        for (const t of this.cache.tests) { t.qn = await F.count('questions', 'testId', t.id); await F.set('exams', t.id, toDoc('tests', t)); }
        this.bump(); toast('Leaderboard and question counts rebuilt.');
      },
      recount(tid) {
        (this.qnQ = this.qnQ || new Set()).add(tid); clearTimeout(this._qt);
        this._qt = setTimeout(async () => {
          for (const t of [...this.qnQ]) try { const tt = this.cache.tests.find(x => x.id === t); if (tt) { tt.qn = await F.count('questions', 'testId', t); await F.set('exams', t, toDoc('tests', tt)); } } catch (_) {}
          this.qnQ.clear();
        }, 2500);
      },
      list(c) { return this.cache[c] || []; },
      async save(c, d) {
        if (!d.id) d.id = F.newId(COL[c]);
        await F.set(COL[c], d.id, toDoc(c, d));
        if (c !== 'users' && c !== 'attempts' && c !== 'doubts') this.bump();
        if (c === 'qs') { delete this.qMem[d.tid]; this.recount(d.tid); }
        const l = this.cache[c];
        const i = l.findIndex(x => x.id === d.id);
        if (i < 0) l.push(d); else l[i] = d;
        if (c === 'attempts') {
          const ai = this.cache.allAttempts.findIndex(x => x.id === d.id);
          if (ai < 0) this.cache.allAttempts.push(d); else this.cache.allAttempts[ai] = d;
        }
        return d;
      },
      async remove(c, id) {
        const old = (this.cache[c] || []).find(x => x.id === id);
        await F.del(COL[c], id);
        if (c !== 'users' && c !== 'attempts' && c !== 'doubts') this.bump();
        if (c === 'qs' && old) { delete this.qMem[old.tid]; this.recount(old.tid); }
        this.cache[c] = (this.cache[c] || []).filter(x => x.id !== id);
      }
    };

    function applyTheme() {
      const p = Svc.portal;
      const root = document.documentElement.style;
      root.setProperty('--navy-sidebar', p.sidebarColor || '#0c2454');
      root.setProperty('--navy-dark', p.darkColor || '#071433');
      root.setProperty('--royal-blue', p.royalColor || '#1649c9');
      root.setProperty('--bg-canvas', p.canvasColor || '#eef3fa');
    }

    function brandLogoHTML(compact = false, lightText = false) {
      if (Svc.portal.logoUrl) {
        return `<div class="inline-flex items-center gap-2 select-none">
          <img src="${esc(Svc.portal.logoUrl)}" alt="${esc(Svc.portal.portalName)}" class="${compact ? 'h-9' : 'h-12'} w-auto max-w-[170px] object-contain">
        </div>`;
      }
      const mainText = lightText ? '#ffffff' : '#0f1d3a';
      const subText = lightText ? '#cfe0ff' : '#1e293b';
      return `<div class="inline-flex items-center gap-2.5 select-none">
        <svg width="${compact ? 36 : 44}" height="${compact ? 34 : 42}" viewBox="0 0 120 110" fill="none">
          <path d="M58 92 C44 84, 24 83, 12 86 L12 38 C26 35, 44 37, 58 46 Z" stroke="#1d4ed8" stroke-width="6" fill="rgba(29,78,216,0.1)"/>
          <path d="M62 92 C76 84, 96 83, 108 86 L108 38 C94 35, 76 37, 62 46 Z" stroke="#0d9488" stroke-width="6" fill="rgba(13,148,136,0.1)"/>
          <path d="M60 8 C67 16, 71 23, 68 31 C73 29, 75 23, 71 38 C60 39, 49 38, 48 22 C52 24, 55 15, 60 8 Z" fill="#f59e0b"/>
        </svg>
        <div class="leading-none">
          <div class="font-extrabold tracking-tight ${compact ? 'text-lg' : 'text-2xl'}" style="color:${mainText}">
            lokache<span style="color:#f59e0b">la</span><span style="color:#0d9488">ng</span>
          </div>
          <div class="${compact ? 'text-[9px]' : 'text-[10px]'} font-bold tracking-[0.16em]" style="color:${subText}">FREE &bull; CBT &bull; GROW</div>
        </div>
      </div>`;
    }

    let F, me = null, tab = 'dash', mobileMenuOpen = false, lerr = '';
    let testCatFilter = 'ALL', rankingCatFilter = 'ALL', practiceSubject = 'ALL', ebookSubjectFilter = 'ALL', practiceAnswers = {};
    const EBOOK_SUBJECTS = ['All Subjects', 'General Awareness', 'Mathematics', 'Reasoning', 'English', 'General Science', 'Assam GK & History', 'Computer', 'Current Affairs'];
    const sortTestsAsc = list => list.slice().sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), undefined, { numeric: true, sensitivity: 'base' }));
    const subjectBadgeColor = s => ({
      'All Subjects': 'bg-slate-100 text-slate-800 border-slate-300',
      'General Awareness': 'bg-amber-50 text-amber-800 border-amber-200',
      'Mathematics': 'bg-emerald-50 text-emerald-800 border-emerald-200',
      'Reasoning': 'bg-purple-50 text-purple-800 border-purple-200',
      'English': 'bg-sky-50 text-sky-800 border-sky-200',
      'General Science': 'bg-teal-50 text-teal-800 border-teal-200',
      'Assam GK & History': 'bg-rose-50 text-rose-800 border-rose-200',
      'Computer': 'bg-indigo-50 text-indigo-800 border-indigo-200',
      'Current Affairs': 'bg-orange-50 text-orange-800 border-orange-200'
    }[s] || 'bg-blue-50 text-blue-800 border-blue-200');
    let PR = { subj: 'ALL', cat: 'ALL', q: '', items: null, cursors: [null], page: 0, hasNext: false, loading: false, key: '' };
    async function loadPractice(random) {
      PR.loading = true; PR.key = PR.subj + '|' + PR.cat;
      try {
        const w = [];
        if (PR.cat !== 'ALL') w.push(['testId', 'in', L('tests').filter(t => t.cat === PR.cat).map(t => t.id).slice(0, 30)]);
        if (PR.subj !== 'ALL') w.push(['subject', '==', PR.subj]);
        const r = await F.page('questions', { where: w, size: 20, after: random ? null : PR.cursors[PR.page], random });
        PR.items = r.rows.map(([id, o]) => fromDoc('qs', id, o)); PR.hasNext = r.hasNext;
        if (random) { PR.cursors = [null]; PR.page = 0; }
        PR.cursors[PR.page + 1] = r.last;
      } catch (er) { PR.items = []; toast(fbErr(er)); }
      PR.loading = false; go();
    }
    const prSet = (k, v) => { PR[k] = v; PR.items = null; PR.cursors = [null]; PR.page = 0; go(); };
    const prMove = d => { PR.page += d; PR.items = null; go(); };
    const SUBJECTS = ['General Awareness', 'Mathematics', 'Reasoning', 'English', 'General Science', 'Assam GK & History', 'Computer', 'Current Affairs'];
    let nbMode = 'mistakes';
    const snap = q => ({ id: q.id, subject: q.subject, text: q.text, a: q.a, b: q.b, c: q.c, d: q.d, ans: q.ans, exp: q.exp || '' });
    const myCats = () => (me && me.catId && me.catId !== 'ALL') ? L('cats').filter(c => c.id === me.catId) : L('cats');
    function goPractice(cat, subj) { PR.cat = cat; PR.subj = subj; PR.items = null; PR.cursors = [null]; PR.page = 0; PR.key = ''; setTab('practice'); }
    function goTests(cat) { testCatFilter = cat; setTab('tests'); }
    async function toggleBm(id) { await Svc.loadSD(); const q = (PR.items || []).find(x => x.id === id); if (!q) return; if (Svc.sd.bm[id]) delete Svc.sd.bm[id]; else Svc.sd.bm[id] = snap(q); go(); try { await Svc.saveSD(); } catch (er) { toast(fbErr(er)); } }
    async function rmNb(k, id) { await Svc.loadSD(); delete Svc.sd[k][id]; go(); try { await Svc.saveSD(); } catch (er) { toast(fbErr(er)); } }
    function catGrid() {
      const cs = myCats();
      if (!cs.length) return '<div class="card p-4 text-sm text-slate-500 mb-5">No categories yet.</div>';
      const chip = 'px-2.5 py-1 rounded-full text-xs font-bold border bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100';
      return `<div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5 mb-5">${cs.map(c => {
        const n = L('tests').filter(t => t.cat === c.id && t.st === 'Published').length;
        return `<div class="card p-4"><div class="flex items-center justify-between gap-2 mb-3"><div class="font-extrabold">${esc(c.name)}</div><button type="button" class="btn g text-xs" onclick="goTests('${esc(c.id)}')">${n} Mock Tests</button></div><div class="flex flex-wrap gap-1.5"><button type="button" class="${chip}" onclick="goPractice('${esc(c.id)}','ALL')">All Subjects</button>${SUBJECTS.map(x => `<button type="button" class="${chip}" onclick="goPractice('${esc(c.id)}','${esc(x)}')">${esc(x)}</button>`).join('')}</div></div>`;
      }).join('')}</div>`;
    }
    let qt = '', ex = null, timer = null, authMode = 'login', notifOpen = false;

    const L = c => Svc.list(c);
    const by = (c, id) => L(c).find(x => x.id === id);
    const stat = u => u.status === 'Suspended' ? 'Suspended' : 'Active';

    function toast(m) {
      const t = $('#toast');
      if (!t) return;
      t.textContent = m; t.classList.remove('hidden');
      clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.add('hidden'), 3800);
    }
    const modal = h => { $('#modal').innerHTML = `<div class="fixed inset-0 bg-slate-950/60 z-[70] flex items-center justify-center p-3" onclick="if(event.target===this)closeM()"><div class="card p-5 sm:p-6 w-full max-w-2xl max-h-[90vh] overflow-y-auto custom-scroll">${h}</div></div>`; };
    const closeM = () => { $('#modal').innerHTML = ''; };
    function toggleDrawer(force) {
      mobileMenuOpen = typeof force === 'boolean' ? force : !mobileMenuOpen;
      $('#sidebar-drawer')?.classList.toggle('open', mobileMenuOpen);
      $('#drawer-backdrop')?.classList.toggle('hidden', !mobileMenuOpen);
    }
    function setTab(k) { tab = k; mobileMenuOpen = false; notifOpen = false; go(); window.scrollTo({ top: 0, behavior: 'instant' }); }
    const aRe = () => go();
    function logout() { clearInterval(timer); ex = null; tab = 'dash'; authMode = 'login'; F.signOut(); }

    /* Deduplicated Highest-Score-Per-Mock-Test Ranking */
    function computeRankings(catFilter = 'ALL') {
      const ok = new Set(L('tests').filter(t => t.st === 'Published' && (catFilter === 'ALL' || t.cat === catFilter)).map(t => t.id));
      return (Svc.board || []).filter(b => b.status !== 'Suspended').map(b => {
        const v = Object.entries(b.best || {}).filter(([tid]) => ok.has(tid)).map(([, x]) => x);
        return v.length ? { uid: b.id, name: b.name, targetExam: b.targetExam, uniqueMocks: v.length, totalBestMarks: Number(v.reduce((x, y) => x + y, 0).toFixed(2)), avgAccuracy: b.accN ? Math.round(b.accSum / b.accN) : 0 } : null;
      }).filter(Boolean).sort((a, b) => b.totalBestMarks - a.totalBestMarks || b.avgAccuracy - a.avgAccuracy);
    }

    function go() {
      clearInterval(timer);
      if (!me) return authMode === 'signup' ? signupPage() : loginPage();
      needData();
      return me.role === 'admin' ? admin() : student();
    }
    function needData() {
      const adm = me.role === 'admin';
      if (!ex && (tab === 'ranking' || (!adm && tab === 'dash')) && Svc.boardStale()) { Svc.boardAt = Date.now(); Svc.loadBoard().then(go); }
      if (!adm) {
        if (['practice', 'mistakes'].includes(tab) && !Svc.sd && !Svc._sdl) { Svc._sdl = 1; Svc.loadSD().then(() => { Svc._sdl = 0; go(); }); }
        if (!Svc._qn && Svc.cache.tests.some(t => t.qn === undefined)) { Svc._qn = 1; Svc.fillQn().then(go); }
      }
      if (adm && tab === 'qs' && !Svc.qAll) { Svc.qAll = true; Svc.loadAllQs().then(go); }
    }

    function wallpaperStyle() {
      return Svc.portal.wallpaperUrl ? `style="background-image:url('${esc(Svc.portal.wallpaperUrl)}');"` : '';
    }

    function signupClosedCard() {
      const contact = esc(Svc.portal.supportEmail || SUPPORT_EMAIL);
      return `
        <div class="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-slate-800 space-y-2">
          <div class="font-extrabold text-amber-900 flex items-center gap-2">
            <i class="fa-solid fa-lock"></i> Public Sign-Up Is Currently Closed
          </div>
          <p>Self-registration is paused by the administrator. Future access or fee-based onboarding can be requested by contacting <a href="mailto:${contact}" class="font-bold text-blue-700 underline">${contact}</a>, or ask an admin to create your student login.</p>
          <button type="button" onclick="authMode='login';loginPage()" class="btn mt-2">Back to Login</button>
        </div>`;
    }

    function loginPage() {
      const signupOpen = Svc.portal.signupOpen !== false;
      const contact = esc(Svc.portal.supportEmail || SUPPORT_EMAIL);
      $('#app').innerHTML = `
        <div class="auth-backdrop p-4 sm:p-8 flex items-center justify-center" ${wallpaperStyle()}>
          <div class="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <section class="lg:col-span-6 auth-left-panel rounded-3xl p-6 sm:p-8 text-white flex flex-col justify-between">
              <div>
                <div class="bg-white rounded-2xl px-4 py-2.5 inline-flex mb-5">${brandLogoHTML(false, false)}</div>
                <h2 class="text-2xl sm:text-3xl font-extrabold italic">${signupOpen ? '100% Free Forever' : 'Invite & Fee-Managed Access'}</h2>
                <p class="text-blue-100 text-sm mt-2">RRB NTPC UG CBT-1, ADRE, SSC &amp; custom exams with deduplicated highest-score rankings and PDF e-books.</p>
              </div>
              <div class="grid grid-cols-2 gap-2.5 mt-6 text-xs font-bold">
                <div class="bg-white/15 rounded-xl p-3"><i class="fa-solid fa-file-excel mr-1.5 text-emerald-300"></i>Excel Q Import/Export</div>
                <div class="bg-white/15 rounded-xl p-3"><i class="fa-solid fa-book-open mr-1.5 text-amber-300"></i>Google Drive PDF Reader</div>
                <div class="bg-white/15 rounded-xl p-3"><i class="fa-solid fa-trophy mr-1.5 text-sky-300"></i>Highest-Score Ranking</div>
                <div class="bg-white/15 rounded-xl p-3"><i class="fa-solid fa-layer-group mr-1.5 text-purple-300"></i>Future Exam Categories</div>
              </div>
            </section>
            <section class="lg:col-span-6 bg-white rounded-3xl p-6 sm:p-8 shadow-2xl flex flex-col justify-center">
              <h1 class="text-2xl font-extrabold text-slate-900 text-center">Welcome Back</h1>
              <p class="text-slate-500 text-sm text-center mb-4">${signupOpen ? 'Free login for students & admins' : 'Sign-up paused — contact ' + contact}</p>
              ${lerr ? `<div class="mb-3 rounded-xl bg-red-50 border border-red-200 text-red-700 px-3.5 py-2 text-xs font-semibold">${esc(lerr)}</div>` : ''}
              <form onsubmit="login(event)" class="space-y-3.5">
                <input id="lg" type="email" required placeholder="Email address" class="in">
                <input id="pw" type="password" required placeholder="Password" class="in">
                <div class="flex justify-between text-xs">
                  <button type="button" onclick="forgot()" class="text-blue-700 font-semibold hover:underline">Forgot Password?</button>
                  <button type="button" onclick="authMode='signup';signupPage()" class="text-blue-700 font-bold hover:underline">${signupOpen ? 'Create Free Account' : 'Sign-Up Info'}</button>
                </div>
                <button type="submit" class="btn w-full py-3">Login</button>
              </form>
              <button type="button" onclick="loginGoogle()" class="btn g w-full mt-3 py-2.5"><i class="fa-brands fa-google text-blue-600"></i> Continue with Google</button>
            </section>
          </div>
        </div>`;
    }

    function signupPage() {
      if (Svc.portal.signupOpen === false) {
        $('#app').innerHTML = `
          <div class="auth-backdrop p-4 sm:p-8 flex items-center justify-center" ${wallpaperStyle()}>
            <div class="w-full max-w-lg bg-white rounded-3xl p-6 sm:p-8 shadow-2xl space-y-4">
              ${brandLogoHTML(true, false)}
              ${signupClosedCard()}
            </div>
          </div>`;
        return;
      }
      const catOptions = (Svc.cache.cats.length ? Svc.cache.cats : [
        { name: 'RRB NTPC UG' }, { name: 'ADRE Grade III & IV' }, { name: 'SSC CGL / CHSL' }
      ]).map(c => `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join('');
      $('#app').innerHTML = `
        <div class="auth-backdrop p-4 sm:p-8 flex items-center justify-center" ${wallpaperStyle()}>
          <div class="w-full max-w-xl bg-white rounded-3xl p-6 sm:p-8 shadow-2xl">
            <div class="flex items-center justify-between mb-4">
              ${brandLogoHTML(true, false)}
              <span class="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-extrabold">FREE FOREVER</span>
            </div>
            <h1 class="text-2xl font-extrabold text-slate-900">Free Student Sign Up</h1>
            <div id="rerr" class="text-red-700 text-xs font-semibold mt-1"></div>
            <form onsubmit="registerStudent(event)" class="space-y-3 mt-3">
              <input id="reg_name" required placeholder="Full Name" class="in">
              <input id="reg_email" type="email" required placeholder="Email Address" class="in">
              <select id="reg_exam" class="in">${catOptions}</select>
              <input id="reg_pass" type="password" required minlength="6" placeholder="Password (min 6 chars)" class="in">
              <button type="submit" class="btn ok w-full py-3">Create Free Account</button>
            </form>
            <div class="mt-4 text-center text-sm">Already registered? <button type="button" onclick="authMode='login';loginPage()" class="text-blue-700 font-bold hover:underline">Login</button></div>
          </div>
        </div>`;
    }

    const fbErr = e => ({
      'auth/invalid-credential': 'Invalid email or password.',
      'auth/email-already-in-use': 'Email already registered. Please login.',
      'app/email-taken': 'Email already registered. Please login.',
      'permission-denied': 'Firestore permission denied. Check sign-up status, admin role, and Firebase rules.'
    }[e?.code] || e?.message || 'Something went wrong.');

    async function login(e) {
      e.preventDefault(); lerr = '';
      try { await F.signIn($('#lg').value.trim(), $('#pw').value); }
      catch (er) { lerr = fbErr(er); loginPage(); }
    }

    async function loginGoogle() {
      F.busy = true;
      try {
        await Svc.loadPortalSettings();
        const { user: fu } = await F.signInGoogle();
        let o = await F.get('users', fu.uid);
        if (!o) {
          if (Svc.portal.signupOpen === false) {
            await F.signOut();
            authMode = 'signup';
            return signupPage();
          }
          const profile = { id: fu.uid, name: fu.displayName || fu.email.split('@')[0], login: fu.email, role: 'student', status: 'Active', targetExam: 'RRB NTPC UG' };
          await F.set('users', fu.uid, toDoc('users', profile));
          o = toDoc('users', profile);
        }
        const u = fromDoc('users', fu.uid, o);
        if (stat(u) === 'Suspended') { await F.signOut(); lerr = 'Account suspended.'; return loginPage(); }
        await Svc.loadPortalSettings();
        await Svc.load(u);
        me = Svc.cache.users.find(x => x.id === u.id) || u;
        tab = 'dash'; go();
      } catch (er) { lerr = fbErr(er); loginPage(); }
      finally { F.busy = false; }
    }

    async function registerStudent(e) {
      e.preventDefault();
      await Svc.loadPortalSettings();
      if (Svc.portal.signupOpen === false) { authMode = 'signup'; return signupPage(); }
      F.busy = true;
      try {
        const email = $('#reg_email').value.trim();
        const uidNew = await F.signUpOrResume(email, $('#reg_pass').value);
        const profile = {
          id: uidNew, name: $('#reg_name').value.trim(), login: email,
          role: 'student', status: 'Active', targetExam: $('#reg_exam').value
        };
        await F.set('users', uidNew, toDoc('users', profile));
        await Svc.loadPortalSettings();
        await Svc.load(profile);
        me = Svc.cache.users.find(x => x.id === uidNew) || profile;
        authMode = 'login'; tab = 'dash'; toast('Free account created!'); go();
      } catch (er) { $('#rerr').textContent = fbErr(er); }
      finally { F.busy = false; }
    }

    async function forgot() {
      const m = $('#lg')?.value.trim();
      if (!m) return toast('Enter your email first.');
      try { await F.resetPw(m); toast('Reset link sent to ' + m); } catch (er) { toast(fbErr(er)); }
    }

    window.startApp = async function(fb) {
      F = fb;
      if (F.blocked) return $('#app').innerHTML = '<div class="p-8 text-center font-bold">Open via Firebase Hosting or local server (not file://).</div>';
      await Svc.loadPortalSettings();
      F.onAuth(async fu => {
        if (F.busy) return;
        if (!fu) { me = null; return go(); }
        try {
          const o = await F.get('users', fu.uid);
          if (!o) throw new Error('User profile missing in Firestore users/' + fu.uid);
          const u = fromDoc('users', fu.uid, o);
          if (u.role === 'student' && stat(u) === 'Suspended') { lerr = 'Account suspended.'; return F.signOut(); }
          await Svc.loadPortalSettings();
          await Svc.load(u);
          me = Svc.cache.users.find(x => x.id === u.id) || u;
          go();
        } catch (er) { lerr = fbErr(er); F.signOut(); }
      });
    };

    function notifBellHTML() {
      const list = L('notifs').slice().reverse();
      return `<div class="relative">
        <button type="button" onclick="notifOpen=!notifOpen;aRe()" class="w-9 h-9 rounded-full bg-white border border-blue-200 text-slate-700 flex items-center justify-center relative">
          <i class="fa-regular fa-bell"></i>
          ${list.length ? `<span class="absolute -top-1 -right-1 bg-rose-600 text-white text-[10px] font-bold px-1 rounded-full">${list.length}</span>` : ''}
        </button>
        <div class="${notifOpen ? '' : 'hidden'} absolute right-0 mt-2 w-72 card p-3 z-50 space-y-2">
          ${list.length ? list.map(n => `<div class="p-2 rounded-lg bg-blue-50 text-xs"><b>${esc(n.title)}</b><div class="text-slate-600">${esc(n.message)}</div></div>`).join('') : '<div class="text-xs text-slate-500">No alerts</div>'}
        </div>
      </div>`;
    }

    /* ================= STUDENT PORTAL ================= */
    function studentSidebar() {
      const items = [
        ['dash', 'Dashboard', 'fa-house'],
        ['tests', 'Mock Tests', 'fa-square-check'],
        ['ranking', 'Ranking', 'fa-trophy'],
        ['cat', 'Categories', 'fa-layer-group'],
        ['practice', 'Practice', 'fa-circle-question'],
        ['mistakes', 'Notebook', 'fa-book-bookmark'],
        ['ebooks', 'E-Books (PDF)', 'fa-book-open'],
        ['pyq', 'PYQ Papers', 'fa-file-lines'],
        ['ca', 'Current Affairs', 'fa-globe'],
        ['doubts', 'Doubt Solving', 'fa-comments'],
        ['perf', 'Performance', 'fa-chart-column']
      ];
      return `
        <div id="drawer-backdrop" onclick="toggleDrawer(false)" class="hidden fixed inset-0 bg-slate-950/50 z-40 lg:hidden"></div>
        <aside id="sidebar-drawer" class="sidebar-drawer navy-sidebar w-64 shrink-0 p-3.5 lg:min-h-screen flex flex-col justify-between">
          <nav class="space-y-1">
            ${items.map(([k, lbl, ic]) => `
              <button type="button" onclick="setTab('${k}')" class="w-full text-left px-3.5 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-3 ${tab === k ? 'nav-item-active' : 'text-blue-100/90 hover:bg-white/10'}">
                <i class="fa-solid ${ic} w-4 text-center"></i><span>${esc(lbl)}</span>
              </button>`).join('')}
            <button type="button" onclick="logout()" class="w-full text-left px-3.5 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-3 text-rose-200 hover:bg-rose-500/20 mt-3">
              <i class="fa-solid fa-right-from-bracket w-4 text-center"></i><span>Logout</span>
            </button>
          </nav>
          <div class="rounded-2xl p-3 bg-white/10 text-center text-xs mt-6">
            <div class="font-extrabold text-amber-300">100% Free Access</div>
            <div class="text-blue-100 mt-0.5">Highest score per mock counts</div>
          </div>
        </aside>`;
    }

    function student() {
      if (ex) return examRun();
      const at = L('attempts').filter(a => a.uid === me.id);
      const cats = myCats();
      const tests = L('tests').filter(t => t.st === 'Published' && cats.some(c => c.id === t.cat));
      const ranks = computeRankings(rankingCatFilter);
      const allRanks = computeRankings('ALL');
      const myRankIdx = allRanks.findIndex(r => r.uid === me.id);
      const myRankData = myRankIdx >= 0 ? allRanks[myRankIdx] : null;

      let inner = '';
      if (tab === 'dash') {
        const avgAcc = at.length ? Math.round(at.reduce((s, x) => s + ((x.correct + x.wrong) ? (x.correct / (x.correct + x.wrong)) * 100 : 0), 0) / at.length) : 0;
        inner = `
          <div class="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div><h1 class="text-2xl font-extrabold text-slate-900">Welcome, ${esc(me.name)}!</h1><p class="text-sm text-slate-500">Target: <b>${esc(me.targetExam || 'RRB NTPC UG')}</b> &bull; Free Forever</p></div>
            <div class="flex gap-2">
              <button type="button" class="btn" onclick="setTab('tests')">Start Mock Test</button>
              <button type="button" class="btn p" onclick="setTab('ranking')"><i class="fa-solid fa-trophy"></i> Rank ${myRankIdx >= 0 ? '#' + (myRankIdx + 1) : '—'}</button>
            </div>
          </div>
          ${catGrid()}
          <div class="grid grid-cols-2 lg:grid-cols-4 gap-3.5 mb-5">
            <div class="card p-4"><div class="text-xs text-slate-500">Question Bank</div><div class="text-2xl font-extrabold">${tests.reduce((s, t) => s + (t.qn || 0), 0)}</div></div>
            <div class="card p-4"><div class="text-xs text-slate-500">Accuracy</div><div class="text-2xl font-extrabold text-emerald-700">${avgAcc}%</div></div>
            <div class="card p-4"><div class="text-xs text-slate-500">Ranking Marks</div><div class="text-2xl font-extrabold text-blue-700">${myRankData ? myRankData.totalBestMarks : 0}</div></div>
            <div class="card p-4"><div class="text-xs text-slate-500">Tests Taken</div><div class="text-2xl font-extrabold">${at.length}</div></div>
          </div>
          <div class="card p-5">
            <h2 class="font-extrabold text-base mb-3">Exam Categories</h2>
            <div class="flex flex-wrap gap-2">
              ${cats.map(c => `<button type="button" onclick="testCatFilter='${esc(c.id)}';setTab('tests')" class="px-3.5 py-2 rounded-xl bg-blue-50 text-blue-800 font-bold text-xs hover:bg-blue-100">${esc(c.name)} (${esc(c.group || 'EXAM')})</button>`).join('')}
            </div>
          </div>`;
      } else if (tab === 'ranking') {
        inner = `
          <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h1 class="text-2xl font-extrabold text-slate-900">Student Ranking</h1>
              <p class="text-xs text-slate-500">Total marks count each unique Mock Test only once using your <b>highest score</b>.</p>
            </div>
            <select class="in !w-56" onchange="rankingCatFilter=this.value;aRe()">
              <option value="ALL">All Categories</option>
              ${opts(cats.map(c => [c.id, c.name]), rankingCatFilter)}
            </select>
          </div>
          ${myRankData ? `<div class="card p-4 mb-4 bg-blue-50 border-blue-200 flex flex-wrap items-center justify-between gap-2 text-sm">
            <span><b>Your Overall Rank:</b> #${myRankIdx + 1}</span>
            <span><b>Best Marks Sum:</b> ${myRankData.totalBestMarks} (${myRankData.uniqueMocks} unique mocks)</span>
            <span><b>Avg Accuracy:</b> ${myRankData.avgAccuracy}%</span>
          </div>` : ''}
          <div class="card p-4 overflow-x-auto">
            <div class="tbl-wrap"><table class="w-full min-w-[540px]">
              <thead><tr><th>Rank</th><th>Student</th><th>Target</th><th>Unique Mocks</th><th>Best Total Marks</th><th>Accuracy</th></tr></thead>
              <tbody>
                ${ranks.length ? ranks.map((r, i) => `
                  <tr class="${r.uid === me.id ? 'bg-blue-50/80 font-bold' : ''}">
                    <td>${i === 0 ? '🥇 #1' : i === 1 ? '🥈 #2' : i === 2 ? '🥉 #3' : '#' + (i + 1)}</td>
                    <td>${esc(r.name)}</td>
                    <td>${esc(r.targetExam)}</td>
                    <td>${r.uniqueMocks}</td>
                    <td class="font-extrabold text-blue-800">${r.totalBestMarks}</td>
                    <td>${r.avgAccuracy}%</td>
                  </tr>`).join('') : '<tr><td colspan="6" class="text-center text-slate-500 py-6">No rankings yet.</td></tr>'}
              </tbody>
            </table></div>
          </div>`;
      } else if (tab === 'tests') {
        const listT = sortTestsAsc(tests.filter(t => testCatFilter === 'ALL' || t.cat === testCatFilter));
        inner = `
          <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h1 class="text-2xl font-extrabold">Mock Tests</h1>
            <select class="in !w-full sm:!w-52" onchange="testCatFilter=this.value;aRe()">
              <option value="ALL">All Categories</option>
              ${opts(cats.map(c => [c.id, c.name]), testCatFilter)}
            </select>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            ${listT.map(t => {
              const qn = t.qn ?? '?';
              const myBest = Math.max(0, ...at.filter(a => a.tid === t.id).map(a => Number(a.score) || 0));
              return `<div class="card p-5 flex flex-col justify-between gap-3">
                <div>
                  <div class="text-xs font-bold text-blue-700">${esc(by('cats', t.cat)?.name || 'Exam')} &bull; ${qn} Qs</div>
                  <h2 class="text-lg font-extrabold mt-1">${esc(t.title)}</h2>
                  <p class="text-xs text-slate-600 mt-1">${t.dur}m &bull; +${t.m} / -${t.n} &bull; Your Best: <b>${myBest}</b></p>
                </div>
                <button type="button" class="btn w-full" onclick="startTest('${esc(t.id)}')">Start Test</button>
              </div>`;
            }).join('')}
          </div>`;
      } else if (tab === 'ebooks' || tab === 'pyq') {
        const want = tab === 'ebooks' ? 'ebook' : 'pyq';
        const allItems = L('materials').filter(m => m.type === want || (tab === 'ebooks' && m.type === 'note'));
        const availSubjects = [...new Set([...EBOOK_SUBJECTS, ...allItems.map(m => m.subject || 'All Subjects')])];
        const items = allItems.filter(m => ebookSubjectFilter === 'ALL' || (m.subject || 'All Subjects') === ebookSubjectFilter || (m.subject || 'All Subjects') === 'All Subjects');
        inner = `
          <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h1 class="text-2xl font-extrabold">${tab === 'ebooks' ? 'PDF E-Books & Study Notes' : 'Previous Year Papers'}</h1>
            <select class="in !w-56" onchange="ebookSubjectFilter=this.value;aRe()">
              <option value="ALL" ${ebookSubjectFilter === 'ALL' ? 'selected' : ''}>Filter: All Subjects</option>
              ${availSubjects.map(s => `<option value="${esc(s)}" ${ebookSubjectFilter === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
            </select>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            ${items.length ? items.map(m => {
              const subj = m.subject || 'All Subjects';
              const badgeCls = subjectBadgeColor(subj);
              return `
              <div class="card p-5 flex flex-col justify-between gap-3">
                <div>
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="text-xs font-bold px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-100">${esc(by('cats', m.catId)?.name || m.group || 'General')}</span>
                    <span class="text-xs font-extrabold px-2.5 py-0.5 rounded-full border ${badgeCls}"><i class="fa-solid fa-tag mr-1"></i>${esc(subj)}</span>
                  </div>
                  <h2 class="text-base font-extrabold mt-2.5">${esc(m.title)}</h2>
                  <p class="text-xs text-slate-600 mt-1">${esc(m.desc || '')}</p>
                </div>
                <div class="flex gap-2">
                  <button type="button" class="btn text-xs" onclick="viewPdfModal('${esc(m.title)}','${esc(m.url)}')"><i class="fa-solid fa-eye"></i> Read PDF</button>
                  <a href="${esc(m.url)}" target="_blank" rel="noopener" class="btn g text-xs"><i class="fa-solid fa-arrow-up-right-from-square"></i> Open Link</a>
                </div>
              </div>`;
            }).join('') : '<div class="card p-6 text-slate-500 text-sm">No PDFs found for this subject.</div>'}
          </div>`;
      } else if (tab === 'practice') {
        if (!PR.loading && (PR.items === null || PR.key !== PR.subj + '|' + PR.cat)) { if (PR.key !== PR.subj + '|' + PR.cat) { PR.cursors = [null]; PR.page = 0; } loadPractice(false); }
        const needle = PR.q.trim().toLowerCase();
        const listQ = (PR.items || []).filter(q => !needle || (q.text || '').toLowerCase().includes(needle));
        inner = `
          <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h1 class="text-2xl font-extrabold">Practice</h1>
            <div class="flex flex-wrap gap-2 items-center">
              <select class="in !w-full sm:!w-44" onchange="prSet('cat',this.value)"><option value="ALL">All Exams</option>${opts(cats.map(c => [c.id, c.name]), PR.cat)}</select>
              <select class="in !w-full sm:!w-44" onchange="prSet('subj',this.value)">${opts([['ALL','All Subjects'], ...SUBJECTS.map(x => [x, x])], PR.subj)}</select>
              <input class="in !w-full sm:!w-44" placeholder="Search this page" value="${esc(PR.q)}" oninput="PR.q=this.value;clearTimeout(window._ps);window._ps=setTimeout(go,300)">
              <button type="button" class="btn p" onclick="PR.items=null;loadPractice(true)"><i class="fa-solid fa-shuffle"></i> Random 20</button>
            </div>
          </div>
          <div class="flex items-center justify-between mb-3 text-sm">
            <button type="button" class="btn g" ${PR.page < 1 || PR.loading ? 'disabled' : ''} onclick="prMove(-1)">&larr; Prev</button>
            <span class="font-bold">${PR.loading ? 'Loading...' : 'Page ' + (PR.page + 1)}</span>
            <button type="button" class="btn g" ${!PR.hasNext || PR.loading ? 'disabled' : ''} onclick="prMove(1)">Next &rarr;</button>
          </div>
          <div class="space-y-3">
            ${listQ.map((q, i) => {
              const p = practiceAnswers[q.id];
              return `<div class="card p-4">
                <div class="flex justify-between items-start gap-2"><div class="text-xs font-bold text-blue-700 mb-1">Q${PR.page * 20 + i + 1} &bull; ${esc(q.subject)}</div><button type="button" aria-label="Bookmark" onclick="toggleBm('${esc(q.id)}')" class="text-lg ${Svc.sd && Svc.sd.bm[q.id] ? 'text-amber-500' : 'text-slate-300'}"><i class="fa-solid fa-star"></i></button></div>
                <p class="font-bold text-sm mb-2">${esc(q.text)}</p>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  ${['A','B','C','D'].map(k => `<button type="button" onclick="practiceAnswers['${esc(q.id)}']='${k}';aRe()" class="p-2.5 rounded-xl border text-left ${p===k?(k===q.ans?'border-emerald-600 bg-emerald-50 font-bold':'border-rose-600 bg-rose-50 font-bold'):'border-slate-200'}"><b>${k}.</b> ${esc(q[k.toLowerCase()])}</button>`).join('')}
                </div>
                ${p ? `<div class="mt-2 p-2.5 rounded-lg bg-blue-50 text-xs"><b>Answer: ${q.ans}</b> — ${esc(q.exp || '')}</div>` : ''}
              </div>`;
            }).join('')}
          </div>`;
      } else if (tab === 'cat') {
        inner = `<h1 class="text-2xl font-extrabold mb-1">Categories &amp; Subjects</h1><p class="text-sm text-slate-500 mb-4">Pick a category, then any subject to practise.</p>${catGrid()}`;
      } else if (tab === 'mistakes') {
        const sd = Svc.sd || { mistakes: {}, bm: {} }, arr = Object.values(sd[nbMode] || {}).reverse();
        const tb = (k, t) => `<button type="button" class="btn ${nbMode === k ? '' : 'g'} text-xs" onclick="nbMode='${k}';go()">${t} (${Object.keys(sd[k] || {}).length})</button>`;
        inner = `<h1 class="text-2xl font-extrabold mb-3">Notebook</h1><div class="flex flex-wrap gap-2 mb-4">${tb('mistakes', 'Mistakes')}${tb('bm', 'Bookmarks')}</div>
          <div class="space-y-3">${!Svc.sd ? '<div class="card p-4 text-sm">Loading...</div>' : arr.length ? arr.map(q => `<div class="card p-4"><div class="flex justify-between gap-2 items-start"><div class="text-xs font-bold text-blue-700 mb-1">${esc(q.subject)}</div><button type="button" class="text-xs text-rose-600 font-bold" onclick="rmNb('${nbMode}','${esc(q.id)}')"><i class="fa-solid fa-trash"></i> Remove</button></div><p class="font-bold text-sm mb-2">${esc(q.text)}</p><div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">${['a','b','c','d'].map(k => `<div class="p-2 rounded-lg border ${q.ans === k.toUpperCase() ? 'border-emerald-600 bg-emerald-50' : 'border-slate-200'}">${k.toUpperCase()}. ${esc(q[k])}</div>`).join('')}</div>${q.exp ? `<details class="mt-2 text-xs"><summary class="cursor-pointer font-bold text-blue-700">Explanation</summary>${esc(q.exp)}</details>` : ''}</div>`).join('') : `<div class="card p-6 text-sm text-slate-500">${nbMode === 'bm' ? 'Tap the star in Practice to bookmark questions.' : 'Wrong answers from your mock tests are collected here automatically.'}</div>`}</div>`;
      } else if (tab === 'ca') {
        inner = `<h1 class="text-2xl font-extrabold mb-4">Current Affairs</h1><div class="space-y-3">${L('ca').slice().reverse().map(c => `<div class="card p-4"><div class="text-xs text-emerald-700 font-bold">${esc(c.category)} &bull; ${esc(c.date)}</div><h2 class="font-extrabold">${esc(c.title)}</h2><p class="text-sm text-slate-600 mt-1">${esc(c.content)}</p></div>`).join('')}</div>`;
      } else if (tab === 'doubts') {
        inner = `<h1 class="text-2xl font-extrabold mb-4">Doubts</h1><form onsubmit="submitDoubt(event)" class="card p-4 mb-4 space-y-2 max-w-xl"><input id="d_subj" class="in" required placeholder="Subject"><textarea id="d_text" class="in" rows="3" required placeholder="Ask your doubt..."></textarea><button class="btn">Submit</button></form><div class="space-y-2">${L('doubts').slice().reverse().map(d => `<div class="card p-3 text-sm"><b>${esc(d.subject)}:</b> ${esc(d.question)}${d.reply ? `<div class="mt-1 text-emerald-700 text-xs"><b>Reply:</b> ${esc(d.reply)}</div>` : ''}</div>`).join('')}</div>`;
      } else if (tab === 'perf') {
        inner = `<h1 class="text-2xl font-extrabold mb-4">Performance</h1><div class="card p-4 overflow-x-auto"><div class="tbl-wrap"><table class="w-full min-w-[520px]"><thead><tr><th>Date</th><th>Test</th><th>Score</th><th>Correct</th><th>Wrong</th></tr></thead><tbody>${at.slice().reverse().map(a => `<tr><td>${esc(a.at)}</td><td>${esc(by('tests',a.tid)?.title||a.tid)}</td><td class="font-bold">${a.score}</td><td class="text-emerald-700">${a.correct}</td><td class="text-rose-700">${a.wrong}</td></tr>`).join('')}</tbody></table></div></div>`;
      }

      $('#app').innerHTML = `
        <div class="min-h-screen flex flex-col">
          <header class="banner-sky px-3 sm:px-6 py-2.5 flex items-center justify-between">
            <div class="flex items-center gap-3">
              <button type="button" onclick="toggleDrawer()" class="lg:hidden w-9 h-9 rounded-xl bg-white border border-blue-200"><i class="fa-solid fa-bars"></i></button>
              ${brandLogoHTML(true, false)}
            </div>
            <div class="flex items-center gap-2.5">${notifBellHTML()}<span class="px-3 py-1 rounded-full bg-blue-950 text-white text-xs font-bold">${esc(me.name)}</span></div>
          </header>
          <div class="flex-1 flex relative">${studentSidebar()}<main class="flex-1 p-4 sm:p-6 max-w-[1400px] w-full mx-auto">${inner}</main></div>
        </div>`;
    }

    function viewPdfModal(title, url) {
      const embedUrl = normalizePdfUrl(url);
      modal(`<div class="flex items-center justify-between mb-3"><h2 class="font-extrabold text-base">${esc(title)}</h2><button class="btn g text-xs" onclick="closeM()">Close</button></div>
        <iframe src="${esc(embedUrl)}" class="w-full h-[68vh] rounded-xl border border-slate-200" allow="autoplay"></iframe>`);
    }

    async function submitDoubt(e) {
      e.preventDefault();
      await Svc.save('doubts', { studentId: me.id, studentName: me.name, subject: $('#d_subj').value.trim(), question: $('#d_text').value.trim(), reply: '', date: today() });
      toast('Doubt submitted.'); aRe();
    }

    /* ================= CBT EXAM ENGINE ================= */
    async function startTest(id) {
      const t = by('tests', id);
      if (t) toast('Loading test...');
      let qs = []; try { qs = t ? await Svc.testQs(id) : []; } catch (er) { return toast(fbErr(er)); }
      if (!t || !qs.length) return toast('No questions in this test.');
      ex = { t, qs, i: 0, ans: {}, st: qs.map((_, idx) => idx === 0 ? 'N' : 'V'), left: (t.dur || 90) * 60, submitted: null };
      clearInterval(timer);
      timer = setInterval(() => { if (!ex || ex.submitted) return clearInterval(timer); ex.left--; if ($('#clock')) $('#clock').textContent = fmt(ex.left); if (ex.left <= 0) submitExam(true); }, 1000);
      examRun();
    }

    function examRun() {
      if (ex.submitted) return resultView();
      const q = ex.qs[ex.i]; if (ex.st[ex.i] === 'V') ex.st[ex.i] = 'N';
      const picked = ex.ans[q.id] || '';
      $('#app').innerHTML = `
        <div class="min-h-screen flex flex-col">
          <header class="bg-blue-950 text-white px-3 sm:px-4 py-3 flex items-center justify-between gap-2 sticky top-0 z-30">
            <div><div class="font-bold text-sm sm:text-base">${esc(ex.t.title)}</div><div class="text-xs text-blue-200">+${ex.t.m} / -${ex.t.n}</div></div>
            <div class="flex items-center gap-2"><span class="bg-white/10 px-3 py-1 rounded-lg font-mono font-bold" id="clock">${fmt(ex.left)}</span><button class="btn r text-xs" onclick="submitExam()">Submit</button></div>
          </header>
          <div class="max-w-6xl w-full mx-auto p-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div class="lg:col-span-8 card p-5">
              <div class="text-xs font-bold text-slate-500 mb-2">Q${ex.i+1}/${ex.qs.length} &bull; ${esc(q.subject)}</div>
              <h2 class="font-bold text-base mb-4">${esc(q.text)}</h2>
              <div class="space-y-2">${['A','B','C','D'].map(k => `<label class="flex gap-2.5 p-3 rounded-xl border cursor-pointer ${picked===k?'border-blue-600 bg-blue-50 font-bold':'border-slate-200'}"><input type="radio" name="opt" ${picked===k?'checked':''} onchange="ex.ans['${esc(q.id)}']='${k}';ex.st[ex.i]='A';examRun()"><span><b>${k}.</b> ${esc(q[k.toLowerCase()])}</span></label>`).join('')}</div>
              <div class="flex flex-wrap gap-2 justify-between mt-5 pt-4 border-t">
                <div class="flex gap-2"><button class="btn g text-xs" onclick="delete ex.ans['${esc(q.id)}'];ex.st[ex.i]='N';examRun()">Clear</button><button class="btn p text-xs" onclick="ex.st[ex.i]='M';if(ex.i<ex.qs.length-1)ex.i++;examRun()">Review</button></div>
                <div class="flex gap-2"><button class="btn g text-xs" onclick="if(ex.i>0)ex.i--;examRun()">Prev</button><button class="btn text-xs" onclick="if(ex.i<ex.qs.length-1)ex.i++;examRun()">Next</button></div>
              </div>
            </div>
            <aside class="lg:col-span-4 card p-4 h-fit">
              <div class="grid grid-cols-5 sm:grid-cols-8 lg:grid-cols-5 gap-2">${ex.qs.map((_, idx) => `<button class="q-btn ${ex.st[idx]} ${idx===ex.i?'cur':''}" onclick="ex.i=${idx};examRun()">${idx+1}</button>`).join('')}</div>
            </aside>
          </div>
        </div>`;
    }

    async function submitExam(auto = false) {
      clearInterval(timer);
      let correct = 0, wrong = 0, unans = 0;
      ex.qs.forEach(q => { const a = ex.ans[q.id]; if (!a) unans++; else if (a === q.ans) correct++; else wrong++; });
      const score = Number((correct * ex.t.m - wrong * ex.t.n).toFixed(2));
      const rec = { uid: me.id, tid: ex.t.id, score, maxScore: ex.qs.length * ex.t.m, correct, wrong, unans, total: ex.qs.length, ans: { ...ex.ans }, at: today() };
      ex.submitted = rec;
      await Svc.save('attempts', rec);
      Svc.writeBoard().catch(() => {});
      try { await Svc.loadSD(); ex.qs.forEach(q => { const a = ex.ans[q.id]; if (a && a !== q.ans) Svc.sd.mistakes[q.id] = snap(q); else if (a === q.ans) delete Svc.sd.mistakes[q.id]; }); await Svc.saveSD(); } catch (_) {}
      toast(auto ? 'Time up! Submitted.' : 'Submitted! Highest score updates ranking.');
      resultView();
    }

    function resultView() {
      const r = ex.submitted;
      $('#app').innerHTML = `<div class="min-h-screen p-3 sm:p-6 max-w-3xl mx-auto space-y-4">
        <div class="card p-4 sm:p-5 flex flex-wrap gap-2 items-center justify-between"><div><h1 class="text-xl font-extrabold">${esc(ex.t.title)}</h1><p class="text-sm text-slate-600">Score: <b>${r.score}</b> / ${r.maxScore} &bull; Correct: ${r.correct} &bull; Wrong: ${r.wrong}</p></div><button class="btn" onclick="ex=null;setTab('ranking')">View Ranking</button></div>
        ${ex.qs.map((q, i) => `<div class="card p-4 text-sm"><div class="font-bold">Q${i+1}. ${esc(q.text)}</div><div class="text-xs mt-1">Your: <b>${esc(r.ans[q.id]||'—')}</b> | Correct: <b class="text-emerald-700">${q.ans}</b></div><div class="text-xs text-slate-600 mt-1">${esc(q.exp||'')}</div></div>`).join('')}
      </div>`;
    }

    /* ================= ADMIN PORTAL ================= */
    function admin() {
      const cats = L('cats'), ts = L('tests'), qs = L('qs'), us = L('users'), qsN = Svc.qAll ? qs.length : Svc.qCount, mats = L('materials');
      const items = [
        ['dash', 'Dashboard', 'fa-house'],
        ['cats', 'Categories', 'fa-layer-group'],
        ['tests', 'Mock Tests', 'fa-file-pen'],
        ['qs', 'Question Bank & Excel', 'fa-file-excel'],
        ['materials', 'PDF E-Books & PYQs', 'fa-book-open'],
        ['users', 'Users & Logins', 'fa-users'],
        ['ranking', 'Ranking', 'fa-trophy'],
        ['ca', 'Current Affairs', 'fa-globe'],
        ['notifs', 'Alerts', 'fa-bell'],
        ['doubts', 'Doubts', 'fa-comments'],
        ['settings', 'Theme, Sign-Up & Branding', 'fa-palette']
      ];

      let body = '';
      if (tab === 'dash') {
        body = `<div class="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-5">
          <div class="card p-4"><div class="text-xs text-slate-500">Users</div><div class="text-2xl font-extrabold">${us.length}</div></div>
          <div class="card p-4"><div class="text-xs text-slate-500">Categories</div><div class="text-2xl font-extrabold">${cats.length}</div></div>
          <div class="card p-4"><div class="text-xs text-slate-500">Mock Tests</div><div class="text-2xl font-extrabold">${ts.length}</div></div>
          <div class="card p-4"><div class="text-xs text-slate-500">Questions</div><div class="text-2xl font-extrabold">${qsN}</div></div>
        </div>
        <div class="card p-5 flex flex-wrap gap-3">
          <button class="btn" onclick="openCatModal()">+ New Category</button>
          <button class="btn ok" onclick="openTestModal()">+ New Mock Test</button>
          <button class="btn p" onclick="openCreateStudentModal()">+ Create Student Login</button>
          <button class="btn g" onclick="setTab('qs')">Excel Import / Export</button>
          <button class="btn g" onclick="setTab('materials')">+ Add PDF E-Book</button>
        </div>`;
      } else if (tab === 'cats') {
        body = `<div class="card p-5"><div class="flex justify-between mb-4"><h1 class="text-xl font-extrabold">Exam Categories (${cats.length})</h1><button class="btn" onclick="openCatModal()">+ Add Category</button></div>
          <div class="tbl-wrap"><table class="w-full"><thead><tr><th>Name</th><th>Group</th><th>Default Marks</th><th>Action</th></tr></thead><tbody>
            ${cats.map(c => `<tr><td class="font-bold">${esc(c.name)}</td><td>${esc(c.group||'EXAM')}</td><td>+${c.defM ?? 1} / -${c.defN ?? 0.33}</td><td><button class="btn r text-xs !py-1 !px-2" onclick="delCat('${esc(c.id)}')">Delete</button></td></tr>`).join('')}
          </tbody></table></div></div>`;
      } else if (tab === 'tests') {
        body = `<div class="card p-5"><div class="flex justify-between mb-4"><h1 class="text-xl font-extrabold">Mock Tests (${ts.length})</h1><button class="btn" onclick="openTestModal()">+ Add Mock Test</button></div>
          <div class="tbl-wrap"><table class="w-full"><thead><tr><th>Title</th><th>Category</th><th>Dur</th><th>Marks</th><th>Status</th><th>Action</th></tr></thead><tbody>
            ${sortTestsAsc(ts).map(t => `<tr><td class="font-bold">${esc(t.title)}</td><td>${esc(by('cats',t.cat)?.name||t.cat)}</td><td>${t.dur}m</td><td>+${t.m}/-${t.n}</td><td>${esc(t.st)}</td><td><button class="btn r text-xs !py-1 !px-2" onclick="delTest('${esc(t.id)}')">Delete</button></td></tr>`).join('')}
          </tbody></table></div></div>`;
      } else if (tab === 'qs') {
        const listQ = qs.filter(q => !qt || q.tid === qt);
        body = `<div class="card p-5 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h1 class="text-xl font-extrabold">Questions &amp; Excel (${listQ.length})</h1>
            <div class="flex flex-wrap gap-2">
              <select class="in !w-48" onchange="qt=this.value;aRe()"><option value="">All Tests</option>${opts(sortTestsAsc(ts).map(t=>[t.id,t.title]),qt)}</select>
              <button class="btn g text-xs" onclick="downloadExcelTemplate()"><i class="fa-solid fa-download"></i> Template .xlsx</button>
              <label class="btn ok text-xs cursor-pointer"><i class="fa-solid fa-file-import"></i> Import .xlsx<input type="file" accept=".xlsx,.xls,.csv" class="hidden" onchange="importExcelQuestions(event)"></label>
              <button class="btn p text-xs" onclick="exportExcelQuestions()"><i class="fa-solid fa-file-export"></i> Export .xlsx</button>
              <button class="btn text-xs" onclick="openQModal()">+ Add Q</button>
            </div>
          </div>
          <div class="space-y-2">${listQ.map((q,i)=>`<div class="p-3 rounded-xl border flex justify-between gap-2"><div><div class="text-xs font-bold text-blue-700">${esc(by('tests',q.tid)?.title||q.tid)} &bull; ${esc(q.subject)} &bull; Ans: ${q.ans}</div><div class="font-bold text-sm">${i+1}. ${esc(q.text)}</div><div class="text-xs text-slate-500">${esc(q.exp||'')}</div></div><button class="btn r text-xs !py-1 !px-2 h-fit" onclick="delQ('${esc(q.id)}')">Delete</button></div>`).join('')}</div>
        </div>`;
      } else if (tab === 'materials') {
        body = `<div class="card p-5"><div class="flex justify-between mb-4"><h1 class="text-xl font-extrabold">PDF E-Books &amp; PYQs (${mats.length})</h1><button class="btn" onclick="openPdfLinkModal()">+ Add PDF Link</button></div>
          <p class="text-xs text-slate-500 mb-3">100% Free Forever: Upload PDFs to your Google Drive (set "Anyone with the link") or GitHub and paste the link below.</p>
          <div class="tbl-wrap"><table class="w-full"><thead><tr><th>Title</th><th>Type</th><th>Category</th><th>Subject</th><th>File</th><th>Action</th></tr></thead><tbody>
            ${mats.map(m=>{const subj=m.subject||'All Subjects';return `<tr><td class="font-bold">${esc(m.title)}</td><td>${esc(m.type)}</td><td>${esc(by('cats',m.catId)?.name||m.group||'—')}</td><td><span class="text-xs font-bold px-2 py-0.5 rounded-full border ${subjectBadgeColor(subj)}">${esc(subj)}</span></td><td><button class="text-blue-700 underline text-xs font-bold" onclick="viewPdfModal('${esc(m.title)}','${esc(m.url)}')">Preview PDF</button></td><td><button class="btn r text-xs !py-1 !px-2" onclick="delMat('${esc(m.id)}')">Delete</button></td></tr>`;}).join('')}
          </tbody></table></div></div>`;
      } else if (tab === 'users') {
        body = `<div class="card p-5">
          <div class="flex items-center justify-between mb-4">
            <h1 class="text-xl font-extrabold">Users (${us.length})</h1>
            <button class="btn" onclick="openCreateStudentModal()"><i class="fa-solid fa-user-plus"></i> Create Student Login</button>
          </div>
          <div class="tbl-wrap"><table class="w-full"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Target</th><th>Status</th><th>Action</th></tr></thead><tbody>
            ${us.map(u=>`<tr><td class="font-bold">${esc(u.name)}</td><td>${esc(u.login)}</td><td>${esc(u.role)}</td><td>${esc(u.targetExam||'—')}</td><td>${esc(stat(u))}</td><td>${u.id!==me.id?`<button class="btn g text-xs !py-1 !px-2" onclick="toggleSuspend('${esc(u.id)}')">${u.status==='Suspended'?'Activate':'Suspend'}</button>`:''}</td></tr>`).join('')}
          </tbody></table></div></div>`;
      } else if (tab === 'ranking') {
        const ranks = computeRankings('ALL');
        body = `<div class="card p-5"><div class="flex justify-between items-center mb-4"><h1 class="text-xl font-extrabold">Deduplicated Ranking</h1><button class="btn g text-xs" onclick="if(confirm('Re-read all attempts and questions once to rebuild the leaderboard and question counts?'))Svc.rebuildStats().then(()=>{Svc.boardAt=0;aRe()})">Rebuild leaderboard &amp; counts</button></div><div class="tbl-wrap"><table class="w-full"><thead><tr><th>#</th><th>Student</th><th>Unique Mocks</th><th>Best Total Marks</th><th>Accuracy</th></tr></thead><tbody>
          ${ranks.map((r,i)=>`<tr><td>${i+1}</td><td class="font-bold">${esc(r.name)}</td><td>${r.uniqueMocks}</td><td class="font-extrabold text-blue-800">${r.totalBestMarks}</td><td>${r.avgAccuracy}%</td></tr>`).join('')}
        </tbody></table></div></div>`;
      } else if (tab === 'ca') {
        body = `<div class="card p-5"><div class="flex justify-between mb-3"><h1 class="text-xl font-extrabold">Current Affairs</h1><button class="btn" onclick="openCAModal()">+ Post</button></div>${L('ca').map(c=>`<div class="p-3 border rounded-xl mb-2"><b>${esc(c.title)}</b> <span class="text-xs text-slate-500">(${esc(c.date)})</span></div>`).join('')}</div>`;
      } else if (tab === 'notifs') {
        body = `<form onsubmit="saveNotif(event)" class="card p-5 max-w-lg space-y-2"><h1 class="text-xl font-extrabold">Send Alert</h1><input id="n_t" class="in" required placeholder="Title"><textarea id="n_m" class="in" required placeholder="Message"></textarea><button class="btn">Publish</button></form>`;
      } else if (tab === 'doubts') {
        body = `<div class="card p-5 space-y-3"><h1 class="text-xl font-extrabold">Doubts</h1>${L('doubts').map(d=>`<form onsubmit="replyDoubt(event,'${esc(d.id)}')" class="p-3 border rounded-xl space-y-2"><div class="text-sm font-bold">${esc(d.studentName)}: ${esc(d.question)}</div><div class="flex gap-2"><input id="rep_${esc(d.id)}" class="in" value="${esc(d.reply||'')}" placeholder="Reply..."><button class="btn ok text-xs">Save</button></div></form>`).join('')}</div>`;
      } else if (tab === 'settings') {
        const p = Svc.portal;
        body = `<div class="card p-6 max-w-2xl space-y-5">
          <h1 class="text-xl font-extrabold">Sign-Up Control, Themes &amp; Branding (100% Free)</h1>
          <div class="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-2">
            <label class="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <div class="font-extrabold text-sm">Allow Public Student Sign-Up</div>
                <div class="text-xs text-slate-600">Turn OFF to block new self-registrations. Future fee-based onboarding: <b>${esc(SUPPORT_EMAIL)}</b>.</div>
              </div>
              <input type="checkbox" id="s_signup_open" ${p.signupOpen !== false ? 'checked' : ''} onchange="toggleSignupOpen(this.checked)" class="w-5 h-5">
            </label>
          </div>
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
            ${Object.entries(THEMES).map(([k, t]) => `<button type="button" onclick="applyPresetTheme('${k}')" class="p-3 rounded-xl border text-left text-xs font-bold ${p.themeKey===k?'border-blue-700 bg-blue-50':'border-slate-200'}"><span class="inline-block w-3 h-3 rounded-full mr-1" style="background:${t.royal}"></span>${esc(t.label)}</button>`).join('')}
          </div>
          <form onsubmit="saveCustomTheme(event)" class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-bold">
            <label>Sidebar <input type="color" id="c_side" value="${esc(p.sidebarColor)}" class="in h-10 p-1"></label>
            <label>Dark <input type="color" id="c_dark" value="${esc(p.darkColor)}" class="in h-10 p-1"></label>
            <label>Accent <input type="color" id="c_royal" value="${esc(p.royalColor)}" class="in h-10 p-1"></label>
            <label>Canvas <input type="color" id="c_canvas" value="${esc(p.canvasColor)}" class="in h-10 p-1"></label>
            <button type="submit" class="btn col-span-2 sm:col-span-4">Save Colors Globally</button>
          </form>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t text-xs">
            <div class="space-y-1.5">
              <label class="font-bold block">Upload Logo (Auto-compressed, Free)</label>
              <input type="file" accept="image/*" onchange="uploadBrandingFree(event,'logo')" class="in">
              ${p.logoUrl ? `<button type="button" class="btn g text-xs" onclick="clearBranding('logo')">Reset Default Logo</button>` : ''}
            </div>
            <div class="space-y-1.5">
              <label class="font-bold block">Upload Login Wallpaper (Auto-compressed, Free)</label>
              <input type="file" accept="image/*" onchange="uploadBrandingFree(event,'wallpaper')" class="in">
              ${p.wallpaperUrl ? `<button type="button" class="btn g text-xs" onclick="clearBranding('wallpaper')">Reset Default Wallpaper</button>` : ''}
            </div>
          </div>
        </div>`;
      }

      $('#app').innerHTML = `
        <div class="min-h-screen flex">
          <div id="drawer-backdrop" onclick="toggleDrawer(false)" class="hidden fixed inset-0 bg-slate-950/50 z-40 lg:hidden"></div>
          <aside id="sidebar-drawer" class="sidebar-drawer navy-sidebar w-64 shrink-0 p-3.5 lg:min-h-screen flex flex-col justify-between">
            <nav class="space-y-1">
              <div class="bg-white rounded-2xl p-2 mb-3">${brandLogoHTML(true, false)}</div>
              ${items.map(([k,lbl,ic])=>`<button type="button" onclick="setTab('${k}')" class="w-full text-left px-3.5 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-3 ${tab===k?'nav-item-active':'text-blue-100/90 hover:bg-white/10'}"><i class="fa-solid ${ic} w-4"></i><span>${esc(lbl)}</span></button>`).join('')}
              <button type="button" onclick="logout()" class="w-full text-left px-3.5 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-3 text-rose-200 hover:bg-rose-500/20 mt-3"><i class="fa-solid fa-right-from-bracket w-4"></i><span>Logout</span></button>
            </nav>
          </aside>
          <div class="flex-1 flex flex-col min-w-0">
            <header class="bg-white border-b px-4 py-3 flex items-center justify-between">
              <div class="flex items-center gap-2"><button type="button" onclick="toggleDrawer()" class="lg:hidden w-9 h-9 rounded-xl bg-slate-100"><i class="fa-solid fa-bars"></i></button><span class="font-extrabold text-lg">Lokachelang Admin</span></div>
              <div class="flex items-center gap-2">${notifBellHTML()}<span class="px-3 py-1 rounded-full bg-blue-950 text-white text-xs font-bold">Admin</span></div>
            </header>
            <main class="p-4 sm:p-6 flex-1">${body}</main>
          </div>
        </div>`;
    }

    /* Admin Modals, Student Login Creation, Sign-Up Toggle, Excel & Free Storage Handlers */
    function openCreateStudentModal() {
      const cats = L('cats');
      const optsExam = (cats.length ? cats.map(c => c.name) : ['RRB NTPC UG', 'ADRE Grade III & IV', 'SSC CGL / CHSL'])
        .map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
      modal(`
        <h2 class="text-lg font-extrabold mb-3">Create Student Login</h2>
        <form onsubmit="createStudentAccount(event)" class="space-y-3 text-sm">
          <input id="ns_name" class="in" required placeholder="Student Full Name">
          <input id="ns_email" type="email" class="in" required placeholder="Student Email">
          <input id="ns_pass" type="password" minlength="6" class="in" required placeholder="Temporary Password (min 6 chars)">
          <select id="ns_exam" class="in">${optsExam}</select>
          <select id="ns_cat" class="in"><option value="ALL">All Categories &amp; All Subjects</option>${opts(cats.map(c => [c.id, c.name]), 'ALL')}</select>
          <div id="ns_err" class="text-xs font-semibold text-red-700"></div>
          <button class="btn ok w-full">Create Auth &amp; Profile</button>
        </form>`);
    }

    async function createStudentAccount(e) {
      e.preventDefault();
      const name = $('#ns_name').value.trim();
      const email = $('#ns_email').value.trim();
      const pass = $('#ns_pass').value;
      const targetExam = $('#ns_exam').value;
      try {
        const newUid = await F.createAuthUser(email, pass);
        const profile = { id: newUid, name, login: email, role: 'student', status: 'Active', targetExam, catId: $('#ns_cat').value };
        await F.set('users', newUid, toDoc('users', profile));
        Svc.cache.users.push(fromDoc('users', newUid, toDoc('users', profile)));
        closeM();
        toast(`Created login for ${email}`);
        aRe();
      } catch (er) {
        $('#ns_err').textContent = fbErr(er);
      }
    }

    async function toggleSignupOpen(open) {
      await Svc.savePortalSettings({ signupOpen: Boolean(open), supportEmail: SUPPORT_EMAIL });
      toast(open ? 'Public sign-up is now OPEN.' : 'Public sign-up is now CLOSED.');
      aRe();
    }

    function openCatModal() {
      modal(`<h2 class="text-lg font-extrabold mb-3">Add Exam Category</h2><form onsubmit="saveCat(event)" class="space-y-3 text-sm">
        <input id="c_name" class="in" required placeholder="e.g. RRB NTPC UG, ADRE Grade III, SSC CGL">
        <input id="c_grp" class="in" required placeholder="Group tag (RRB / ADRE / SSC / STATE)">
        <div class="grid grid-cols-2 gap-2"><input id="c_m" type="number" step="0.25" class="in" value="1" placeholder="+Marks"><input id="c_n" type="number" step="0.01" class="in" value="0.33" placeholder="-Negative"></div>
        <button class="btn w-full">Save Category</button></form>`);
    }
    async function saveCat(e) { e.preventDefault(); await Svc.save('cats', { name: $('#c_name').value.trim(), group: $('#c_grp').value.trim().toUpperCase(), defM: Number($('#c_m').value)||1, defN: Number($('#c_n').value)||0 }); closeM(); toast('Category added!'); aRe(); }
    async function delCat(id) { await Svc.remove('cats', id); toast('Deleted.'); aRe(); }

    function openTestModal() {
      const cats = L('cats');
      modal(`<h2 class="text-lg font-extrabold mb-3">Add Mock Test</h2><form onsubmit="saveTest(event)" class="space-y-3 text-sm">
        <input id="t_title" class="in" required placeholder="Test Title">
        <select id="t_cat" class="in">${opts(cats.map(c=>[c.id,c.name]), cats[0]?.id||'')}</select>
        <div class="grid grid-cols-3 gap-2"><input id="t_dur" type="number" class="in" value="90"><input id="t_m" type="number" step="0.25" class="in" value="1"><input id="t_n" type="number" step="0.01" class="in" value="0.33"></div>
        <select id="t_st" class="in"><option value="Published">Published</option><option value="Draft">Draft</option></select>
        <button class="btn w-full">Save Mock Test</button></form>`);
    }
    async function saveTest(e) { e.preventDefault(); await Svc.save('tests', { title: $('#t_title').value.trim(), cat: $('#t_cat').value, dur: Number($('#t_dur').value)||90, m: Number($('#t_m').value)||1, n: Number($('#t_n').value)||0, st: $('#t_st').value }); closeM(); toast('Test saved!'); aRe(); }
    async function delTest(id) { await Svc.remove('tests', id); toast('Deleted.'); aRe(); }

    function openQModal() {
      const ts = L('tests');
      modal(`<h2 class="text-lg font-extrabold mb-3">Add Question</h2><form onsubmit="saveQ(event)" class="space-y-2.5 text-sm">
        <select id="q_tid" class="in">${opts(ts.map(t=>[t.id,t.title]), qt||ts[0]?.id||'')}</select>
        <select id="q_subj" class="in">${SUBJECTS.map(x => `<option>${esc(x)}</option>`).join('')}</select>
        <textarea id="q_text" class="in" rows="2" required placeholder="Question"></textarea>
        <div class="grid grid-cols-2 gap-2"><input id="q_a" class="in" required placeholder="Option A"><input id="q_b" class="in" required placeholder="Option B"><input id="q_c" class="in" required placeholder="Option C"><input id="q_d" class="in" required placeholder="Option D"></div>
        <div class="grid grid-cols-2 gap-2"><select id="q_ans" class="in"><option>A</option><option>B</option><option>C</option><option>D</option></select><input id="q_exp" class="in" placeholder="Explanation"></div>
        <button class="btn w-full">Save Question</button></form>`);
    }
    async function saveQ(e) { e.preventDefault(); await Svc.save('qs', { tid: $('#q_tid').value, subject: $('#q_subj').value, text: $('#q_text').value.trim(), a: $('#q_a').value.trim(), b: $('#q_b').value.trim(), c: $('#q_c').value.trim(), d: $('#q_d').value.trim(), ans: $('#q_ans').value, exp: $('#q_exp').value.trim() }); closeM(); toast('Saved!'); aRe(); }
    async function delQ(id) { await Svc.remove('qs', id); toast('Deleted.'); aRe(); }

    function downloadExcelTemplate() {
      const rows = [{ testId: qt || (L('tests')[0]?.id || 't1'), subject: 'General Awareness', question: 'Capital of Assam?', optionA: 'Guwahati', optionB: 'Dispur', optionC: 'Jorhat', optionD: 'Tezpur', answer: 'B', explanation: 'Dispur is the capital of Assam.' }];
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Questions');
      XLSX.writeFile(wb, 'rrb-ntpc-questions-template.xlsx');
    }

    async function importExcelQuestions(e) {
      const file = e.target.files?.[0]; if (!file) return;
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
      let count = 0;
      for (const r of rows) {
        const text = String(r.question || r.text || '').trim();
        const ans = String(r.answer || r.ans || 'A').trim().toUpperCase();
        if (!text || !['A','B','C','D'].includes(ans)) continue;
        await Svc.save('qs', {
          tid: String(r.testId || r.tid || qt || L('tests')[0]?.id || '').trim(),
          subject: String(r.subject || 'General Awareness').trim(),
          text,
          a: String(r.optionA || r.a || '').trim(),
          b: String(r.optionB || r.b || '').trim(),
          c: String(r.optionC || r.c || '').trim(),
          d: String(r.optionD || r.d || '').trim(),
          ans,
          exp: String(r.explanation || r.exp || '').trim()
        });
        count++;
      }
      toast(`Imported ${count} questions from Excel!`); aRe();
    }

    function exportExcelQuestions() {
      const rows = L('qs').filter(q => !qt || q.tid === qt).map(q => ({
        testId: q.tid, subject: q.subject, question: q.text,
        optionA: q.a, optionB: q.b, optionC: q.c, optionD: q.d,
        answer: q.ans, explanation: q.exp || ''
      }));
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Questions');
      XLSX.writeFile(wb, 'lokachelang-questions-export.xlsx');
    }

    function openPdfLinkModal() {
      const cats = L('cats');
      modal(`<h2 class="text-lg font-extrabold mb-3">Add Free PDF E-Book / PYQ Link</h2><form onsubmit="savePdfMaterial(event)" class="space-y-3 text-sm">
        <input id="pdf_title" class="in" required placeholder="Book / PYQ Title">
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <select id="pdf_type" class="in"><option value="ebook">E-Book PDF</option><option value="pyq">PYQ Paper PDF</option></select>
          <select id="pdf_cat" class="in">${opts(cats.map(c=>[c.id,c.name]), cats[0]?.id||'')}</select>
          <select id="pdf_subject" class="in">${EBOOK_SUBJECTS.map(s=>`<option value="${esc(s)}">${esc(s)}</option>`).join('')}</select>
        </div>
        <input id="pdf_url" type="url" required class="in" placeholder="Paste Google Drive share link or direct .pdf URL">
        <textarea id="pdf_desc" class="in" rows="2" placeholder="Description"></textarea>
        <button class="btn w-full">Save PDF E-Book</button></form>`);
    }

    async function savePdfMaterial(e) {
      e.preventDefault();
      await Svc.save('materials', {
        title: $('#pdf_title').value.trim(),
        type: $('#pdf_type').value,
        catId: $('#pdf_cat').value,
        subject: $('#pdf_subject').value || 'All Subjects',
        url: $('#pdf_url').value.trim(),
        desc: $('#pdf_desc').value.trim()
      });
      closeM(); toast('PDF saved!'); aRe();
    }

    async function delMat(id) { await Svc.remove('materials', id); toast('Deleted.'); aRe(); }
    async function toggleSuspend(id) { const u = by('users', id); if (!u) return; u.status = u.status === 'Suspended' ? 'Active' : 'Suspended'; await Svc.save('users', u); aRe(); }
    async function openCAModal() { modal(`<form onsubmit="saveCA(event)" class="space-y-3"><input id="ca_t" class="in" required placeholder="Headline"><input id="ca_c" class="in" value="National"><textarea id="ca_b" class="in" rows="3" required></textarea><button class="btn">Publish</button></form>`); }
    async function saveCA(e) { e.preventDefault(); await Svc.save('ca', { title: $('#ca_t').value.trim(), category: $('#ca_c').value.trim(), content: $('#ca_b').value.trim(), date: today() }); closeM(); aRe(); }
    async function saveNotif(e) { e.preventDefault(); await Svc.save('notifs', { title: $('#n_t').value.trim(), message: $('#n_m').value.trim(), date: today() }); toast('Sent!'); aRe(); }
    async function replyDoubt(e, id) { e.preventDefault(); const d = L('doubts').find(x=>x.id===id); if (!d) return; d.reply = $('#rep_'+id).value.trim(); await Svc.save('doubts', d); toast('Replied.'); aRe(); }

    async function applyPresetTheme(key) {
      const t = THEMES[key]; if (!t) return;
      await Svc.savePortalSettings({ themeKey: key, sidebarColor: t.sidebar, darkColor: t.dark, royalColor: t.royal, canvasColor: t.canvas });
      toast('Theme updated for all users!'); aRe();
    }
    async function saveCustomTheme(e) {
      e.preventDefault();
      await Svc.savePortalSettings({ themeKey: 'custom', sidebarColor: $('#c_side').value, darkColor: $('#c_dark').value, royalColor: $('#c_royal').value, canvasColor: $('#c_canvas').value });
      toast('Custom colors saved!'); aRe();
    }
    async function uploadBrandingFree(e, kind) {
      const file = e.target.files?.[0]; if (!file) return;
      try {
        const dataUrl = await compressImageToDataUrl(file, kind === 'logo' ? 480 : 1280, 0.78);
        await Svc.savePortalSettings(kind === 'logo' ? { logoUrl: dataUrl } : { wallpaperUrl: dataUrl });
        toast(`${kind} saved in Firestore (100% Free)!`); aRe();
      } catch (err) {
        toast(err.message || 'Could not process image.');
      }
    }
    async function clearBranding(kind) {
      await Svc.savePortalSettings(kind === 'logo' ? { logoUrl: '' } : { wallpaperUrl: '' });
      toast(`Reset ${kind} to default.`); aRe();
    }

    Object.assign(window, {
      setTab, logout, toggleDrawer, login, loginGoogle, registerStudent, forgot,
      closeM, aRe, openCreateStudentModal, createStudentAccount, toggleSignupOpen,
      PR, loadPractice, prSet, prMove, openCatModal, saveCat, delCat, openTestModal, saveTest, delTest,
      openQModal, saveQ, delQ, downloadExcelTemplate, importExcelQuestions, exportExcelQuestions,
      openPdfLinkModal, savePdfMaterial, delMat, viewPdfModal, toggleSuspend,
      openCAModal, saveCA, saveNotif, replyDoubt, applyPresetTheme, saveCustomTheme,
      uploadBrandingFree, clearBranding
    });
window.Svc = Svc;
