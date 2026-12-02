// Page-view and click tracking for the public pages. Each event becomes one
// document in the Firestore `events` collection, written through the REST API
// so the public bundles don't carry the Firebase SDK (only the private
// /analytics dashboard loads it). firestore.rules lets anyone create a
// well-formed event and only the owner read them.
//
// What gets recorded:
//   pageview  path, referrer host (or ?utm_source), mobile/desktop, and an
//             anonymous visitor id kept in localStorage (`first` marks the
//             visit that created it, which is how all-time uniques are counted)
//   click     any link, plus any element carrying data-track="<label>"
import { firebaseConfig, isConfigured, OPT_OUT_KEY, TRACKED_HOSTS } from "./config";

type Fields = Record<string, string | number | boolean>;

const VISITOR_KEY = "sk-analytics-vid";
// Clicks on data-track buttons are batched: a burst of clicks on the same
// button becomes one document with a count `n`, so mashing "spawn more mos"
// doesn't write (and later cost a read for) a document per click.
const CLICK_BATCH_MS = 2000;
const MAX_CLICK_COUNT = 100; // firestore.rules caps n at this value

function encode(fields: Fields) {
    const out: Record<string, object> = {};
    for (const [key, value] of Object.entries(fields)) {
        out[key] =
            typeof value === "string" ? { stringValue: value }
            : typeof value === "boolean" ? { booleanValue: value }
            : { integerValue: String(value) };
    }
    return out;
}

// One commit writes every event in `events`. `ts` is stamped by the server
// (the rules require ts == request.time) so a visitor's clock can't skew it.
export function commitRequest(events: Fields[]) {
    const db = `projects/${firebaseConfig.projectId}/databases/(default)/documents`;
    return {
        url: `https://firestore.googleapis.com/v1/${db}:commit?key=${firebaseConfig.apiKey}`,
        body: JSON.stringify({
            writes: events.map((fields) => ({
                update: { name: `${db}/events/${crypto.randomUUID()}`, fields: encode(fields) },
                updateTransforms: [{ fieldPath: "ts", setToServerValue: "REQUEST_TIME" }],
                currentDocument: { exists: false },
            })),
        }),
    };
}

function send(events: Fields[], keepalive: boolean) {
    const { url, body } = commitRequest(events);
    const init: RequestInit = { method: "POST", headers: { "Content-Type": "application/json" }, body };
    // keepalive lets a click on a same-tab link finish sending after the page
    // unloads. Browsers that refuse keepalive on a request needing a CORS
    // preflight reject it outright, so retry once without it.
    fetch(url, { ...init, keepalive }).catch(() => {
        if (keepalive) fetch(url, init).catch(() => {});
    });
}

function readStorage(key: string) {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

function visitor() {
    const saved = readStorage(VISITOR_KEY);
    if (saved) return { vid: saved, first: false };
    const vid = crypto.randomUUID();
    try {
        localStorage.setItem(VISITOR_KEY, vid);
    } catch {
        // Storage blocked: this browser reads as a new visitor on every page.
    }
    return { vid, first: true };
}

// Where the visit came from: ?utm_source=… when a shared link carries one,
// else the referring site's host ("" for direct visits).
function source() {
    let ref = new URLSearchParams(location.search).get("utm_source") ?? "";
    if (!ref && document.referrer) {
        try {
            ref = new URL(document.referrer).hostname;
        } catch {
            // Unparseable referrer: treat as direct.
        }
    }
    return ref.slice(0, 255);
}

function shouldTrack() {
    return (
        isConfigured &&
        TRACKED_HOSTS.includes(location.hostname) &&
        readStorage(OPT_OUT_KEY) !== "1" &&
        !navigator.webdriver &&
        !/bot|crawl|spider|headless|lighthouse/i.test(navigator.userAgent)
    );
}

export function startAnalytics() {
    if (!shouldTrack()) return;

    const { vid, first } = visitor();
    const path = location.pathname.replace(/index\.html$/, "").slice(0, 200);

    send(
        [{
            type: "pageview",
            path,
            vid,
            first,
            ref: source(),
            device: matchMedia("(max-width: 767px)").matches ? "mobile" : "desktop",
        }],
        false,
    );

    const pending = new Map<string, Fields>();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const flush = (keepalive: boolean) => {
        clearTimeout(timer);
        if (pending.size === 0) return;
        send([...pending.values()], keepalive);
        pending.clear();
    };

    document.addEventListener(
        "click",
        (e) => {
            const el = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-track], a[href]") : null;
            if (!el) return;

            const isLink = el instanceof HTMLAnchorElement && !el.dataset.track;
            const href = isLink ? el.href : "";
            // Generated downloads (blob:) and script links aren't navigation.
            if (isLink && !/^(https?|mailto|tel):/.test(href)) return;

            const label = (el.dataset.track || el.getAttribute("aria-label") || el.textContent?.trim() || href).slice(0, 100);
            const key = `${label}\n${href}`;
            const n = Number(pending.get(key)?.n ?? 0) + 1;
            pending.set(key, { type: "click", path, vid, label, href: href.slice(0, 300), n });

            if (isLink || n >= MAX_CLICK_COUNT) {
                flush(isLink);
            } else {
                clearTimeout(timer);
                timer = setTimeout(() => flush(false), CLICK_BATCH_MS);
            }
        },
        { capture: true },
    );

    // Send any batched clicks before the tab is hidden or closed.
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") flush(true);
    });
    window.addEventListener("pagehide", () => flush(true));
}
