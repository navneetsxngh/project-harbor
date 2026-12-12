import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The dev server only trusts localhost by default and blocks its dev scripts
  // for any other hostname, which leaves pages without JavaScript. 127.0.0.1 is
  // the same machine, so allow it too (the Supabase stack uses that address).
  allowedDevOrigins: ["127.0.0.1"],
};

export default nextConfig;
