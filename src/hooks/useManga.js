import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCatalog, searchManga, getTitle, getChapters, getChapterPages } from '../lib/api/mangalib.js';
import { MANGA_ENABLED } from '../lib/config.js';
import { MANGA_STATUSES } from '../lib/mangaStatuses.js';
import { supabase } from '../lib/api/supabase.js';

const FEED_ORDER = { updated: 'last_chapter_at', popular: 'views', new: 'created_at' };
const READ_DONE = 90;                           // percent at which a chapter counts as read
const READER_WINDOW = 5;                        // max chapter sections kept in the reader DOM

const readJSON = (key, fallback) => {
    try { const v = JSON.parse(localStorage.getItem(key) || ''); return v ?? fallback; } catch { return fallback; }
};
const writeJSON = (key, val) => { try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* quota */ } };

// Only entering a title or the reader creates a history entry. Moving through
// adjacent chapters and retrying an existing page update the current entry.
function setMangaHash(path, view) {
    const url = path ? '#' + path : location.pathname + location.search;
    try {
        if (view && location.hash !== url) history.pushState({ hadesManga: view }, '', url);
        else history.replaceState(history.state, '', url);
    } catch { /* Navigation still works when history is unavailable. */ }
}

/**
 * Manga state (MangaLib). Catalog/search/title/chapters/pages/comments come from the
 * API client; per-chapter read progress (%), total reading time, the status library
 * (Читаю/Хочу/Прочитано/Любимое/Брошено) and last-read position live in localStorage.
 */
export default function useManga(showToast, profile) {
    const userId = profile?.id;
    const PROGRESS_KEY = `hades_manga_progress_${userId}`;
    const READ_KEY = `hades_manga_read_${userId}`;
    const LIBRARY_KEY = `hades_manga_library_${userId}`;
    const SECONDS_KEY = `hades_manga_seconds_${userId}`;
    const tg = window.Telegram?.WebApp;
    const syncedRef = useRef('');

    // Browse feed
    const [mangaFeed, setMangaFeed] = useState([]);
    const [mangaFeedTab, setMangaFeedTab] = useState('updated');
    const [mangaFeedLoading, setMangaFeedLoading] = useState(false);
    const feedCache = useRef({});
    const feedSeq = useRef(0);
    const [mangaFeedError, setMangaFeedError] = useState(false);

    // Search
    const [mangaQuery, setMangaQuery] = useState('');
    const [mangaResults, setMangaResults] = useState([]);
    const [mangaSearching, setMangaSearching] = useState(false);
    const [mangaSearchError, setMangaSearchError] = useState(false);

    // Opened title and chapters
    const titleSeq = useRef(0);
    const restoreRef = useRef(null);
    const [mangaTitle, setMangaTitle] = useState(null);
    const [mangaChapters, setMangaChapters] = useState([]);
    const [mangaTitleLoading, setMangaTitleLoading] = useState(false);
    const [mangaTitleError, setMangaTitleError] = useState(false);

    // Reader (seamless scroll: next chapters are appended as sections while the user reads)
    const [mangaReaderOpen, setMangaReaderOpen] = useState(false);
    const [mangaResumeAt, setMangaResumeAt] = useState(null); // % to scroll to when a session opens
    const [mangaCurrentChapter, setMangaCurrentChapter] = useState(null); // chapter currently in view
    const [mangaSections, setMangaSections] = useState([]);              // [{ chapter, pages, error }] in reading order
    const [mangaReaderLoading, setMangaReaderLoading] = useState(false); // first chapter of a session
    const [mangaReaderError, setMangaReaderError] = useState(null);      // first chapter of a session
    const [mangaNextLoading, setMangaNextLoading] = useState(false);     // appending the next chapter
    const [mangaNextError, setMangaNextError] = useState(false);         // append failed; wait for manual retry
    const [mangaReaderSession, setMangaReaderSession] = useState(0);     // bumps on explicit open -> reader resets scroll
    const readerSeqRef = useRef(0);   // invalidates in-flight loads on reopen/close
    const nextBusyRef = useRef(false);
    const sectionsRef = useRef([]);
    useEffect(() => { sectionsRef.current = mangaSections; }, [mangaSections]);

    // Persisted progress / library / stats
    const [mangaProgress, setMangaProgress] = useState(() => readJSON(PROGRESS_KEY, {}));
    const [mangaRead, setMangaRead] = useState(() => readJSON(READ_KEY, {}));
    // A removal needs a timestamp too. Otherwise stale device/server copies
    // restore the old status as soon as the library is merged again.
    const [libraryRows, setMangaLibrary] = useState(() => readJSON(LIBRARY_KEY, {}));
    const { mangaLibrary, removed } = useMemo(() => {
        const mangaLibrary = {}, removed = {};
        for (const [dir, row] of Object.entries(libraryRows)) {
            if (row?.status) mangaLibrary[dir] = row;
            else if (row?.ts) removed[dir] = row.ts;
        }
        return { mangaLibrary, removed };
    }, [libraryRows]);
    const [mangaSeconds, setMangaSeconds] = useState(() => readJSON(SECONDS_KEY, 0));

    const loadMangaFeed = useCallback(async (tab = 'updated') => {
        const seq = ++feedSeq.current;
        setMangaFeedTab(tab);
        setMangaFeedError(false);
        if (feedCache.current[tab]) {
            setMangaFeed(feedCache.current[tab]);
            setMangaFeedLoading(false);
            return;
        }
        setMangaFeed([]);
        setMangaFeedLoading(true);
        try {
            const list = await getCatalog({ ordering: FEED_ORDER[tab] || FEED_ORDER.updated });
            if (seq !== feedSeq.current) return;
            feedCache.current[tab] = list;
            setMangaFeed(list);
        } catch {
            if (seq === feedSeq.current) setMangaFeedError(true);
        } finally {
            if (seq === feedSeq.current) setMangaFeedLoading(false);
        }
    }, []);

    useEffect(() => {
        const term = mangaQuery.trim();
        setMangaResults([]);
        setMangaSearchError(false);
        setMangaSearching(!!term);
        if (!term) return;
        let cancelled = false;
        const t = setTimeout(async () => {
            try {
                const list = await searchManga(term);
                if (!cancelled) setMangaResults(list);
            } catch {
                if (!cancelled) setMangaSearchError(true);
            }
            if (!cancelled) setMangaSearching(false);
        }, 350);
        return () => { cancelled = true; clearTimeout(t); };
    }, [mangaQuery]);

    const openManga = useCallback(async (item, { restore = false } = {}) => {
        if (!item?.dir) return;
        const seq = ++titleSeq.current;
        setMangaTitle(item);
        setMangaChapters([]);
        setMangaTitleError(false);
        setMangaTitleLoading(true);
        if (!restore && restoreRef.current?.dir !== item.dir) setMangaHash(`manga/${item.dir}`, 'title');
        tg?.HapticFeedback?.impactOccurred?.('light');
        const [title, chapters] = await Promise.allSettled([getTitle(item.dir), getChapters(item.dir)]);
        if (seq !== titleSeq.current) return;
        const resolved = title.value || item;
        setMangaTitle(resolved);
        if (chapters.status === 'fulfilled') setMangaChapters(chapters.value);
        else setMangaTitleError(true);
        setMangaTitleLoading(false);
    }, [tg]);

    const closeManga = useCallback(({ restore = false } = {}) => {
        if (!restore && history.state?.hadesManga === 'title') {
            history.back();
            return;
        }
        titleSeq.current++;
        restoreRef.current = null;
        setMangaTitle(null);
        setMangaChapters([]);
        setMangaTitleLoading(false);
        if (!restore) setMangaHash(null);
    }, []);

    // --- Reading progress (per chapter %) ---
    const markChapterProgress = useCallback((dir, chapterId, percent) => {
        if (!dir || !chapterId) return;
        setMangaRead((prev) => {
            const cur = prev[dir]?.[chapterId] || 0;
            const p = Math.min(100, Math.max(cur, Math.round(percent))); // monotonic
            if (p === cur) return prev;
            const next = { ...prev, [dir]: { ...(prev[dir] || {}), [chapterId]: p } };
            writeJSON(READ_KEY, next);
            return next;
        });
    }, [READ_KEY]);

    const addReadingTime = useCallback((seconds) => {
        if (!seconds || seconds <= 0) return;
        setMangaSeconds((prev) => { const next = prev + Math.round(seconds); writeJSON(SECONDS_KEY, next); return next; });
    }, [SECONDS_KEY]);

    // Exact resume position: a NON-monotonic "last viewed spot" on the continue
    // pointer. markChapterProgress is a monotonic max (right for "прочитано"),
    // wrong for "вернуться где остановился" when the user scrolled back up.
    const markReadingPosition = useCallback((dir, chapterId, percent) => {
        if (!dir || !chapterId) return;
        setMangaProgress((prev) => {
            const cur = prev[dir];
            if (!cur || cur.chapterId !== chapterId) return prev;
            const p = Math.max(0, Math.min(100, Math.round(percent)));
            if (cur.pct === p) return prev;
            const next = { ...prev, [dir]: { ...cur, pct: p, ts: Date.now() } };
            writeJSON(PROGRESS_KEY, next);
            return next;
        });
    }, [PROGRESS_KEY]);

    // --- Library statuses ---
    const getMangaStatus = useCallback((dir) => mangaLibrary[dir]?.status || null, [mangaLibrary]);

    const setMangaStatus = useCallback((item, status) => {
        if (!item?.dir) return;
        const remove = !status || getMangaStatus(item.dir) === status;
        const row = remove ? { ts: Date.now() } : {
            status, dir: item.dir, title: item.title, cover: item.cover, type: item.type, rating: item.rating, ts: Date.now(),
        };
        setMangaLibrary(prev => {
            const next = { ...prev, [item.dir]: row };
            writeJSON(LIBRARY_KEY, next);
            return next;
        });
        showToast?.(remove ? 'Убрано из библиотеки' : MANGA_STATUSES.find(s => s.id === status)?.label || 'Сохранено');
        tg?.HapticFeedback?.impactOccurred?.('light');
    }, [LIBRARY_KEY, getMangaStatus, showToast, tg]);

    // Bookkeeping shared by "chapter opened" and "chapter scrolled into view":
    // continue-reading pointer, auto-add to "Читаю", initial 1% progress.
    const recordChapterOpened = useCallback((title, chapter) => {
        const dir = title?.dir;
        if (!dir || !chapter) return;
        setMangaProgress((prev) => {
            // keep the in-chapter position when re-pointing at the same chapter
            const pct = prev[dir]?.chapterId === chapter.id ? prev[dir].pct : undefined;
            const next = { ...prev, [dir]: { dir, chapterId: chapter.id, tome: chapter.tome, chapter: chapter.chapter, title: title.title, cover: title.cover, ts: Date.now(), ...(pct != null ? { pct } : {}) } };
            writeJSON(PROGRESS_KEY, next);
            return next;
        });
        setMangaLibrary((prev) => {
            if (prev[dir]?.status) return prev;
            const next = { ...prev, [dir]: { status: 'reading', dir, title: title.title, cover: title.cover, type: title.type, rating: title.rating, ts: Date.now() } };
            writeJSON(LIBRARY_KEY, next);
            return next;
        });
        markChapterProgress(dir, chapter.id, 1);
    }, [markChapterProgress, PROGRESS_KEY, LIBRARY_KEY]);

    const openChapter = useCallback(async (chapter, { restore = false } = {}) => {
        if (!chapter) return;
        const seq = ++readerSeqRef.current;
        nextBusyRef.current = false;
        setMangaReaderOpen(true);
        setMangaReaderLoading(true);
        setMangaReaderError(null);
        setMangaSections([]);
        setMangaNextLoading(false);
        setMangaNextError(false);
        setMangaCurrentChapter(chapter);
        setMangaReaderSession(seq);
        tg?.HapticFeedback?.impactOccurred?.('light');
        const title = mangaTitle;
        // Resume where the user stopped: exact pointer position for this chapter,
        // else the saved read % (furthest point). Only mid-chapter values count.
        {
            const dir = title?.dir;
            const pointer = dir ? mangaProgress[dir] : null;
            const pos = (pointer && pointer.chapterId === chapter.id && typeof pointer.pct === 'number')
                ? pointer.pct
                : (dir ? mangaRead[dir]?.[chapter.id] : null);
            setMangaResumeAt(pos != null && pos >= 2 && pos <= 97 ? pos : null);
            if (dir && !restore) setMangaHash(`manga/${dir}/${chapter.volume}/${chapter.number}`, !mangaReaderOpen && 'reader');
        }
        try {
            const { pages, paid } = await getChapterPages(title?.dir, chapter.volume, chapter.number);
            if (seq !== readerSeqRef.current) return;
            if (paid) { setMangaReaderError('paid'); }
            else if (!pages.length) { setMangaReaderError('empty'); }
            else {
                setMangaSections([{ chapter, pages, error: null }]);
                recordChapterOpened(title, chapter);
            }
        } catch (e) {
            console.warn('Manga pages error:', e.message);
            if (seq === readerSeqRef.current) setMangaReaderError('error');
        }
        if (seq === readerSeqRef.current) setMangaReaderLoading(false);
    }, [mangaTitle, mangaProgress, mangaRead, mangaReaderOpen, tg, recordChapterOpened]);

    // Seamless scroll: append the next chapter (reading order) below the last loaded section.
    // Paid/empty chapters become inline note-sections so the flow can continue past them;
    // network failures stop auto-append until the user retries.
    const loadNextChapter = useCallback(async () => {
        if (nextBusyRef.current) return;
        const last = sectionsRef.current[sectionsRef.current.length - 1];
        if (!last) return;
        const i = mangaChapters.findIndex((c) => c.id === last.chapter.id);
        if (i <= 0) return; // chapters are newest-first: i-1 is the next chapter to read
        const next = mangaChapters[i - 1];
        const seq = readerSeqRef.current;
        nextBusyRef.current = true;
        setMangaNextLoading(true);
        setMangaNextError(false);
        try {
            const { pages, paid } = await getChapterPages(mangaTitle?.dir, next.volume, next.number);
            if (seq !== readerSeqRef.current) return;
            const error = paid ? 'paid' : (!pages.length ? 'empty' : null);
            setMangaSections((prev) => {
                if (prev.some((s) => s.chapter.id === next.id)) return prev;
                const appended = [...prev, { chapter: next, pages: error ? [] : pages, error }];
                // Keep the DOM light on long sessions: only the last READER_WINDOW
                // chapters stay mounted; the reader compensates scrollTop for the
                // height of sections dropped from the head.
                return appended.length > READER_WINDOW ? appended.slice(appended.length - READER_WINDOW) : appended;
            });
        } catch (e) {
            console.warn('Manga next chapter error:', e.message);
            if (seq === readerSeqRef.current) setMangaNextError(true);
        }
        if (seq === readerSeqRef.current) { setMangaNextLoading(false); nextBusyRef.current = false; }
    }, [mangaChapters, mangaTitle]);

    // Called by the reader when the user scrolls across a chapter boundary.
    const noteChapterInView = useCallback((chapter) => {
        if (!chapter) return;
        setMangaCurrentChapter((prev) => (prev?.id === chapter.id ? prev : chapter));
        recordChapterOpened(mangaTitle, chapter);
        if (mangaTitle?.dir) setMangaHash(`manga/${mangaTitle.dir}/${chapter.volume}/${chapter.number}`);
    }, [mangaTitle, recordChapterOpened]);

    const closeReader = useCallback(({ restore = false } = {}) => {
        if (!restore && history.state?.hadesManga === 'reader') {
            history.back();
            return;
        }
        readerSeqRef.current++;
        nextBusyRef.current = false;
        setMangaReaderOpen(false);
        setMangaSections([]);
        setMangaCurrentChapter(null);
        setMangaNextLoading(false);
        setMangaNextError(false);
        if (!restore) setMangaHash(mangaTitle?.dir ? `manga/${mangaTitle.dir}` : null);
    }, [mangaTitle]);

    // Restore immediately when possible. Otherwise wait for this title's chapters.
    const restoreManga = useCallback(() => {
        const [kind, dir, volume, number] = location.hash.slice(1).split('/');
        const restoring = { restore: true };
        restoreRef.current = null;
        if (mangaReaderOpen) closeReader(restoring);
        if (kind !== 'manga' || !dir) {
            if (mangaTitle) closeManga(restoring);
            return;
        }
        const sameTitle = mangaTitle?.dir === dir;
        if (volume && number) {
            const chapter = sameTitle && mangaChapters.find(c => String(c.volume) === volume && String(c.number) === number);
            if (chapter) openChapter(chapter, restoring);
            else restoreRef.current = { dir, volume, number };
        }
        if (!sameTitle || restoreRef.current) openManga({ dir }, restoring);
    }, [mangaReaderOpen, closeReader, mangaTitle, closeManga, mangaChapters, openChapter, openManga]);
    useEffect(() => {
        const r = restoreRef.current;
        if (!r || mangaTitle?.dir !== r.dir || mangaTitleLoading || mangaTitleError) return;
        restoreRef.current = null;
        const ch = mangaChapters.find((c) => String(c.volume) === r.volume && String(c.number) === r.number);
        if (ch) openChapter(ch, { restore: true });
        else {
            if (history.state?.hadesManga === 'reader') history.back();
            else setMangaHash(`manga/${r.dir}`);
            showToast?.('Глава недоступна. Открыт список глав.');
        }
    }, [mangaTitle, mangaChapters, mangaTitleLoading, mangaTitleError, openChapter, showToast]);

    // Chapters are newest-first. Adjacent navigation: -1 = newer, +1 = older.
    const goAdjacentChapter = useCallback((dir) => {
        if (!mangaCurrentChapter || !mangaChapters.length) return;
        const i = mangaChapters.findIndex((c) => c.id === mangaCurrentChapter.id);
        if (i < 0) return;
        const target = mangaChapters[dir === 'next' ? i - 1 : i + 1];
        if (target) openChapter(target);
        else showToast?.(dir === 'next' ? 'Это последняя глава' : 'Это первая глава');
    }, [mangaCurrentChapter, mangaChapters, openChapter, showToast]);

    // --- Derived stats ---
    const mangaChaptersRead = useMemo(() => {
        let n = 0;
        for (const dir in mangaRead) for (const ch in mangaRead[dir]) if (mangaRead[dir][ch] >= READ_DONE) n++;
        return n;
    }, [mangaRead]);

    const mangaReadMinutes = useMemo(() => Math.round(mangaSeconds / 60), [mangaSeconds]);

    // --- Cross-device sync of the whole manga state (profiles.manga_state) ---
    // Hydrate once per login: merge remote into local (per-chapter max %, newest
    // pointer/library entry by ts, max seconds), then keep pushing local state
    // debounced. Pushing is gated on hydration so a fresh device can't blow away
    // the server copy with its empty localStorage.
    const lastHydrateRef = useRef(0);
    const pushedStateRef = useRef('');
    const initialState = profile?.manga_state;
    const initialReading = profile?.manga_reading;
    const [hydratedId, setHydratedId] = useState(null);

    useEffect(() => {
        if (!userId) {
            setHydratedId(null);
            return;
        }
        let cancelled = false;
        syncedRef.current = JSON.stringify(initialReading || []);
        const merge = (remote) => {
            // Do not write unchanged progress back on every page load.
            pushedStateRef.current = JSON.stringify({
                read: remote?.read || {}, progress: remote?.progress || {},
                library: remote?.library || {}, removed: remote?.removed || {}, seconds: remote?.seconds || 0,
            });
            if (remote) {
                setMangaRead((local) => {
                    const next = { ...local };
                    for (const dir in (remote.read || {})) {
                        next[dir] = { ...(next[dir] || {}) };
                        for (const ch in remote.read[dir]) next[dir][ch] = Math.max(next[dir][ch] || 0, remote.read[dir][ch] || 0);
                    }
                    writeJSON(READ_KEY, next);
                    return next;
                });
                setMangaProgress((local) => {
                    const next = { ...local };
                    for (const dir in (remote.progress || {})) {
                        const r = remote.progress[dir];
                        if (r && (!next[dir] || (r.ts || 0) > (next[dir].ts || 0))) next[dir] = r;
                    }
                    writeJSON(PROGRESS_KEY, next);
                    return next;
                });
                setMangaLibrary((local) => {
                    const next = { ...local };
                    for (const dir in (remote.library || {})) {
                        const r = remote.library[dir];
                        if (r && (!next[dir] || (r.ts || 0) > (next[dir].ts || 0))) next[dir] = r;
                    }
                    for (const [dir, ts] of Object.entries(remote.removed || {})) {
                        if (ts >= (next[dir]?.ts || 0)) next[dir] = { ts };
                    }
                    writeJSON(LIBRARY_KEY, next);
                    return next;
                });
                setMangaSeconds((local) => {
                    const next = Math.max(local, remote.seconds || 0);
                    writeJSON(SECONDS_KEY, next);
                    return next;
                });
            }
            setHydratedId(userId);
        };
        // The verified profile already includes manga_state on first load.
        merge(initialState);
        lastHydrateRef.current = Date.now();
        const onVis = async () => {
            if (document.visibilityState !== 'visible' || Date.now() - lastHydrateRef.current <= 300000) return;
            lastHydrateRef.current = Date.now();
            try {
                const { data } = await supabase.from('profiles').select('manga_state').eq('id', userId).single();
                if (!cancelled && data) merge(data.manga_state);
            } catch (e) { console.warn('Manga refresh failed:', e.message); }
        };
        document.addEventListener('visibilitychange', onVis);
        return () => { cancelled = true; document.removeEventListener('visibilitychange', onVis); };
    }, [userId, initialState, initialReading, LIBRARY_KEY, PROGRESS_KEY, READ_KEY, SECONDS_KEY]);

    // Update private progress and the compact list visible to friends together.
    // A transient failure gets one retry. A new local edit supersedes that retry.
    useEffect(() => {
        if (!userId || hydratedId !== userId) return;
        const snapshot = { read: mangaRead, progress: mangaProgress, library: mangaLibrary, removed, seconds: mangaSeconds };
        const reading = Object.values(mangaLibrary)
            .map(e => ({ dir: e.dir, title: e.title, cover: e.cover, status: e.status, type: e.type, rating: e.rating, chapter: mangaProgress[e.dir]?.chapter ?? null, ts: e.ts }))
            .sort((a, b) => (b.ts || 0) - (a.ts || 0))
            .slice(0, 60);
        const stateJson = JSON.stringify(snapshot);
        const readingJson = JSON.stringify(reading);
        if (stateJson === pushedStateRef.current && readingJson === syncedRef.current) return;
        let cancelled = false;
        const sync = async (retry = true) => {
            const patch = {};
            if (stateJson !== pushedStateRef.current) patch.manga_state = { v: 1, ts: Date.now(), ...snapshot };
            if (readingJson !== syncedRef.current) patch.manga_reading = reading;
            if (!Object.keys(patch).length) return;
            const { data, error } = await supabase.from('profiles').update(patch)
                .eq('id', userId).select('id').single();
            if (cancelled) return;
            if (!error && data?.id === userId) {
                pushedStateRef.current = stateJson;
                syncedRef.current = readingJson;
            } else if (retry) timer = setTimeout(() => sync(false), 2000);
            else showToast?.('Не удалось синхронизировать мангу');
        };
        let timer = setTimeout(sync, 950);
        return () => { cancelled = true; clearTimeout(timer); };
    }, [mangaRead, mangaProgress, mangaLibrary, removed, mangaSeconds, hydratedId, userId, showToast]);

    const mangaLibraryByStatus = useMemo(() => {
        const map = {};
        MANGA_STATUSES.forEach((s) => { map[s.id] = []; });
        Object.values(mangaLibrary).sort((a, b) => (b.ts || 0) - (a.ts || 0)).forEach((e) => {
            if (map[e.status]) map[e.status].push(e);
        });
        return map;
    }, [mangaLibrary]);

    return {
        mangaEnabled: MANGA_ENABLED,
        mangaFeed, mangaFeedTab, mangaFeedLoading, loadMangaFeed,
        mangaQuery, setMangaQuery, mangaResults, mangaSearching,
        mangaTitle, mangaChapters, mangaTitleLoading, openManga, closeManga,
        mangaTitleError, mangaFeedError, mangaSearchError,
        mangaReaderOpen, mangaCurrentChapter, mangaSections, mangaReaderLoading, mangaReaderError,
        mangaNextLoading, mangaNextError, mangaReaderSession, mangaResumeAt,
        openChapter, closeReader, goAdjacentChapter, loadNextChapter, noteChapterInView, restoreManga,
        mangaProgress, mangaRead, markChapterProgress, markReadingPosition, addReadingTime,
        mangaLibrary, getMangaStatus, setMangaStatus, mangaLibraryByStatus,
        mangaChaptersRead, mangaReadMinutes, mangaSeconds,
    };
}
