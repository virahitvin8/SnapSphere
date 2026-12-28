import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const enc = new TextEncoder();

async function hmacSha256(key: Uint8Array | string, msg: string): Promise<Uint8Array> {
  const rawKey = typeof key === "string" ? enc.encode(key) : key;
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    rawKey,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(msg));
  return new Uint8Array(sig);
}

async function sha256Hex(msg: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(msg));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) =>
    "%" + c.charCodeAt(0).toString(16).toUpperCase()
  );
}

async function presignR2(opts: {
  method: "GET" | "PUT" | "DELETE";
  endpoint: string;
  bucket: string;
  key: string;
  accessKeyId: string;
  secretAccessKey: string;
  expiresSeconds: number;
}): Promise<string> {
  const now = new Date();
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const amzDate = iso.slice(0, 15) + "Z";
  const dateStamp = iso.slice(0, 8);
  const region = "auto";
  const service = "s3";
  const scope = `${dateStamp}/${region}/${service}/aws4_request`;

  const urlObj = new URL(opts.endpoint);
  const host = urlObj.host;
  const encodedKey = opts.key.replace(/^\/+/, "").split("/").map(encodeRfc3986).join("/");
  const canonicalUri = `/${encodeRfc3986(opts.bucket)}/${encodedKey}`;

  const queryParams: [string, string][] = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${opts.accessKeyId}/${scope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(opts.expiresSeconds)],
    ["X-Amz-SignedHeaders", "host"],
  ];
  queryParams.sort((a, b) => a[0].localeCompare(b[0]));
  const canonicalQuery = queryParams.map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`).join("&");

  const canonicalRequest = [
    opts.method,
    canonicalUri,
    canonicalQuery,
    `host:${host}\n`,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    await sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = await hmacSha256("AWS4" + opts.secretAccessKey, dateStamp);
  const kRegion = await hmacSha256(kDate, region);
  const kService = await hmacSha256(kRegion, service);
  const kSigning = await hmacSha256(kService, "aws4_request");
  const signature = toHex(await hmacSha256(kSigning, stringToSign));

  return `${urlObj.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const accountId = Deno.env.get("R2_ACCOUNT_ID")?.trim() ?? "";
  const accessKeyId = Deno.env.get("R2_ACCESS_KEY_ID")?.trim() ?? "";
  const secretAccessKey = Deno.env.get("R2_SECRET_ACCESS_KEY")?.trim() ?? "";
  const bucket = Deno.env.get("R2_BUCKET_NAME")?.trim() ?? "";
  const endpoint = (Deno.env.get("R2_ENDPOINT_URL")?.trim() || `https://${accountId}.r2.cloudflarestorage.com`).replace(/\/+$/, "");

  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    return new Response(JSON.stringify({ error: "R2_NOT_CONFIGURED" }), {
      status: 503,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  let body: { op?: string; path?: string; ticket?: string; id?: string; key?: string } = {};
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.replace(/\/+$/, "") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

  if (body.op === "purge") {
    const roomId = typeof body.id === "string" ? body.id.trim() : "";
    const ownerKey = typeof body.key === "string" ? body.key.trim() : "";
    if (!roomId || !ownerKey) {
      return new Response(JSON.stringify({ error: "Invalid request" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const listRes = await fetch(`${supabaseUrl}/rest/v1/rpc/ss_r2_purge_list`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_room: roomId, p_key: ownerKey }),
    });
    const paths: string[] = listRes.ok ? await listRes.json() : [];
    let purged = 0;
    for (const p of paths) {
      const delUrl = await presignR2({
        method: "DELETE",
        endpoint,
        bucket,
        key: p,
        accessKeyId,
        secretAccessKey,
        expiresSeconds: 120,
      });
      const delRes = await fetch(delUrl, { method: "DELETE" });
      if (delRes.ok || delRes.status === 404) purged += 1;
    }
    return new Response(JSON.stringify({ purged }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const op = body.op === "upload" ? "upload" : body.op === "download" ? "download" : "";
  const path = typeof body.path === "string" ? body.path.trim() : "";
  const ticket = typeof body.ticket === "string" ? body.ticket.trim() : null;
  if (!op || !path || path.includes("..") || path.startsWith("/")) {
    return new Response(JSON.stringify({ error: "Invalid request" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const verifyRes = await fetch(`${supabaseUrl}/rest/v1/rpc/ss_r2_verify`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ op, p: path, ticket }),
  });

  const allowed = verifyRes.ok ? await verifyRes.json() : false;
  if (allowed !== true) {
    return new Response(JSON.stringify({ error: "Forbidden" }), {
      status: 403,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const url = await presignR2({
    method: op === "upload" ? "PUT" : "GET",
    endpoint,
    bucket,
    key: path,
    accessKeyId,
    secretAccessKey,
    expiresSeconds: op === "upload" ? 900 : 300,
  });

  return new Response(JSON.stringify({ url }), {
    status: 200,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
