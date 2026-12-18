// ABF billing — Supabase configuration.
// Fill these two values from Supabase Dashboard > Project Settings > API.
// SUPABASE_ANON_KEY is the public "anon / publishable" key. It is safe in the
// browser ONLY because Row Level Security restricts all billing tables to
// abufathimaoman@gmail.com and abf.barka@gmail.com (see supabase/schema.sql).
// NEVER put the service_role / secret key here or anywhere in the website.
window.ABF_BILLING_CONFIG = {
  SUPABASE_URL: "https://fvvcduryqadzmtwoviwj.supabase.co",        // e.g. https://abcdefghijkl.supabase.co
  SUPABASE_ANON_KEY: "sb_publishable_-YmjCVPVVrCAzv4g39eEOw_OdhPgpFz"
};
