(function () {
    'use strict';

    var GEMINI_MODEL = 'gemini-3.8-flash';
    var GROQ_MODEL = 'openai/gpt-oss-120b';
    var GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/' + GEMINI_MODEL + ':generateContent';
    var GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
    var OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

    var AGENTS = [
        { key: 'gemini', label: 'Gemini', dot: '#5b8fd0', live: true, provider: 'gemini' },
        { key: 'gpt', label: 'GPT', dot: '#3f9d8a', live: true, provider: 'groq' },
        { key: 'nemotron', label: 'Nemotron', dot: '#c08434', live: true, provider: 'openrouter', model: 'nvidia/nemotron-3-ultra-550b-a55b:free' },
        { key: 'gemma', label: 'Gemma', dot: '#7d6bc0', live: true, provider: 'openrouter', model: 'google/gemma-4-31b-it:free' },
        { key: 'muse', label: 'Muse', dot: '#b5657a', live: true, provider: 'openrouter', model: 'meta/muse-ember-1.1:free' },
        { key: 'omni', label: 'Omni', dot: '#3f7f8c', live: true, provider: 'openrouter', model: 'nvidia/nemotron-3.5-super-vl:free' },
        { key: 'flint', label: 'Flint', dot: '#7a6a4f', live: true, provider: 'openrouter', model: 'recursive/flint-v1.1:free' },
        { key: 'lite', label: 'Lite', dot: '#6f8f5f', live: true, provider: 'openrouter', model: 'google/gemma-4-26b-a4b-it:free' },
        { key: 'claude', label: 'Claude', dot: '#c08a6a', live: false },
        { key: 'manus', label: 'Manus', dot: '#9a8ab8', live: false }
    ];
    var LIVE = AGENTS.filter(function (a) { return a.live; });
    var PROVIDERS = ['gemini', 'groq', 'openrouter'];
    var NEEDED = PROVIDERS.filter(function (p) {
        return LIVE.some(function (a) { return a.provider === p; });
    });
    var ALL_TARGETS = ['gemini', 'gpt', 'nemotron'];

    var KEYS_STORE = 'team-room.keys.v2';
    var THREAD_STORE = 'team-room.thread.v2';

    var keys = { gemini: '', groq: '', openrouter: '' };
    var messages = [];
    var storageOk = true;

    var $ = function (id) { return document.getElementById(id); };
    var thread = $('thread');
    var input = $('input');
    var sendBtn = $('sendBtn');
    var hint = $('hint');
    var chatScreen = $('chatScreen');
    var setScreen = $('setScreen');
    var chatHead = $('chatHead');
    var setHead = $('setHead');
    var menu = $('menu');
    var keyState = $('keyState');

    function agentOf(key) {
        for (var i = 0; i < AGENTS.length; i++) if (AGENTS[i].key === key) return AGENTS[i];
        return null;
    }
    function labelOf(key) { var a = agentOf(key); return a ? a.label : key; }
    function newId() { return Math.random().toString(36).slice(2, 10); }

    function clock(ts) {
        var d = ts ? new Date(ts) : new Date();
        try {
            return d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
        } catch (e) {
            return d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0');
        }
    }

    function readStore(name, fallback) {
        try {
            var raw = localStorage.getItem(name);
            return raw ? JSON.parse(raw) : fallback;
        } catch (e) {
            storageOk = false;
            return fallback;
        }
    }
    function writeStore(name, value) {
        try { localStorage.setItem(name, JSON.stringify(value)); }
        catch (e) { storageOk = false; }
    }

    function trimThread(list) {
        var out = list.filter(function (m) { return m.state !== 'pending'; }).slice(-24);
        while (out.length > 1 && JSON.stringify(out).length > 9000) out.shift();
        return out;
    }

    function saveThread() { writeStore(THREAD_STORE, trimThread(messages)); }

    function parseTargets(text) {
        var found = {};
        var pattern = /@(gemini|gpt|nemotron|gemma|muse|omni|flint|lite|claude|manus|all)\b/gi;
        var match;
        while ((match = pattern.exec(text))) {
            var token = match[1].toLowerCase();
            if (token === 'all') ALL_TARGETS.forEach(function (k) { found[k] = true; });
            else found[token] = true;
        }
        return AGENTS.filter(function (a) { return found[a.key]; }).map(function (a) { return a.key; });
    }

    function buildPrompt(label, history) {
        var lines = history.filter(function (m) { return m.state === 'ok' || m.state === 'error'; })
            .slice(-12)
            .map(function (m) { return (m.from === 'user' ? 'وليد' : labelOf(m.from)) + ': ' + m.text; });
        return [
            'انت ' + label + '، عضو في جروب على تطبيق شات صغير، فيه وليد ومساعدين تانيين.',
            'الكلام هنا بالمصري. رد على آخر رسالة من وليد بإجابة قصيرة ومباشرة، من غير مقدمات ولا إعادة للسؤال.',
            'لو مش متأكد من حاجة قول إنك مش متأكد، ومتخترعش معلومات.',
            '',
            'المحادثة لحد دلوقتي:'
        ].concat(lines).concat(['', 'ردّك انت (' + label + ') على آخر رسالة:']).join('\n');
    }

    function readError(response) {
        return response.text().then(function (body) {
            var detail = '';
            try {
                var parsed = JSON.parse(body);
                detail = (parsed.error && parsed.error.message) || parsed.message || body;
            } catch (e) { detail = body; }
            detail = (detail || '').replace(/\s+/g, ' ').trim().slice(0, 220);
            return detail ? response.status + ': ' + detail : 'خطأ ' + response.status;
        });
    }

    function callGemini(key, prompt, signal) {
        return fetch(GEMINI_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
            body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }] }),
            signal: signal
        }).then(function (r) {
            if (!r.ok) return readError(r).then(function (m) { throw new Error(m); });
            return r.json().then(function (data) {
                var c = (data.candidates || [])[0];
                var parts = (c && c.content && c.content.parts) || [];
                var text = parts.filter(function (p) { return p && !p.thought && typeof p.text === 'string'; })
                    .map(function (p) { return p.text; }).join('').trim();
                if (!text) throw new Error(c && c.finishReason ? 'مفيش كلام في الرد (' + c.finishReason + ').' : 'مفيش كلام في الرد.');
                return text;
            });
        });
    }

    function callGroq(key, prompt, signal) {
        return fetch(GROQ_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
            body: JSON.stringify({ model: GROQ_MODEL, messages: [{ role: 'user', content: prompt }] }),
            signal: signal
        }).then(function (r) {
            if (!r.ok) return readError(r).then(function (m) { throw new Error(m); });
            return r.json().then(function (data) {
                var text = ((data.choices || [])[0] || {}).message;
                text = (text && text.content ? text.content : '').trim();
                if (!text) throw new Error('مفيش كلام في الرد.');
                return text;
            });
        });
    }

    function callOpenRouter(key, model, prompt, signal) {
        return fetch(OPENROUTER_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key, 'X-Title': 'Team Room' },
            body: JSON.stringify({ model: model, messages: [{ role: 'user', content: prompt }] }),
            signal: signal
        }).then(function (r) {
            if (!r.ok) return readError(r).then(function (m) { throw new Error(m); });
            return r.json().then(function (data) {
                var text = ((data.choices || [])[0] || {}).message;
                text = (text && text.content ? text.content : '').trim();
                if (!text) throw new Error((data.error && data.error.message) || 'مفيش كلام في الرد.');
                return text;
            });
        });
    }

    function ticksSvg() {
        return '<svg viewBox="0 0 18 12" width="16" height="11" aria-hidden="true" class="wa-ticks is-read">' +
            '<path d="M1 6.5l3 3L10 3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
            '<path d="M6.5 9.5L12.5 3.5M10 9.5L16 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    }

    function el(tag, cls, text) {
        var node = document.createElement(tag);
        if (cls) node.className = cls;
        if (text != null) node.textContent = text;
        return node;
    }

    function renderThread() {
        thread.innerHTML = '';
        var readyCount = NEEDED.filter(function (p) { return (keys[p] || '').trim(); }).length;

        if (readyCount < NEEDED.length) {
            var sys = el('div', 'wa-system');
            sys.appendChild(el('span', null, 'الغرفة محتاجة ' + NEEDED.length + ' مفاتيح عشان الفريق يرد.'));
            var btn = el('button', 'wa-system-btn', 'افتح الإعدادات');
            btn.type = 'button';
            btn.addEventListener('click', function () { showSettings(); });
            sys.appendChild(btn);
            thread.appendChild(sys);
        }
        if (!messages.length) {
            var empty = el('div', 'wa-system');
            empty.appendChild(el('span', null, 'لسه مفيش كلام. جرّب: @gemini اكتبلي رسالة تهنئة قصيرة لمديري.'));
            thread.appendChild(empty);
        }

        messages.forEach(function (m) {
            var row = el('div', 'wa-row ' + (m.from === 'user' ? 'wa-row-out' : 'wa-row-in'));
            var bubble = el('div', 'wa-bubble ' + (m.from === 'user' ? 'wa-out' : 'wa-in'));

            if (m.from === 'user') {
                var t = el('span', 'wa-text', m.text);
                t.dir = 'auto';
                bubble.appendChild(t);
            } else {
                var agent = agentOf(m.from);
                var av = el('span', 'wa-dot-avatar', labelOf(m.from).slice(0, 1));
                av.style.background = (agent && agent.dot) || '#c0bebf';
                row.appendChild(av);
                var sender = el('span', 'wa-sender', labelOf(m.from));
                sender.style.color = (agent && agent.dot) || '#6b7280';
                bubble.appendChild(sender);
                var body = el('span', 'wa-text' + (m.state === 'error' ? ' is-error' : '') + (m.state === 'pending' ? ' is-pending' : ''), m.text);
                body.dir = m.state === 'error' ? 'rtl' : 'auto';
                bubble.appendChild(body);
            }

            var meta = el('span', 'wa-meta');
            meta.appendChild(document.createTextNode(clock(m.ts)));
            if (m.from === 'user') meta.insertAdjacentHTML('beforeend', ticksSvg());
            bubble.appendChild(meta);

            row.appendChild(bubble);
            thread.appendChild(row);
        });

        thread.scrollTop = thread.scrollHeight;
        updateSend();
    }

    function updateSend() {
        var busy = messages.some(function (m) { return m.state === 'pending'; });
        sendBtn.disabled = !input.value.trim() || busy;
    }

    function renderChips() {
        var chips = $('chips');
        chips.innerHTML = '';
        AGENTS.forEach(function (agent) {
            var b = el('button', 'wa-chip');
            b.type = 'button';
            b.disabled = !agent.live;
            var dot = el('span', 'wa-chip-dot');
            dot.style.background = agent.dot;
            b.appendChild(dot);
            var name = el('span', null, '@' + agent.key);
            name.dir = 'ltr';
            b.appendChild(name);
            b.addEventListener('click', function () { insertMention(agent.key); });
            chips.appendChild(b);
        });
        var all = el('button', 'wa-chip wa-chip-all');
        all.type = 'button';
        var allName = el('span', null, '@all');
        allName.dir = 'ltr';
        all.appendChild(allName);
        all.addEventListener('click', function () { insertMention('all'); });
        chips.appendChild(all);
    }

    function insertMention(key) {
        var token = '@' + key + ' ';
        input.value = input.value.trim() ? input.value.replace(/\s+$/, '') + ' ' + token : token;
        hint.hidden = true;
        updateSend();
        input.focus();
    }

    function ask(agent, history) {
        var pendingId = 'p-' + agent.key + '-' + newId();
        if (!agent.live || !agent.provider) {
            messages.push({ id: newId(), from: agent.key, text: agent.label + ' لسه مش شغال هنا. محتاج رصيد مدفوع في حسابه قبل ما يرد.', state: 'error', ts: Date.now() });
            saveThread(); renderThread();
            return Promise.resolve();
        }
        var key = (keys[agent.provider] || '').trim();
        if (!key) {
            var where = agent.provider === 'openrouter' ? 'OpenRouter' : agent.label;
            messages.push({ id: newId(), from: agent.key, text: 'محتاج مفتاح ' + where + ' الأول. افتح الإعدادات وحطه، وبعدها ابعت تاني.', state: 'error', ts: Date.now() });
            saveThread(); renderThread();
            return Promise.resolve();
        }
        messages.push({ id: pendingId, from: agent.key, text: 'بيكتب…', state: 'pending', ts: Date.now() });
        renderThread();

        var controller = new AbortController();
        var timer = setTimeout(function () { controller.abort(); }, 60000);
        var prompt = buildPrompt(agent.label, history);
        var call;
        if (agent.provider === 'gemini') call = callGemini(key, prompt, controller.signal);
        else if (agent.provider === 'groq') call = callGroq(key, prompt, controller.signal);
        else call = callOpenRouter(key, agent.model, prompt, controller.signal);

        return call.then(function (reply) {
            patch(pendingId, { text: reply, state: 'ok', ts: Date.now() });
        }).catch(function (error) {
            var raw = (error && error.message) || '';
            var aborted = error && error.name === 'AbortError';
            var text = aborted
                ? agent.label + ' خد وقت طويل وما ردّش. جرّب تاني.'
                : error instanceof TypeError
                    ? 'مش قادر أوصل لـ ' + agent.label + ' من الصفحة دي. اتأكد من النت وجرّب تاني.'
                    : raw.indexOf('429') === 0
                        ? agent.label + ' واقف عند حد الطلبات المسموح. ' + (agent.provider === 'openrouter' ? 'الحد المجاني على OpenRouter حوالي ٥٠ رسالة في اليوم. ' : '') + 'استنى شوية وجرّب تاني.'
                        : (raw.indexOf('503') === 0 || raw.indexOf('502') === 0)
                            ? agent.label + ' مزحوم دلوقتي. جرّب تاني بعد شوية.'
                            : raw.indexOf('401') === 0
                                ? 'مفتاح ' + (agent.provider === 'openrouter' ? 'OpenRouter' : agent.label) + ' مش مقبول. راجع المفتاح في الإعدادات.'
                                : agent.label + ' ما ردّش: ' + raw;
            patch(pendingId, { text: text, state: 'error', ts: Date.now() });
        }).then(function () {
            clearTimeout(timer);
            saveThread();
            renderThread();
        });
    }

    function patch(id, changes) {
        messages = messages.map(function (m) {
            if (m.id !== id) return m;
            var next = {};
            Object.keys(m).forEach(function (k) { next[k] = m[k]; });
            Object.keys(changes).forEach(function (k) { next[k] = changes[k]; });
            return next;
        });
    }

    function send() {
        var text = input.value.trim();
        if (!text) return;
        if (messages.some(function (m) { return m.state === 'pending'; })) return;
        var targets = parseTargets(text);
        if (!targets.length) {
            hint.hidden = false;
            input.focus();
            return;
        }
        hint.hidden = true;
        var userMessage = { id: newId(), from: 'user', text: text, state: 'ok', ts: Date.now() };
        messages.push(userMessage);
        input.value = '';
        input.style.height = 'auto';
        var history = messages.slice();
        saveThread();
        renderThread();
        targets.forEach(function (key) {
            var agent = agentOf(key);
            if (agent) ask(agent, history);
        });
    }

    function showSettings() {
        menu.hidden = true;
        chatScreen.hidden = true;
        chatHead.hidden = true;
        setHead.hidden = false;
        setScreen.hidden = false;
        $('kGemini').value = keys.gemini || '';
        $('kGroq').value = keys.groq || '';
        $('kOpen').value = keys.openrouter || '';
        updateKeyState();
    }
    function showChat() {
        setScreen.hidden = true;
        setHead.hidden = true;
        chatScreen.hidden = false;
        chatHead.hidden = false;
        renderThread();
    }

    function updateKeyState() {
        var readyCount = NEEDED.filter(function (p) { return (keys[p] || '').trim(); }).length;
        keyState.textContent = storageOk
            ? (readyCount === NEEDED.length
                ? 'المفاتيح التلاتة متسجلة على التليفون.'
                : readyCount + ' من ' + NEEDED.length + ' مفاتيح متسجلة على التليفون.')
            : 'المتصفح مش بيسمح بالحفظ، فالمفاتيح هتفضل شغالة لحد ما تقفل الصفحة.';
    }

    function bindKeys() {
        $('kGemini').addEventListener('input', function (e) { keys.gemini = e.target.value; writeStore(KEYS_STORE, keys); updateKeyState(); });
        $('kGroq').addEventListener('input', function (e) { keys.groq = e.target.value; writeStore(KEYS_STORE, keys); updateKeyState(); });
        $('kOpen').addEventListener('input', function (e) { keys.openrouter = e.target.value; writeStore(KEYS_STORE, keys); updateKeyState(); });
    }

    function boot() {
        var storedKeys = readStore(KEYS_STORE, null);
        if (storedKeys && typeof storedKeys === 'object') {
            keys.gemini = storedKeys.gemini || '';
            keys.groq = storedKeys.groq || '';
            keys.openrouter = storedKeys.openrouter || '';
        }
        var storedThread = readStore(THREAD_STORE, []);
        if (Array.isArray(storedThread)) messages = trimThread(storedThread);

        renderChips();
        bindKeys();
        renderThread();

        $('openInfo').addEventListener('click', showSettings);
        $('openInfo2').addEventListener('click', showSettings);
        $('menuSettings').addEventListener('click', showSettings);
        $('menuClear').addEventListener('click', function () {
            messages = [];
            saveThread();
            menu.hidden = true;
            renderThread();
        });
        $('menuBtn').addEventListener('click', function () {
            menu.hidden = !menu.hidden;
            $('menuBtn').setAttribute('aria-expanded', String(!menu.hidden));
        });
        $('backBtn').addEventListener('click', showChat);
        $('atBtn').addEventListener('click', function () {
            input.value = input.value.trim() ? input.value.replace(/\s+$/, '') + ' @' : '@';
            hint.hidden = true;
            updateSend();
            input.focus();
        });
        sendBtn.addEventListener('click', send);
        input.addEventListener('input', function () {
            updateSend();
            input.style.height = 'auto';
            input.style.height = Math.min(input.scrollHeight, 120) + 'px';
        });
        input.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
            }
        });
        document.addEventListener('click', function (e) {
            if (!menu.hidden && !menu.contains(e.target) && e.target !== $('menuBtn')) {
                menu.hidden = true;
                $('menuBtn').setAttribute('aria-expanded', 'false');
            }
        });

        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('sw.js').catch(function () {});
        }
    }

    boot();
})();
