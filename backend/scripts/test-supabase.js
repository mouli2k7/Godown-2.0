const { supabase, getSupabaseConfig } = require("../src/lib/supabase");

async function testConnection(tableName = "users") {
  const cfg = getSupabaseConfig();
  if (!supabase) {
    throw new Error("Supabase client is not initialized. Check SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in .env.");
  }

  console.log("Testing Supabase connection to:", cfg.supabaseUrl);
  const { data, error, status, statusText } = await supabase
    .from(tableName)
    .select("*")
    .limit(5);

  if (error) {
    console.error("Supabase response:", {
      table: tableName,
      status,
      statusText,
      code: error.code || null,
      message: error.message
    });
    return { ok: false, error, status, statusText };
  }

  console.log("Connected! Rows:", data);
  return { ok: true, data, status };
}

if (require.main === module) {
  const table = process.argv[2] || "users";
  testConnection(table)
    .then((res) => {
      if (!res.ok) process.exitCode = 1;
    })
    .catch((err) => {
      console.error("Supabase error:", err.message);
      process.exit(1);
    });
}

module.exports = {
  testConnection
};
