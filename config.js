// Supabase connection details: Project Settings > API in the Supabase dashboard.
//
// These are meant to be public. The anon / publishable key only lets the page
// call get_state and submit_log, and both require the shared access code.
//
// NEVER put the service_role / secret key in this file.

export const SUPABASE_URL = "https://trgjhvsfeoidurgmrhai.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_7tQM6QXV7vu01lBVQnnD2Q_tSMJKecT";

// The public half of the push notification keys (see notifications.js). Also
// meant to be public; its private half is the Supabase secret VAPID_PRIVATE_KEY.
export const VAPID_PUBLIC_KEY = "BIKop6h9TAxOaPJ6SuTmAFoY1scou_JVnjc2UtEcZjggXdktsVfbmcpzfzhIpSqYtUIDMK7x_4St1Dd_mCzwtUc";
