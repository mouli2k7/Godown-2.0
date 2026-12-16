const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../../../.env") });

const { createClient } = require("@supabase/supabase-js");

function getSupabaseConfig(overrides = {}) {
  const supabaseUrl = String(
    overrides.supabaseUrl ||
      process.env.SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      ""
  ).trim();
  const supabaseKey = String(
    overrides.supabaseKey ||
      process.env.SUPABASE_PUBLISHABLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      ""
  ).trim();
  return { supabaseUrl, supabaseKey };
}

function createSupabaseClient(overrides = {}) {
  const { supabaseUrl, supabaseKey } = getSupabaseConfig(overrides);
  if (!supabaseUrl || !supabaseKey) {
    throw new Error("SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY must be configured in environment variables.");
  }
  return createClient(supabaseUrl, supabaseKey);
}

const initialConfig = getSupabaseConfig();
const supabase =
  initialConfig.supabaseUrl && initialConfig.supabaseKey
    ? createClient(initialConfig.supabaseUrl, initialConfig.supabaseKey)
    : null;

module.exports = {
  supabase,
  createSupabaseClient,
  getSupabaseConfig
};
