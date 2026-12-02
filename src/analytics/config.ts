// Firebase web config for the analytics project. These values are public by
// design (they identify the project, they don't grant access); what protects
// the data is firestore.rules. Copy them from Firebase console → Project
// settings → Your apps → Web app. Until projectId is filled in, tracking is
// off and /analytics shows a setup notice.
export const firebaseConfig = {
    apiKey: "",
    authDomain: "",
    projectId: "",
    appId: "",
};

// The only account the dashboard will show data to. firestore.rules enforces
// the same address server-side; keep the two in sync.
export const OWNER_EMAIL = "sharonjkwong@gmail.com";

// Only visits on the live site are recorded, so local dev and previews don't
// pollute the numbers.
export const TRACKED_HOSTS = ["sharonkwong.com", "www.sharonkwong.com"];

// Set in a browser's localStorage when the owner signs in to /analytics, so
// the owner's own visits don't count.
export const OPT_OUT_KEY = "sk-analytics-optout";

export const isConfigured = firebaseConfig.projectId !== "";
